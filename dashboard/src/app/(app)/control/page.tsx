"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLive } from "@/components/live";
import { Icon } from "@/components/Icon";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Action, Direction } from "@/lib/rover-actions";
import type { Detection } from "@/lib/types";
import * as Ui from "@/lib/ui";
import { hhmmss, mmss, useClock, usePhotoUrls } from "../_overview/shared";

type KeyCommand = Direction | "EStop";
const KEY_MAP: Record<string, KeyCommand> = {
  ArrowUp: "Forward", ArrowDown: "Backward", ArrowLeft: "Left", ArrowRight: "Right",
  w: "Forward", s: "Backward", a: "Left", d: "Right", " ": "Stop", Escape: "EStop",
};

const bitCount = (m: number) => { let c = 0; for (let v = m >>> 0; v; v &= v - 1) c++; return c; };

export default function ControlPage() {
  const { rover: S, farm, events, dataVersion, act } = useLive();
  const [toast, setToast] = useState<{ text: string; ok: boolean; key: number } | null>(null);
  const [pressed, setPressed] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastScan, setLastScan] = useState<Detection | null>(null);
  const toastKey = useRef(0);
  const clock = useClock();
  const photos = usePhotoUrls(lastScan ? [lastScan] : []);

  const canDrive = S.connected && S.manualMode && !S.emergencyStopActive;
  const cameraUrl = farm?.camera_stream_url?.trim() ?? "";
  const hasStream = cameraUrl !== "";
  const lastScanImage = lastScan ? photos[lastScan.id] : undefined;
  const scanSides = farm?.scan_sides ?? "Both";

  // Latest capture, refreshed whenever detections change.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabaseBrowser().from("detections").select("*").order("captured_at", { ascending: false }).limit(1);
      const d = (data as Detection[] | null)?.[0];
      if (!cancelled && d) setLastScan(d);
    })();
    return () => { cancelled = true; };
  }, [dataVersion]);

  // Toasts disappear after 2.6 s.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast((cur) => (cur?.key === toast.key ? null : cur)), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const show = (text: string, ok = true) => setToast({ text, ok, key: ++toastKey.current });

  /** Sends a button to the server; shows its refusal, or the success message. */
  const run = async (a: Action, okText: string) => {
    const refused = await act(a);
    if (refused) show(refused, false); else if (okText) show(okText);
    return !refused;
  };

  const start = async () => {
    setBusy(true);
    try { await run({ action: "start" }, "Autonomous scan started"); } finally { setBusy(false); }
  };
  const pause = () => run({ action: "pause" }, "Mission paused");
  const resume = () => run({ action: "resume" }, "Mission resumed");
  const stop = () => run({ action: "stop" }, "Rover stopped");
  const estop = async () => {
    if (S.emergencyStopActive) return;
    await run({ action: "estop" }, "Emergency stop engaged");
  };
  const reset = () => run({ action: "estop-reset" }, "Emergency stop reset");
  const manualToggle = (on: boolean) => run({ action: "manual", enabled: on }, on ? "Manual mode on — drive with the pad or arrow keys" : "Manual mode off");
  const move = async (d: Direction) => {
    const ok = await run({ action: "move", direction: d }, d === "Stop" ? "Rover halted" : "");
    if (!ok) return;
    setPressed(d);
    setTimeout(() => setPressed((p) => (p === d ? "" : p)), 180);
  };

  // Keyboard driving: arrows / WASD move, Space halts, Esc is the emergency stop.
  const onKey = useRef<(cmd: KeyCommand) => void>(() => {});
  useEffect(() => {
    onKey.current = (cmd) => {
      if (cmd === "EStop") void estop();
      else if (canDrive) void move(cmd);
    };
  });
  useEffect(() => {
    let last = 0;
    const handler = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName ?? "";
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      const cmd = KEY_MAP[e.key] ?? KEY_MAP[(e.key ?? "").toLowerCase()];
      if (!cmd) return;
      e.preventDefault();
      const now = Date.now();
      if (cmd !== "EStop" && now - last < 220) return; // throttle key repeat
      last = now;
      onKey.current(cmd);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const pressedCss = (d: string) => (pressed === d ? "pressed" : "");
  const badge = <span className={`status-badge ${Ui.statusCss(S)}`}>{Ui.statusText(S)}</span>;

  return (
    <>
      <title>Rover Control · HydroRover AI</title>

      <div className="page-heading">
        <div><div className="eyebrow">OPERATIONS / CONTROL</div><h1>Rover Control</h1><p>Manage autonomous missions and manual movement.</p></div>
        {badge}
      </div>

      {!S.connected && (
        <div className="offline-banner"><b>Rover offline</b><span>No telemetry from the rover ({Ui.lastSeen(S)}). Missions and driving unlock when it connects. The rover sends its status to <code>POST /api/rover/telemetry</code>; see <code>docs/ROVER-PROTOCOL.md</code>.</span></div>
      )}
      {S.emergencyStopActive && (
        <div className="estop-banner"><b>⛔ E-STOP ACTIVE</b><span>Motors are disabled. Reset the emergency stop to resume operations.</span><button className="btn btn-light" onClick={reset}>Reset E-Stop</button></div>
      )}

      <div className="control-layout">
        <section className="panel">
          <div className="section-head"><div><h3>Mission controls</h3><p>Autonomous navigation and scanning</p></div><span className={`live-label ${S.connected ? "" : "off"}`}><i></i> {S.connected ? "CONNECTED" : "OFFLINE"}</span></div>

          <div className={`mission-box ${S.hasActiveMission ? "" : "empty"}`}>
            {S.hasActiveMission ? (
              <>
                <div className="flex-between"><b>{S.missionName}</b><span className="muted">{S.stationsCompleted} / {S.stationsTotal} stops</span></div>
                <div className="progress-track"><div className="progress-fill" style={{ width: `${S.missionProgress}%` }}></div></div>
                {S.scanPhase && (
                  <div className={`phase-line ${S.obstacleDetected ? "blocked" : ""}`}>
                    <i></i><b>{S.scanPhase}</b>{S.phaseSecondsLeft > 0 && <span>{S.phaseSecondsLeft} s</span>}
                    <small>{S.currentStation} · checking {scanSides === "Both" ? "left + right" : scanSides.toLowerCase()}</small>
                  </div>
                )}
                <div className="mission-foot"><span>{S.missionProgress}% · ◷ {mmss(S.missionElapsedSeconds)}</span><span>{S.healthyCount} healthy · <b className="warn-text">{S.symptomCount} flagged</b> · ETA {S.etaMinutes} min</span></div>
              </>
            ) : (
              <span>No mission running. Start a scan to sweep all {S.stationsTotal} stops. <Link className="text-link" href="/monitoring">Change the route →</Link></span>
            )}
          </div>

          <div className="control-buttons">
            <button className="btn btn-primary" disabled={S.hasActiveMission || S.emergencyStopActive || busy || !S.connected} onClick={start}><Icon name="play" size={14} /> Start scan</button>
            <button className="btn btn-outline" disabled={!S.hasActiveMission || S.missionPaused} onClick={pause}><Icon name="pause" size={14} /> Pause</button>
            <button className="btn btn-outline" disabled={!S.missionPaused || S.emergencyStopActive || !S.connected} onClick={resume}><Icon name="play" size={14} /> Resume</button>
            <button className="btn btn-outline danger-outline" disabled={!S.hasActiveMission && S.status !== "Moving"} onClick={stop}><Icon name="stop" size={14} /> Stop</button>
          </div>

          <div className="divider"></div>
          <div className="section-head">
            <div><h3>Manual drive</h3><p>{S.manualMode ? "Use the pad or your keyboard to drive." : "Turn on manual mode to unlock driving. An active scan will pause."}</p></div>
            <label className="switch" title="Manual mode"><input type="checkbox" checked={S.manualMode} disabled={S.emergencyStopActive || !S.connected} onChange={(e) => manualToggle(e.target.checked)} /><span></span></label>
          </div>
          <div className={`dpad ${S.manualMode && !S.emergencyStopActive ? "armed" : ""}`}>
            <button onClick={() => move("Forward")} disabled={!canDrive} className={pressedCss("Forward")} title="Forward (↑ / W)"><Icon name="arrow-up" /></button>
            <button onClick={() => move("Left")} disabled={!canDrive} className={pressedCss("Left")} title="Left (← / A)"><Icon name="arrow-left" /></button>
            <button className="dpad-center" onClick={() => move("Stop")} disabled={!canDrive} title="Halt (Space)"><Icon name="stop" size={14} /></button>
            <button onClick={() => move("Right")} disabled={!canDrive} className={pressedCss("Right")} title="Right (→ / D)"><Icon name="arrow-right" /></button>
            <button onClick={() => move("Backward")} disabled={!canDrive} className={pressedCss("Backward")} title="Backward (↓ / S)"><Icon name="arrow-down" /></button>
          </div>
          <p className="hint"><Icon name="keyboard" size={13} /> Arrow keys or W A S D to drive · Space to halt · Esc for emergency stop</p>
          <button className="btn btn-emergency" onClick={estop} disabled={S.emergencyStopActive}>⛔ &nbsp; EMERGENCY STOP</button>
        </section>

        <section className="panel">
          <div className="section-head"><div><h3>Phone camera</h3><p>Overhead view · phone mounted above the lettuce, lens facing down</p></div><span className={`live-label ${hasStream ? "" : "off"}`}><i></i> {hasStream ? "LIVE" : "NOT CONNECTED"}</span></div>
          <div className="camera-feed overhead">
            {hasStream ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cameraUrl} alt="Overhead phone camera stream" />
                <div className="cam-reticle"></div>
              </>
            ) : lastScan && lastScanImage ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={lastScanImage} alt={`Latest capture of ${lastScan.plant_id}`} />
                <div className="cam-hud">
                  <span>Last capture · {lastScan.plant_id} · {lastScan.station}</span>
                  <span className={`result-pill ${lastScan.result === "Healthy" ? "healthy" : "sick"}`}>{Ui.resultText(lastScan.result)} · {Ui.pct(lastScan.confidence)}</span>
                </div>
              </>
            ) : (
              <div className="phone-setup">
                <svg viewBox="0 0 240 150" aria-hidden="true">
                  {/* mount arm */}
                  <path d="M28 140 V22 H96" fill="none" stroke="#4b6b58" strokeWidth="5" strokeLinecap="round" />
                  {/* phone, lens down */}
                  <rect x="92" y="12" width="64" height="20" rx="5" fill="#0f1d15" stroke="#86efac" strokeWidth="2" />
                  <circle cx="124" cy="32" r="4" fill="#86efac" />
                  {/* field of view */}
                  <path d="M124 36 L84 112 H164 Z" fill="rgba(134,239,172,.12)" stroke="rgba(134,239,172,.5)" strokeDasharray="4 4" />
                  {/* lettuce seen from the side */}
                  <ellipse cx="124" cy="112" rx="34" ry="12" fill="#22c55e" />
                  <ellipse cx="108" cy="108" rx="14" ry="9" fill="#4ade80" />
                  <ellipse cx="140" cy="108" rx="14" ry="9" fill="#4ade80" />
                  <ellipse cx="124" cy="104" rx="12" ry="8" fill="#86efac" />
                  {/* tray */}
                  <rect x="70" y="122" width="108" height="10" rx="3" fill="#2b4032" />
                </svg>
                <b>Phone camera not connected</b>
                <small>Mount the phone above the lettuce with the lens facing down, run an IP-camera app on it, then paste its stream URL in <Link href="/settings">Settings</Link>.</small>
              </div>
            )}
            <span className="camera-overlay">PHONE CAM · TOP VIEW · {clock ? hhmmss(new Date(clock * 1000)) : ""}</span>
          </div>
          <div className="camera-foot">
            <span>● Stream status</span>
            <b>{hasStream ? "Streaming from " + cameraUrl : "No stream URL set"}</b>
          </div>

          <div className="divider"></div>
          <h3>Navigation sensors</h3>
          {S.connected && S.hasLineSensors ? (
            <>
              <div className="line-sensors">
                {[0, 1, 2].map((i) => <span key={i} className={(S.lineSensorMask & (1 << (2 - i))) !== 0 ? "sensor-on" : ""}></span>)}
              </div>
              <div className="progress-head"><b>Line tracking</b><span>{Ui.lineLabel(S.lineSensorMask)} · {bitCount(S.lineSensorMask)}/{Ui.LINE_CHANNELS} sensors on line</span></div>
              <div className="progress-track"><div className="progress-fill" style={{ width: `${Ui.lineConfidence(S.lineSensorMask)}%` }}></div></div>
            </>
          ) : (
            <p className="muted no-data">No line-sensor data yet.</p>
          )}
          {S.obstacleDetected && (
            <div className="obstacle-banner">⚠ Blocker {Ui.obstacle(S)} ahead · rover stopped{S.blockedSecondsLeft > 0 ? ` · pausing the mission in ${S.blockedSecondsLeft}s if it doesn't clear` : ""}</div>
          )}
          <div className="mini-kpis">
            <div><small>STOP</small><b>{Ui.stopName(S)}</b></div>
            <div><small>SPEED</small><b>{Ui.speed(S)}</b></div>
            <div><small>HEADING</small><b>{Ui.heading(S)}</b></div>
            <div><small>OBSTACLE</small><b>{Ui.obstacle(S)}</b></div>
          </div>

          <div className="divider"></div>
          <div className="section-head"><div><h3>Activity log</h3><p>Latest rover events</p></div><Link className="text-link" href="/monitoring">Telemetry →</Link></div>
          <div className="event-list">
            {events.slice(0, 6).map((e) => (
              <div key={e.id} className={`event-row ${e.severity.toLowerCase()}`}><i></i><b>{e.title}</b><span>{e.message}</span><small>{hhmmss(new Date(e.at))}</small></div>
            ))}
          </div>
        </section>
      </div>

      {toast && <div className="toast" key={toast.key}>{toast.ok ? "✓" : "⚠"} {toast.text}</div>}
    </>
  );
}
