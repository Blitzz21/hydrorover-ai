"use client";
// Power system, link, sensor connectivity and the navigation event log (bottom of the Location & setup page).
import { Icon } from "@/components/Icon";
import { useLive } from "@/components/live";
import * as Ui from "@/lib/ui";
import { hms, isToday } from "./shared";

type SensorState = "OK" | "Warning" | "Fault";
interface Sensor { name: string; state: SensorState; detail: string }

function popCount(v: number) { let n = 0; for (let x = v >>> 0; x; x &= x - 1) n++; return n; }

export function StatusPanels() {
  const { rover: S, farm, events: all } = useLive();
  const events = all.slice(0, 15);
  const cameraUrl = farm?.camera_stream_url ?? "";
  const obstacleCheck = farm?.obstacle_check ?? true;
  const bp = S.batteryPercent;
  const P = (v: number) => String(Math.round(v * 10) / 10);
  const color = bp > 30 ? "#16a34a" : bp > 15 ? "#eab308" : "#ef4444";

  const on = popCount(S.lineSensorMask);
  const sensors: Sensor[] = [
    S.connected
      ? { name: "Rover link", state: "OK", detail: `Online · ${Ui.lastSeen(S)}` }
      : { name: "Rover link", state: "Fault", detail: `Offline · ${Ui.lastSeen(S)}` },
    !cameraUrl.trim()
      ? { name: "Phone camera", state: "Warning", detail: "No stream URL set" }
      : { name: "Phone camera", state: "OK", detail: "Overhead stream configured" },
    !S.connected || !S.hasLineSensors
      ? { name: "Line sensors", state: "Warning", detail: "No data" }
      : { name: "Line sensors", state: on === 0 ? "Fault" : "OK", detail: `3-channel · ${Ui.lineLabel(S.lineSensorMask)}` },
    !S.connected || !S.hasObstacleReading
      ? { name: "Ultrasonic", state: "Warning", detail: obstacleCheck ? "No data" : "No data · blocker check off" }
      : !obstacleCheck
        ? { name: "Ultrasonic", state: "Warning", detail: `${Ui.obstacle(S)} · blocker check off` }
        : S.obstacleDetected
          ? { name: "Ultrasonic", state: "Warning", detail: `Object ${Ui.obstacle(S)} ahead` }
          : { name: "Ultrasonic", state: "OK", detail: `Clear · ${Ui.obstacle(S)}` },
    !S.connected
      ? { name: "GPS module", state: "Warning", detail: "No data" }
      : S.hasGpsFix ? { name: "GPS module", state: "OK", detail: "Fix" } : { name: "GPS module", state: "Fault", detail: "No fix" },
    !S.connected
      ? { name: "Motor driver", state: "Warning", detail: "No data" }
      : S.emergencyStopActive
        ? { name: "Motor driver", state: "Fault", detail: "Stopped by E-stop" }
        : { name: "Motor driver", state: "OK", detail: S.speedMps > 0 ? `Driving · ${Ui.speed(S)}` : "Stopped" },
  ];

  return (
    <div className="content-grid monitoring-grid mt-20">
      <section className="panel">
        <div className="section-head"><div><h3>Power system</h3><p>Battery and estimated runtime</p></div></div>
        {S.connected && S.hasBattery ? (
          <div className="battery-gauge">
            <div className="battery-ring" style={{ background: `conic-gradient(${color} 0 ${P(bp)}%,#e9f0ea ${P(bp)}% 100%)` }}><b>{bp.toFixed(0)}%</b></div>
            <div>
              <b>{bp > 30 ? "Healthy charge" : bp > 15 ? "Charge getting low" : "Low battery — dock now"}</b>
              <small>Reported by the rover</small>
              <small>{Ui.lastSeen(S)}</small>
            </div>
          </div>
        ) : (
          <div className="battery-gauge">
            <div className="battery-ring" style={{ background: "#e9f0ea" }}><b>—</b></div>
            <div><b>No battery data</b><small>{S.connected ? "The rover isn't reporting its battery yet." : `Rover offline · ${Ui.lastSeen(S)}`}</small></div>
          </div>
        )}
        <div className={`link-card ${S.connected ? S.link : "offline"}`} id="link-card">
          <span className="ic"><Icon name={Ui.linkIcon(S)} size={18} /></span>
          <div>
            <b>{Ui.linkText(S)}</b>
            {!S.connected
              ? <span>{S.hasActiveMission ? "It keeps driving the saved plan and stores what it sees. It uploads everything when Wi-Fi or mobile data is back." : "It uses Wi-Fi first, then mobile data. With neither, it still runs its saved plan and uploads later."}</span>
              : S.link === "cellular"
                ? <span>Wi-Fi is out of reach, so the rover is using its SIM&apos;s mobile data.</span>
                : <span>Mobile data takes over if Wi-Fi drops. With no signal at all it works offline.</span>}
          </div>
        </div>
        <div className="divider"></div>
        <h3>Sensor connectivity</h3>
        <div className="sensor-grid">
          {sensors.map((s) => (
            <div className="sensor-card" key={s.name}><span className={`sensor-indicator ${s.state.toLowerCase()}`}></span><div><b>{s.name}</b><small>{s.detail}</small></div><strong className={s.state.toLowerCase()}>{s.state}</strong></div>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="section-head"><div><h3>Navigation event log</h3><p>Stops, camera checks, blockers and mission diagnostics · newest first</p></div><span className="muted">{events.length} events this session</span></div>
        <div className="alert-list">
          {events.length === 0 && <p className="muted">No events yet.</p>}
          {events.map((e) => {
            const at = new Date(e.at);
            return (
              <div className="alert-row" key={e.id}>
                <span className={`alert-symbol ${e.severity.toLowerCase()}`}>{e.severity === "Critical" ? "!" : e.severity === "Warning" ? "△" : "i"}</span>
                <div><b>{e.title}</b><p>{e.message}</p><small>{isToday(at) ? "Today" : at.toLocaleDateString(undefined, { month: "short", day: "numeric" })} · {hms(at)}</small></div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
