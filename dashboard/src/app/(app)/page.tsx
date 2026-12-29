"use client";
import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";
import { useLive } from "@/components/live";
import { Icon } from "@/components/Icon";
import { Lettuce } from "@/components/Lettuce";
import { HydroScene } from "@/components/HydroScene";
import { StatCard } from "@/components/StatCard";
import { supabaseBrowser } from "@/lib/supabase/client";
import * as Ui from "@/lib/ui";
import type { Alert, Detection, DetectionResult, DiseaseCategory } from "@/lib/types";
import { dayTime, fallbackPhoto, hhmm, mmss, useClock, usePhotoUrls } from "./_overview/shared";

interface DailyCount { day: Date; total: number; symptoms: number }
interface Stats {
  total: number; healthy: number; symptoms: number; healthPct: number; healthDelta: number;
  daily: DailyCount[]; diseases: [DiseaseCategory, number][];
}
type StatRow = { captured_at: string; result: DetectionResult; reviewed: boolean; disease: DiseaseCategory };

const EMPTY_STATS: Stats = { total: 0, healthy: 0, symptoms: 0, healthPct: 0, healthDelta: 0, daily: [], diseases: [] };

const n0 = (v: number) => v.toLocaleString("en-US");
const pctStr = (v: number) => String(Number(v.toFixed(1)));
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** Same maths as the first dashboard's DetectionService.GetStatsAsync. */
function computeStats(rows: StatRow[]): Stats {
  const total = rows.length;
  const healthy = rows.filter((a) => a.result === "Healthy").length;
  const now = Date.now(), week = 7 * 86400_000;
  const pct = (set: StatRow[]) => (set.length === 0 ? 0 : (set.filter((r) => r.result === "Healthy").length * 100) / set.length);
  const t = (r: StatRow) => Date.parse(r.captured_at);
  const last = rows.filter((a) => t(a) >= now - week);
  const prev = rows.filter((a) => t(a) < now - week && t(a) >= now - 2 * week);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const daily: DailyCount[] = [];
  for (let i = 6; i >= 0; i--) {
    const day = new Date(today); day.setDate(today.getDate() - i);
    const dayRows = rows.filter((a) => sameDay(new Date(a.captured_at), day));
    daily.push({ day, total: dayRows.length, symptoms: dayRows.filter((a) => a.result !== "Healthy").length });
  }
  const counts = new Map<DiseaseCategory, number>();
  for (const r of rows) if (r.disease !== "None") counts.set(r.disease, (counts.get(r.disease) ?? 0) + 1);
  return {
    total, healthy, symptoms: total - healthy,
    healthPct: total === 0 ? 0 : (healthy * 100) / total,
    healthDelta: pct(last) - pct(prev),
    daily,
    diseases: [...counts.entries()].sort((a, b) => b[1] - a[1]),
  };
}

export default function Overview() {
  const { rover: S, profile, farm, unread, pendingReview, dataVersion, act, reloadCounts } = useLive();
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [recent, setRecent] = useState<Detection[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const clock = useClock();
  const photos = usePhotoUrls(recent);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const sb = supabaseBrowser();
      // Every detection, a page at a time (the API returns at most 1000 rows per request).
      const rows: StatRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data } = await sb.from("detections").select("captured_at,result,reviewed,disease").order("id").range(from, from + 999);
        const page = (data as StatRow[]) ?? [];
        rows.push(...page);
        if (page.length < 1000) break;
      }
      const [{ data: r }, { data: a }] = await Promise.all([
        sb.from("detections").select("*").order("captured_at", { ascending: false }).limit(4),
        sb.from("alerts").select("*").order("created_at", { ascending: false }).limit(5),
      ]);
      if (cancelled) return;
      setStats(computeStats(rows));
      setRecent((r as Detection[]) ?? []);
      setAlerts((a as Alert[]) ?? []);
    })();
    return () => { cancelled = true; };
  }, [dataVersion, reload]);

  const maxDaily = stats.daily.length === 0 ? 0 : Math.max(...stats.daily.map((d) => d.total));
  const now = clock ? new Date(clock * 1000) : null;
  const hour = now?.getHours() ?? 0;
  const greeting = !now ? "Hello" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const operatorName = profile?.display_name?.trim() ? profile.display_name.trim().split(" ")[0] : "grower";
  const farmLabel = farm?.name?.trim() ? farm.name.trim().toUpperCase() : "FARM 01";
  const today = now ? new Date(now) : null;
  today?.setHours(0, 0, 0, 0);

  const run = async (a: Parameters<typeof act>[0]) => { const m = await act(a); setNote(m); };
  const start = async () => {
    setBusy(true);
    try { await run({ action: "start" }); } finally { setBusy(false); }
  };
  const read = async (a: Alert) => {
    if (a.is_read) return;
    await supabaseBrowser().from("alerts").update({ is_read: true }).eq("id", a.id);
    setReload((v) => v + 1);
    void reloadCounts();
  };
  const markAll = async () => {
    await supabaseBrowser().from("alerts").update({ is_read: true }).eq("is_read", false);
    setReload((v) => v + 1);
    void reloadCounts();
  };
  const badge = <span className={`status-badge ${Ui.statusCss(S)}`}>{Ui.statusText(S)}</span>;

  return (
    <>
      <title>Overview · HydroRover AI</title>

      <div className="page-heading">
        <div>
          <div className="eyebrow">{now ? now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }).toUpperCase() : ""} · {farmLabel}</div>
          <h1>{greeting}, {operatorName} <span className="h1-sprout"><Icon name="sprout" size={26} /></span></h1>
          <p>Here&apos;s the latest health snapshot from your hydroponic farm.</p>
        </div>
        <Link className="btn btn-primary" href="/control"><Icon name="gamepad" size={15} /> Control rover</Link>
      </div>

      <div className="hero-strip">
        <div>
          <span className="eyebrow light">ROVER STATUS</span>
          <h2>HydroRover {badge}</h2>
          <p>Autonomous lettuce monitoring · {S.navigationMessage}</p>
        </div>
        <HydroScene className="hero-scene" sun={false} />
        <div className="hero-metrics">
          <div><small>BATTERY</small><b>{Ui.battery(S)}</b></div>
          <div><small>CURRENT STOP</small><b>{Ui.stopName(S)}</b></div>
          <div><small>GPS FIX</small><b>{!S.connected ? "—" : S.hasGpsFix ? "VALID" : "NO FIX"}</b></div>
        </div>
        <div className="hero-actions">
          {S.emergencyStopActive ? (
            <button className="btn btn-light" onClick={() => run({ action: "estop-reset" })}><Icon name="refresh" size={14} /> Reset E-stop</button>
          ) : !S.hasActiveMission ? (
            <button className="btn btn-glass" onClick={start} disabled={busy || !S.connected} title={S.connected ? "Start a row sweep" : "The rover is offline"}><Icon name="play" size={14} /> Start scan</button>
          ) : S.missionPaused ? (
            <button className="btn btn-glass" onClick={() => run({ action: "resume" })}><Icon name="play" size={14} /> Resume</button>
          ) : (
            <button className="btn btn-glass" onClick={() => run({ action: "pause" })}><Icon name="pause" size={14} /> Pause</button>
          )}
        </div>
      </div>

      <div className="stats-grid">
        <StatCard title="Plants scanned" value={n0(stats.total)} svg="lettuce" foot={stats.total === 0 ? "No detections yet" : "All recorded detections"} />
        <StatCard title="Healthy plants" value={n0(stats.healthy)} svg="sprout" foot={stats.total === 0 ? "Waiting for data" : `${stats.healthPct.toFixed(0)}% of scanned plants`} />
        <Link className="stat-link" href="/detections?review=pending">
          <StatCard title="Potential symptoms" value={n0(stats.symptoms)} svg="alert" foot={pendingReview === 0 ? "All reviewed ✓" : `${pendingReview} need manual review →`} />
        </Link>
        <StatCard title="Overall plant health" value={stats.total === 0 ? "—" : `${stats.healthPct.toFixed(0)}%`} svg="pulse"
          foot={stats.total === 0 ? "Waiting for data" : `${stats.healthDelta >= 0 ? "↑" : "↓"} ${Math.abs(stats.healthDelta).toFixed(1)}% vs. previous 7 days`} />
      </div>

      <div className="content-grid">
        <section className="panel">
          <div className="section-head"><div><h3>Current mission</h3><p>Live autonomous scan progress</p></div><span className="live-label"><i></i> LIVE</span></div>
          {S.hasActiveMission ? (
            <>
              <div className="mission-title">
                <div><b>{S.missionName}</b><small>Mission #HR-{S.missionId != null ? String(S.missionId).padStart(3, "0") : ""} ·Started {S.missionStartedAt ? hhmm(S.missionStartedAt) : "—"}</small></div>
                {badge}
              </div>
              <div className="progress-head"><b>{S.missionProgress}%</b><span>{S.stationsCompleted} / {S.stationsTotal} stops</span></div>
              <div className="progress-track"><div className="progress-fill" style={{ width: `${S.missionProgress}%` }}></div></div>
              <div className="mission-foot"><span>◷ Elapsed {mmss(S.missionElapsedSeconds)}</span><span>ETA {S.etaMinutes} min</span></div>
              <div className="mission-stats">
                <div><b>{S.stationsCompleted}</b><small>Stops done</small></div>
                <div><b>{S.healthyCount}</b><small>Healthy</small></div>
                <div><b className="warn-text">{S.symptomCount}</b><small>Flagged</small></div>
              </div>
            </>
          ) : (
            <div className="mission-empty">
              <Lettuce className="empty-lettuce" width={96} height={80} />
              <b>{S.connected ? "No active mission" : "Rover offline"}</b>
              <p>{S.connected
                ? `The rover is ${Ui.statusText(S).toLowerCase()}${S.currentStation ? " at " + S.currentStation : ""}. Start a row sweep to check every stop.`
                : `Waiting for the rover to send telemetry (${Ui.lastSeen(S)}). Missions can start once it's connected.`}</p>
              <button className="btn btn-primary" onClick={start} disabled={busy || S.emergencyStopActive || !S.connected}><Icon name="play" size={14} /> Start autonomous scan</button>
            </div>
          )}
          {note && <p className="muted">{note}</p>}
          <div className="mission-stats">
            <div><b>{Ui.stopName(S)}</b><small>Current stop</small></div>
            <div><b>{Ui.speed(S)}</b><small>Rover speed</small></div>
            <div><b>{Ui.battery(S)}</b><small>Battery</small></div>
          </div>
        </section>

        <section className="panel">
          <div className="section-head"><div><h3>Plant health distribution</h3><p>Farm-wide classification</p></div><span className="muted">{n0(stats.total)} scans</span></div>
          <div className="donut-area">
            {stats.total === 0 ? (
              <div className="donut empty"><div><b>—</b><small>No data yet</small></div></div>
            ) : (
              <div className="donut" style={{ background: `conic-gradient(#16a34a 0 ${pctStr(stats.healthPct)}%,#f4bd4e ${pctStr(stats.healthPct)}% 100%)` }}>
                <div><b>{stats.healthPct.toFixed(0)}%</b><small>Healthy</small></div>
              </div>
            )}
            <div className="legend">
              <span><i className="green-dot"></i>Healthy <b>{stats.healthy}</b></span>
              <span><i className="amber-dot"></i>Symptoms <b>{stats.symptoms}</b></span>
              {stats.diseases.map(([k, v]) => <span key={k} className="legend-sub">{Ui.disease(k)} <b>{v}</b></span>)}
            </div>
          </div>
        </section>
      </div>

      <div className="content-grid">
        <section className="panel">
          <div className="section-head"><div><h3>Latest AI detections</h3><p>Recently captured lettuce plants · click to inspect</p></div><Link href="/detections" className="text-link">View all →</Link></div>
          {recent.length === 0 && (
            <div className="empty-inline"><Lettuce className="empty-lettuce" width={84} height={70} /><b>No detections yet</b><span>They appear here as soon as your model posts results to <code>/api/detections</code>.</span></div>
          )}
          <div className="detection-grid">
            {recent.map((d) => (
              <Link key={d.id} className="card-button" href={`/detections?id=${d.id}`}>
                <article className="detection-card">
                  <div className="detection-img">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photos[d.id] ?? fallbackPhoto(d)} alt={`Lettuce scan ${d.plant_id}`} loading="lazy" />
                    {d.reviewed ? <span className="reviewed-chip">✓ Reviewed</span>
                      : d.needs_review ? <span className="reviewed-chip review-needed">Needs review</span> : null}
                  </div>
                  <div className="detection-body">
                    <div className="flex-between"><b>{d.plant_id}</b><span className={`result-pill ${d.result === "Healthy" ? "healthy" : "sick"}`}>{Ui.resultText(d.result)}</span></div>
                    <small>{d.station} · {dayTime(d.captured_at, ", ")}</small>
                    <p>{Ui.condition(d)}</p>
                    <div className="confidence-wrap">
                      <div className="confidence-track"><div className="confidence-fill" style={{ width: `${Math.min(1, Math.max(0, d.confidence)) * 100}%` }}></div></div>
                      <b>{Ui.pct(d.confidence)}</b>
                    </div>
                  </div>
                </article>
              </Link>
            ))}
          </div>
        </section>
        <section className="panel">
          <div className="section-head">
            <div><h3>Recent alerts</h3><p>Click an alert to mark it read</p></div>
            <div className="button-row">
              <span className="count-badge">{unread} new</span>
              <button className="text-btn" disabled={unread === 0} onClick={markAll}>Mark all read</button>
            </div>
          </div>
          <div className="alert-list">
            {alerts.length === 0 && <p className="muted">No alerts yet.</p>}
            {alerts.map((a) => (
              <button key={a.id} className={`alert-row clickable ${a.is_read ? "read" : ""}`} onClick={() => read(a)}>
                <span className={`alert-symbol ${a.severity.toLowerCase()}`}>{a.severity === "Critical" ? "!" : a.severity === "Warning" ? "△" : "i"}</span>
                <div><b>{a.title}</b><p>{a.message}</p><small>{dayTime(a.created_at)} · {Ui.ago(a.created_at)}</small></div>
                {!a.is_read && <i className="notif-dot"></i>}
              </button>
            ))}
          </div>
          <Link href="/alerts" className="text-link block-link">Open alerts inbox →</Link>
        </section>
      </div>

      <section className="panel trend-panel">
        <div className="section-head"><div><h3>Scanning activity</h3><p>Plant scans captured over the last seven days</p></div><span className="muted">{stats.daily.reduce((t, d) => t + d.total, 0)} scans this week</span></div>
        <div className="trend-bars">
          {stats.daily.map((d) => {
            const h = maxDaily === 0 ? 0 : (d.total * 100) / maxDaily;
            const sh = d.total === 0 ? 0 : (d.symptoms * 100) / d.total;
            const isToday = !!today && sameDay(d.day, today);
            return (
              <div key={d.day.toISOString()} title={`${d.day.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}: ${d.total} scans, ${d.symptoms} flagged`}>
                <em>{d.total}</em>
                <i style={{ height: `${pctStr(Math.max(h, d.total > 0 ? 6 : 2))}%` } as CSSProperties}><span style={{ height: `${pctStr(sh)}%` }}></span></i>
                <small className={isToday ? "today" : ""}>{isToday ? "Today" : d.day.toLocaleDateString("en-US", { weekday: "short" })}</small>
              </div>
            );
          })}
        </div>
        <div className="trend-legend"><span><i className="green-dot"></i>Healthy</span><span><i className="amber-dot"></i>Flagged</span></div>
      </section>
    </>
  );
}
