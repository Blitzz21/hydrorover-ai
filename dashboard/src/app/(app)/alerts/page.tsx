"use client";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { useLive } from "@/components/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Alert, Severity } from "@/lib/types";
import * as Ui from "@/lib/ui";

const when = (iso: string) =>
  `${Ui.localTime(iso, { month: "short", day: "numeric", year: "numeric" })} · ${Ui.localTime(iso, { hour: "numeric", minute: "2-digit", hour12: true })}`;

export default function AlertsPage() {
  const sb = supabaseBrowser();
  const { farm, dataVersion, reloadCounts, unread } = useLive();
  const [items, setItems] = useState<Alert[]>([]);
  const [severity, setSeverity] = useState<Severity | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [message, setMessage] = useState("");

  const fetchAlerts = useCallback(async () => {
    let q = sb.from("alerts").select("*");
    if (severity) q = q.eq("severity", severity);
    if (unreadOnly) q = q.eq("is_read", false);
    const { data } = await q.order("created_at", { ascending: false }).limit(500);
    return (data as Alert[]) ?? [];
  }, [sb, severity, unreadOnly]);

  const load = async () => setItems(await fetchAlerts());

  // Reload when the filters change or new alerts arrive.
  const farmId = farm?.id;
  useEffect(() => {
    let cancelled = false;
    void fetchAlerts().then((list) => { if (!cancelled) setItems(list); });
    return () => { cancelled = true; };
  }, [fetchAlerts, dataVersion, farmId]);

  const after = async (msg?: string) => {
    if (msg !== undefined) setMessage(msg);
    await Promise.all([load(), reloadCounts()]);
  };

  const read = async (a: Alert) => {
    await sb.from("alerts").update({ is_read: true }).eq("id", a.id);
    await after();
  };
  const remove = async (a: Alert) => {
    await sb.from("alerts").delete().eq("id", a.id);
    await after(`Deleted “${a.title}”.`);
  };
  const markAll = async () => {
    await sb.from("alerts").update({ is_read: true }).eq("is_read", false);
    await after("All alerts marked as read.");
  };
  const clearRead = async () => {
    const { count } = await sb.from("alerts").delete({ count: "exact" }).eq("is_read", true);
    const n = count ?? 0;
    await after(`Removed ${n} read alert${n === 1 ? "" : "s"}.`);
  };

  const chip = (s: Severity | null, label: string) => (
    <button className={`chip ${severity === s ? "on" : ""}`} onClick={() => setSeverity(s)}>{label}</button>
  );

  return (
    <>
      <title>Alerts · HydroRover AI</title>

      <div className="page-heading">
        <div><div className="eyebrow">SYSTEM / NOTIFICATIONS</div><h1>Alerts inbox</h1><p>Everything the rover and the AI model have flagged. New alerts appear here automatically.</p></div>
        <div className="button-row">
          <button className="btn btn-outline" onClick={markAll} disabled={unread === 0}><Icon name="check-all" size={14} /> Mark all read</button>
          <button className="btn btn-outline danger-outline" onClick={clearRead} disabled={!items.some((a) => a.is_read)}><Icon name="trash" size={14} /> Clear read</button>
        </div>
      </div>

      <div className="chip-row">
        {chip(null, "All")}
        {chip("Critical", "Critical")}
        {chip("Warning", "Warning")}
        {chip("Info", "Info")}
        <label className="check-line inline"><input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} /> Unread only</label>
        <span className="muted push-right">{unread} unread · {items.length} shown</span>
      </div>

      {message && <div className="info-banner">{message}</div>}

      <section className="panel">
        {items.length === 0 ? (
          <div className="empty-state flat"><span><Icon name="inbox" size={34} /></span><h3>No alerts here</h3><p>{unreadOnly || severity != null ? "Try a different filter." : "You're all caught up."}</p></div>
        ) : (
          <div className="alert-list">
            {items.map((a) => (
              <div className={`alert-row inbox ${a.is_read ? "read" : ""}`} key={a.id}>
                <span className={`alert-symbol ${a.severity.toLowerCase()}`}>{a.severity === "Critical" ? "!" : a.severity === "Warning" ? "△" : "i"}</span>
                <div className="grow">
                  <b>{a.title} {!a.is_read && <i className="notif-dot inline"></i>}</b>
                  <p>{a.message}</p>
                  <small>{a.severity} · {when(a.created_at)} · {Ui.ago(a.created_at)}</small>
                </div>
                <div className="row-actions">
                  {!a.is_read && <button className="icon-btn small" title="Mark read" onClick={() => read(a)}><Icon name="check" size={16} /></button>}
                  <button className="icon-btn small danger" title="Delete" onClick={() => remove(a)}><Icon name="trash" size={16} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
