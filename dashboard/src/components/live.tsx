"use client";
// Live data for every dashboard page: the signed-in user, their farm, the rover's state (kept live with
// Supabase Realtime), the navigation log and the badge counts. Pages read it with useLive().
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Action } from "@/lib/rover-actions";
import type { Alert, Farm, LiveRover, Profile, RoverEvent, RoverStateRow } from "@/lib/types";
import { liveRover } from "@/lib/ui";

interface Live {
  ready: boolean;
  user: { id: string; email: string } | null;
  profile: Profile | null;
  farm: Farm | null;
  rover: LiveRover;
  events: RoverEvent[];
  unread: number;
  pendingReview: number;
  /** Goes up whenever detections, alerts or missions change, so pages can reload their lists. */
  dataVersion: number;
  /** Newest alerts that arrived while the page was open (for toasts). */
  fresh: Alert[];
  dismissFresh: (id: number) => void;
  /** Sends a dashboard button to the server. Returns a message when it was refused. */
  act: (a: Action) => Promise<string>;
  reloadFarm: () => Promise<void>;
  reloadProfile: () => Promise<void>;
  reloadCounts: () => Promise<void>;
}

const LiveContext = createContext<Live | null>(null);

export function useLive(): Live {
  const v = useContext(LiveContext);
  if (!v) throw new Error("useLive must be used inside <LiveProvider>");
  return v;
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const sb = supabaseBrowser();
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<Live["user"]>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [farm, setFarm] = useState<Farm | null>(null);
  const [row, setRow] = useState<RoverStateRow | null>(null);
  const [events, setEvents] = useState<RoverEvent[]>([]);
  const [unread, setUnread] = useState(0);
  const [pendingReview, setPendingReview] = useState(0);
  const [dataVersion, setDataVersion] = useState(0);
  const [fresh, setFresh] = useState<Alert[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const farmRef = useRef<Farm | null>(null);
  useEffect(() => { farmRef.current = farm; }, [farm]);

  const reloadCounts = useCallback(async () => {
    const [a, p] = await Promise.all([
      sb.from("alerts").select("id", { count: "exact", head: true }).eq("is_read", false),
      sb.from("detections").select("id", { count: "exact", head: true }).eq("reviewed", false).or("result.eq.VisibleSymptoms,needs_review.eq.true"),
    ]);
    setUnread(a.count ?? 0);
    setPendingReview(p.count ?? 0);
  }, [sb]);

  const reloadFarm = useCallback(async () => {
    const { data } = await sb.from("farms").select("*").maybeSingle();
    setFarm((data as Farm) ?? null);
  }, [sb]);

  const reloadProfile = useCallback(async () => {
    const { data } = await sb.from("profiles").select("*").maybeSingle();
    setProfile((data as Profile) ?? null);
  }, [sb]);

  // First load.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: u } = await sb.auth.getUser();
      if (cancelled) return;
      if (!u.user) { window.location.href = "/welcome"; return; }
      setUser({ id: u.user.id, email: u.user.email ?? "" });
      const [{ data: p }, { data: f }] = await Promise.all([sb.from("profiles").select("*").maybeSingle(), sb.from("farms").select("*").maybeSingle()]);
      if (cancelled) return;
      setProfile((p as Profile) ?? null);
      setFarm((f as Farm) ?? null);
      if (f) {
        const [{ data: r }, { data: ev }] = await Promise.all([
          sb.from("rover_state").select("farm_id,last_seen_at,state,updated_at").eq("farm_id", f.id).maybeSingle(),
          sb.from("rover_events").select("*").eq("farm_id", f.id).order("at", { ascending: false }).limit(30),
        ]);
        if (cancelled) return;
        setRow((r as RoverStateRow) ?? null);
        setEvents((ev as RoverEvent[]) ?? []);
      }
      await reloadCounts();
      if (!cancelled) setReady(true);
    })();
    return () => { cancelled = true; };
  }, [sb, reloadCounts]);

  // Realtime: everything for this farm.
  const farmId = farm?.id;
  useEffect(() => {
    if (!farmId) return;
    const filter = `farm_id=eq.${farmId}`;
    const ch = sb.channel(`farm-${farmId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "rover_state", filter }, (p) => {
        if (p.new && "farm_id" in p.new) setRow(p.new as RoverStateRow);
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "rover_events", filter }, (p) => {
        setEvents((list) => [p.new as RoverEvent, ...list].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 30));
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "alerts", filter }, (p) => {
        if (p.eventType === "INSERT") {
          const a = p.new as Alert, f = farmRef.current;
          if (f?.alert_notifications && (!f.critical_only || a.severity === "Critical"))
            setFresh((list) => [...list, a].slice(-3));
        }
        setDataVersion((v) => v + 1);
        void reloadCounts();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "detections", filter }, () => { setDataVersion((v) => v + 1); void reloadCounts(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "missions", filter }, () => setDataVersion((v) => v + 1))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "farms", filter: `id=eq.${farmId}` }, (p) => setFarm(p.new as Farm))
      .subscribe();
    return () => { void sb.removeChannel(ch); };
  }, [sb, farmId, reloadCounts]);

  // Profile changes (location consent) from another tab.
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    const ch = sb.channel(`profile-${userId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${userId}` }, (p) => setProfile(p.new as Profile))
      .subscribe();
    return () => { void sb.removeChannel(ch); };
  }, [sb, userId]);

  // Clock: "online" means the rover reported within the last few seconds.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const rover = useMemo(() => liveRover(row, now), [row, now]);

  const act = useCallback(async (a: Action) => {
    try {
      const r = await fetch("/api/farm/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(a) });
      const j = await r.json().catch(() => ({}));
      return r.ok ? (j.message ?? "") : (j.error ?? "Something went wrong.");
    } catch { return "No connection to the dashboard server."; }
  }, []);

  // While a mission runs and the rover has gone silent, ask the server to raise the "connection lost" alert (once).
  const silentMission = !rover.connected && rover.hasActiveMission && !!rover.lastSeenUtc;
  useEffect(() => {
    if (!silentMission) return;
    void act({ action: "watch" });
    const t = setInterval(() => void act({ action: "watch" }), 15000);
    return () => clearInterval(t);
  }, [silentMission, act]);

  const dismissFresh = useCallback((id: number) => setFresh((l) => l.filter((a) => a.id !== id)), []);
  // Toasts disappear on their own.
  useEffect(() => {
    if (!fresh.length) return;
    const t = setTimeout(() => setFresh((l) => l.slice(1)), 5500);
    return () => clearTimeout(t);
  }, [fresh]);

  const value: Live = { ready, user, profile, farm, rover, events, unread, pendingReview, dataVersion, fresh, dismissFresh, act, reloadFarm, reloadProfile, reloadCounts };
  return <LiveContext value={value}>{children}</LiveContext>;
}
