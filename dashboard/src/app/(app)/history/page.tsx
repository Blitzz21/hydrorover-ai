"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLive } from "@/components/live";
import { Icon } from "@/components/Icon";
import { StatCard } from "@/components/StatCard";
import { photoUrls, sideText } from "@/components/DetectionCard";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Detection, Mission, MissionStatus } from "@/lib/types";
import * as Ui from "@/lib/ui";
import { Pager, ilikeTerm } from "../detections/Pager";

const MISSION_PAGE_SIZE = 8;
const DET_PAGE_SIZE = 10;
const STATUSES: MissionStatus[] = ["Queued", "Running", "Paused", "Completed", "Stopped", "Aborted"];

const dayTime = (iso: string) => Ui.localTime(iso, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const shortDay = (iso: string) => Ui.localTime(iso, { month: "short", day: "numeric" });
const longStart = (iso: string) =>
  `${Ui.localTime(iso, { month: "short", day: "numeric", year: "numeric" })} · ${Ui.localTime(iso, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
const p1 = (v: number) => (Math.round(v * 10) / 10).toString();

function missionDuration(m: Mission, now: number): string {
  const start = Date.parse(m.started_at);
  const end = m.completed_at ? Date.parse(m.completed_at) : m.status === "Running" || m.status === "Paused" ? now : start;
  const secs = (end - start) / 1000;
  if (secs < 60) return `${Math.max(0, Math.floor(secs))}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)} min`;
  return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
}

export default function HistoryPage() {
  const { dataVersion } = useLive();
  const router = useRouter();
  const sb = supabaseBrowser();

  const [all, setAll] = useState<Mission[]>([]);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [missionTotal, setMissionTotal] = useState(0);
  const [missionPage, setMissionPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [missionScans, setMissionScans] = useState<Detection[]>([]);
  const [scanUrls, setScanUrls] = useState<Record<number, string>>({});

  const [detections, setDetections] = useState<Detection[]>([]);
  const [detTotal, setDetTotal] = useState(0);
  const [detPage, setDetPage] = useState(1);
  const [detQuery, setDetQuery] = useState("");
  const [appliedDetQuery, setAppliedDetQuery] = useState("");
  const [detResult, setDetResult] = useState("");
  const [detVersion, setDetVersion] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // Summary (all missions, newest first).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await sb.from("missions").select("*").order("started_at", { ascending: false });
      if (!cancelled) { setAll((data as Mission[]) ?? []); setNow(Date.now()); }
    })();
    return () => { cancelled = true; };
  }, [sb, dataVersion]);

  // Mission log page.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let q = sb.from("missions").select("*", { count: "exact" });
      if (statusFilter) q = q.eq("status", statusFilter);
      const from = (missionPage - 1) * MISSION_PAGE_SIZE;
      const { data, count } = await q.order("started_at", { ascending: false }).range(from, from + MISSION_PAGE_SIZE - 1);
      if (!cancelled) { setMissions((data as Mission[]) ?? []); setMissionTotal(count ?? 0); }
    })();
    return () => { cancelled = true; };
  }, [sb, statusFilter, missionPage, dataVersion]);

  // New data refreshes the detection table only while it shows the first page.
  const lastVersion = useRef(dataVersion);
  const detPageRef = useRef(detPage);
  useEffect(() => { detPageRef.current = detPage; }, [detPage]);
  useEffect(() => {
    if (dataVersion === lastVersion.current) return;
    lastVersion.current = dataVersion;
    if (detPageRef.current === 1) setDetVersion((v) => v + 1);
  }, [dataVersion]);

  // Search box waits 300 ms after the last key.
  useEffect(() => {
    if (detQuery === appliedDetQuery) return;
    const t = setTimeout(() => { setAppliedDetQuery(detQuery); setDetPage(1); }, 300);
    return () => clearTimeout(t);
  }, [detQuery, appliedDetQuery]);

  // Detection history page.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let q = sb.from("detections").select("*", { count: "exact" });
      const term = ilikeTerm(appliedDetQuery);
      if (term) q = q.or(`plant_id.ilike.${term},station.ilike.${term},notes.ilike.${term}`);
      if (detResult) q = q.eq("result", detResult);
      const from = (detPage - 1) * DET_PAGE_SIZE;
      const { data, count } = await q.order("captured_at", { ascending: false }).range(from, from + DET_PAGE_SIZE - 1);
      if (!cancelled) { setDetections((data as Detection[]) ?? []); setDetTotal(count ?? 0); }
    })();
    return () => { cancelled = true; };
  }, [sb, appliedDetQuery, detResult, detPage, detVersion]);

  const expand = async (m: Mission) => {
    if (expanded === m.id) { setExpanded(null); return; }
    setExpanded(m.id);
    setMissionScans([]);
    const { data } = await sb.from("detections").select("*")
      .gte("captured_at", m.started_at).lte("captured_at", m.completed_at ?? new Date().toISOString())
      .order("captured_at", { ascending: false }).limit(12);
    const list = (data as Detection[]) ?? [];
    const u = await photoUrls(list);
    setMissionScans(list);
    setScanUrls(u);
  };

  const chart = useMemo(() => all.slice(0, 12).reverse(), [all]);
  const avgHealth = useMemo(() => {
    const v = all.filter((m) => m.plants_scanned > 0).map((m) => (m.healthy_count * 100) / m.plants_scanned);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
  }, [all]);
  const max = Math.max(1, ...chart.map((m) => m.plants_scanned));
  const last = all[0];

  return (
    <>
      <title>History · HydroRover AI</title>

      <div className="page-heading">
        <div><div className="eyebrow">INSIGHTS / RECORDS</div><h1>Monitoring History</h1><p>Every mission and detection, with exports for reporting.</p></div>
        <div className="button-row">
          <a className="btn btn-outline" href="/api/reports/missions.csv" download><Icon name="download" size={14} /> Missions CSV</a>
          <a className="btn btn-outline" href="/api/reports/detections.csv" download><Icon name="download" size={14} /> Detections CSV</a>
          <button className="btn btn-primary" onClick={() => window.print()}><Icon name="file" size={14} /> Print / Save as PDF</button>
        </div>
      </div>

      <div className="stats-grid">
        <StatCard title="Missions" value={all.length.toString()} icon="◷" foot={`${all.filter((m) => m.status === "Completed").length} completed`} />
        <StatCard title="Plants scanned" value={all.reduce((s, m) => s + m.plants_scanned, 0).toLocaleString()} icon="◉" foot="Across all missions" />
        <StatCard title="Average health" value={`${avgHealth.toFixed(0)}%`} icon="✿" foot="Healthy share per mission" />
        <StatCard title="Last mission" value={last ? Ui.ago(last.started_at, now) : "—"} icon="↗" foot={last?.status ?? "No missions yet"} />
      </div>

      <section className="panel">
        <div className="section-head"><div><h3>Mission timeline</h3><p>Healthy vs. flagged plants for the last {chart.length} missions · hover a bar for details</p></div><div className="trend-legend"><span><i className="green-dot"></i>Healthy</span><span><i className="amber-dot"></i>Flagged</span></div></div>
        {chart.length === 0 ? (
          <p className="muted">No missions recorded yet.</p>
        ) : (
          <div className="mission-chart">
            {chart.map((m) => (
              <div key={m.id} className="mc-col" title={`${m.name} — ${dayTime(m.started_at)}: ${m.plants_scanned} scanned, ${m.diseased_count} flagged (${m.status})`}>
                <em>{m.plants_scanned}</em>
                <div className="mc-bar">
                  <i className="mc-sick" style={{ height: `${p1((m.diseased_count * 100) / max)}%` }}></i>
                  <i className="mc-ok" style={{ height: `${p1((m.healthy_count * 100) / max)}%` }}></i>
                </div>
                <small>{shortDay(m.started_at)}</small>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel mt-20">
        <div className="section-head">
          <div><h3>Mission log</h3><p>Expand a mission to see its details and the plants captured during it</p></div>
          <select className="form-control slim" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setMissionPage(1); setExpanded(null); }}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr><th></th><th>MISSION</th><th>STARTED</th><th>DURATION</th><th>SCANNED</th><th>HEALTHY</th><th>FLAGGED</th><th>HEALTH</th><th>STATUS</th></tr></thead>
            <tbody>
              {missions.length === 0 && <tr><td colSpan={9} className="muted">No missions match this filter.</td></tr>}
              {missions.map((m) => {
                const isOpen = expanded === m.id;
                return [
                  <tr key={m.id} className={`clickable-row ${isOpen ? "open" : ""}`} onClick={() => void expand(m)}>
                    <td><button className="table-expand" aria-label="Expand">{isOpen ? "−" : "+"}</button></td>
                    <td><b>{m.name}</b><small>#HR-{String(m.id).padStart(3, "0")}</small></td>
                    <td>{longStart(m.started_at)}</td>
                    <td>{missionDuration(m, now)}</td>
                    <td>{m.plants_scanned}</td>
                    <td className="good-text">{m.healthy_count}</td>
                    <td className="warn-text">{m.diseased_count}</td>
                    <td>{m.plants_scanned === 0 ? "—" : `${((m.healthy_count * 100) / m.plants_scanned).toFixed(0)}%`}</td>
                    <td><span className={`mission-status ${m.status.toLowerCase()}`}>{m.status}</span></td>
                  </tr>,
                  isOpen && (
                    <tr key={`${m.id}-open`} className="expanded-row">
                      <td colSpan={9}>
                        <div className="expand-body">
                          <div className="expand-meta">
                            <div><small>NOTES</small><b>{m.notes?.trim() ? m.notes : "—"}</b></div>
                            <div><small>FINISHED</small><b>{m.completed_at ? dayTime(m.completed_at) : "In progress"}</b></div>
                          </div>
                          {missionScans.length === 0 ? (
                            <p className="muted">No detection images were stored in this mission&apos;s time window.</p>
                          ) : (
                            <div className="history-gallery">
                              {missionScans.map((d) => (
                                <a key={d.id} href={`/detections?id=${d.id}`}>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={scanUrls[d.id]} alt={d.plant_id} />
                                  <span>{d.plant_id} · {Ui.resultText(d.result)}</span>
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
        <Pager page={missionPage} pageSize={MISSION_PAGE_SIZE} total={missionTotal} onPage={(p) => { setMissionPage(p); setExpanded(null); }} />
      </section>

      <section className="panel mt-20">
        <div className="section-head">
          <div><h3>Detection history</h3><p>Click a row to open it in the detection viewer</p></div>
          <div className="button-row">
            <div className="search-field slim"><Icon name="search" size={14} /><input placeholder="Plant or station…" value={detQuery} onChange={(e) => setDetQuery(e.target.value)} /></div>
            <select className="form-control slim" value={detResult} onChange={(e) => { setDetResult(e.target.value); setDetPage(1); }}><option value="">All results</option><option value="Healthy">Healthy</option><option value="VisibleSymptoms">Symptoms</option></select>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>PLANT</th><th>STATION</th><th>RESULT</th><th>CLASSIFICATION</th><th>CONFIDENCE</th><th>CAPTURED</th><th>REVIEWED</th></tr></thead>
            <tbody>
              {detections.length === 0 && <tr><td colSpan={7} className="muted">No detections match.</td></tr>}
              {detections.map((d) => (
                <tr key={d.id} className="clickable-row" onClick={() => router.push(`/detections?id=${d.id}`)}>
                  <td><b>{d.plant_id}</b></td>
                  <td>{d.station}{d.side ? ` · ${sideText(d)}` : ""}</td>
                  <td><span className={`result-pill ${d.result === "Healthy" ? "healthy" : "sick"}`}>{Ui.resultText(d.result)}</span></td>
                  <td>{Ui.condition(d)}</td>
                  <td>{Ui.pct(d.confidence)}</td>
                  <td>{dayTime(d.captured_at)}</td>
                  <td>{d.reviewed ? "✓" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={detPage} pageSize={DET_PAGE_SIZE} total={detTotal} onPage={setDetPage} />
      </section>
    </>
  );
}
