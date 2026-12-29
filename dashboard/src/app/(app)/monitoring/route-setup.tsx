"use client";
// "Scan route setup" panel of the Location & setup page: stops, camera sides and time, blocker check.
import { Fragment, useState, type FormEvent } from "react";
import { useLive } from "@/components/live";
import type { Farm, PlanStop, Side } from "@/lib/types";
import { f1, f2, hms, SIDES, sideLabel, postJson } from "./shared";

type NumKey = "station_count" | "stops_per_row" | "station_spacing_cm" | "scan_interval_seconds" | "obstacle_stop_cm" | "obstacle_wait_seconds";
interface Route {
  station_count: string; stops_per_row: string; station_spacing_cm: string; scan_sides: Side;
  scan_interval_seconds: string; obstacle_check: boolean; obstacle_stop_cm: string; obstacle_wait_seconds: string;
}

// Same ranges and messages as the first dashboard's RouteSetup.
const RULES: Record<NumKey, [number, number, string]> = {
  station_count: [1, 1000, "Stops must be between 1 and 1000."],
  stops_per_row: [1, 50, "Stops per row must be between 1 and 50."],
  station_spacing_cm: [5, 100, "Spacing must be between 5 and 100 cm."],
  scan_interval_seconds: [1, 120, "Camera time must be between 1 and 120 seconds."],
  obstacle_stop_cm: [5, 200, "Stop distance must be between 5 and 200 cm."],
  obstacle_wait_seconds: [1, 120, "Wait time must be between 1 and 120 seconds."],
};
const NUM_KEYS = Object.keys(RULES) as NumKey[];

const fromFarm = (f: Farm): Route => ({
  station_count: String(f.station_count ?? 24), stops_per_row: String(f.stops_per_row ?? 8), station_spacing_cm: String(f.station_spacing_cm ?? 30),
  scan_sides: f.scan_sides ?? "Both", scan_interval_seconds: String(f.scan_interval_seconds ?? 4), obstacle_check: f.obstacle_check ?? true,
  obstacle_stop_cm: String(f.obstacle_stop_cm ?? 25), obstacle_wait_seconds: String(f.obstacle_wait_seconds ?? 10),
});

function validate(r: Route): Partial<Record<string, string>> {
  const e: Partial<Record<string, string>> = {};
  for (const k of NUM_KEYS) {
    const t = r[k].trim(), n = Number(t);
    if (!t || !Number.isInteger(n)) e[k] = "The field must be a whole number.";
    else if (n < RULES[k][0] || n > RULES[k][1]) e[k] = RULES[k][2];
  }
  return e;
}

interface Props {
  seed: Farm | null;
  planDone: boolean;
  stops: PlanStop[];
  loopCount: number;
  loopLen: number;
  maxSpeed: number;
  onEditStops: () => void;
}

export function RoutePanel(p: Props) {
  if (!p.seed) {
    return (
      <section className="panel route-panel">
        <div className="section-head">
          <div><h3>Scan route setup</h3><p>How many stops the rover makes, which side the camera checks, how long it looks at each lettuce, and what happens when something is in the way.</p></div>
          <span className="result-pill healthy">SAVED</span>
        </div>
        <div className="skeleton">Loading route…</div>
      </section>
    );
  }
  return <RouteForm {...p} seed={p.seed} />;
}

function RouteForm({ seed, planDone, stops, loopCount, loopLen, maxSpeed, onEditStops }: Props & { seed: Farm }) {
  const { farm, rover, reloadFarm } = useLive();
  const [base, setBase] = useState<Route>(() => fromFarm(seed));
  const [route, setRoute] = useState<Route>(base);
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [serverErrs, setServerErrs] = useState<Partial<Record<string, string>>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ok, setOk] = useState(true);
  const [message, setMessage] = useState("");

  const errs = validate(route);
  const shown = (k: string) => serverErrs[k] ?? (touched.has(k) ? errs[k] : undefined);
  // Last valid value of a number field (what the preview uses while a field is being typed).
  const n = (k: NumKey) => (errs[k] ? Number(base[k]) || 0 : Number(route[k]));
  const sideCount = route.scan_sides === "Both" ? 2 : 1;
  const count = n("station_count"), perRow = n("stops_per_row"), spacing = n("station_spacing_cm"), secs = n("scan_interval_seconds");
  const rows = Math.ceil(Math.max(1, count) / Math.max(1, perRow));
  const lettuceChecks = stops.reduce((a, s) => a + (s.side === "Both" ? 2 : 1), 0);
  const sideCounts = (() => {
    const l = stops.filter((s) => s.side === "Left").length, r = stops.filter((s) => s.side === "Right").length, b = stops.filter((s) => s.side === "Both").length;
    const t = ([[b, "both sides"], [l, "left only"], [r, "right only"]] as [number, string][]).filter((x) => x[0] > 0).map((x) => `${x[0]} ${x[1]}`).join(" · ");
    return t || "no stops";
  })();
  const sweepText = (() => {
    if (planDone) {
      const looks = lettuceChecks * secs + stops.length * 2; // + turning the camera
      const driving = loopLen / Math.max(0.05, maxSpeed * 0.31);
      const t = looks + driving;
      return t < 90 ? `${Math.round(t)} s` : `${Math.ceil(t / 60)} min`;
    }
    const st = Math.max(1, count);
    const drive = Math.max(1, Math.ceil(spacing / 100 / Math.max(0.05, maxSpeed * 0.31)));
    const t = st * (secs * sideCount) + (st - 1) * drive;
    return t < 90 ? `${Math.round(t)} s` : `${Math.ceil(t / 60)} min`;
  })();

  function change<K extends keyof Route>(k: K, v: Route[K]) {
    const next = { ...route, [k]: v };
    const t = new Set(touched).add(k);
    setRoute(next); setTouched(t); setDirty(true);
    setServerErrs((s) => { const c = { ...s }; delete c[k]; return c; });
    const e = validate(next);
    if ([...t].some((x) => e[x])) { setOk(false); setMessage("Please fix the highlighted fields."); }
    else setMessage("");
  }

  async function save(ev: FormEvent) {
    ev.preventDefault();
    setTouched(new Set(NUM_KEYS));
    if (Object.keys(errs).length) { setOk(false); setMessage("Please fix the highlighted fields."); return; }
    setSaving(true);
    try {
      const body = {
        station_count: Number(route.station_count), stops_per_row: Number(route.stops_per_row), station_spacing_cm: Number(route.station_spacing_cm),
        scan_sides: route.scan_sides, scan_interval_seconds: Number(route.scan_interval_seconds), obstacle_check: route.obstacle_check,
        obstacle_stop_cm: Number(route.obstacle_stop_cm), obstacle_wait_seconds: Number(route.obstacle_wait_seconds),
      };
      const r = await postJson("/api/farm/settings", body);
      if (r.errors) { setServerErrs(r.errors); setOk(false); setMessage("Please fix the highlighted fields."); return; }
      if (!r.ok) throw new Error(r.error ?? "Something went wrong.");
      setBase(route); setDirty(false); setOk(true);
      setMessage(`Route saved at ${hms(new Date())} and sent to the rover.`);
      void reloadFarm();
    } catch (e) { setOk(false); setMessage("Could not save: " + (e instanceof Error ? e.message : String(e))); }
    finally { setSaving(false); }
  }

  function revert() {
    const r = fromFarm(farm ?? seed);
    setBase(r); setRoute(r); setTouched(new Set()); setServerErrs({});
    setDirty(false); setOk(true); setMessage("Changes discarded.");
  }

  const numField = (k: NumKey, id: string, label: string, disabled = false) => (
    <>
      <label className="field-label" htmlFor={id}>{label}</label>
      <input id={id} type="number" className={`form-control${shown(k) ? " invalid" : ""}`} value={route[k]} disabled={disabled}
        onChange={(e) => change(k, e.target.value)} />
      {shown(k) && <div className="validation-message">{shown(k)}</div>}
    </>
  );

  return (
    <section className="panel route-panel">
      <div className="section-head">
        <div><h3>Scan route setup</h3><p>{planDone ? "Stops and sides come from the farm map. Set how long the camera looks at each lettuce and what happens when something is in the way." : "How many stops the rover makes, which side the camera checks, how long it looks at each lettuce, and what happens when something is in the way."}</p></div>
        <span className={`result-pill ${dirty ? "sick" : "healthy"}`}>{dirty ? "UNSAVED CHANGES" : "SAVED"}</span>
      </div>

      <form onSubmit={save} noValidate>
        <div className="route-grid">
          <div className="route-card">
            <div className="route-card-head"><span className="route-num">1</span><div><b>Stops</b><small>Where the rover pauses to look</small></div></div>
            {planDone ? (
              <div className="plan-note"><b>{stops.length} stops</b><span>plotted on the farm map, on a {loopCount}-point loop</span>
                <button type="button" className="btn btn-outline slim-btn" onClick={onEditStops}>Edit stops on the map</button></div>
            ) : (
              <>
                {numField("station_count", "r-stops", "How many stops · 1 – 1000")}
                {numField("stops_per_row", "r-perrow", "Stops per row · 1 – 50")}
                {numField("station_spacing_cm", "r-spacing", "Distance between stops (cm) · 5 – 100")}
                <p className="panel-sub">Or plot each stop on the farm map above.</p>
              </>
            )}
          </div>

          <div className="route-card">
            <div className="route-card-head"><span className="route-num">2</span><div><b>Camera check</b><small>The camera turns to look at each lettuce</small></div></div>
            {planDone ? (
              <p className="plan-note small">Sides are set for each stop on the farm map: {sideCounts}</p>
            ) : (
              <>
                <span className="field-label">Check which side of the rover</span>
                <div className="seg" role="radiogroup" aria-label="Sides to check">
                  {SIDES.map((side) => (
                    <button key={side} type="button" role="radio" aria-checked={route.scan_sides === side ? "true" : "false"} className={route.scan_sides === side ? "on" : ""}
                      onClick={() => { if (route.scan_sides !== side) change("scan_sides", side); }}>
                      {sideLabel(side)}
                    </button>
                  ))}
                </div>
              </>
            )}
            <label className="field-label" htmlFor="r-secs">Camera time per lettuce · <b>{route.scan_interval_seconds} s</b></label>
            <div className="range-row">
              <input type="range" min={1} max={30} value={Math.min(secs, 30)} aria-label="Camera seconds per lettuce"
                onChange={(e) => change("scan_interval_seconds", e.target.value)} />
              <input id="r-secs" type="number" className={`form-control slim${shown("scan_interval_seconds") ? " invalid" : ""}`} value={route.scan_interval_seconds}
                onChange={(e) => change("scan_interval_seconds", e.target.value)} />
            </div>
            {shown("scan_interval_seconds") && <div className="validation-message">{shown("scan_interval_seconds")}</div>}
            <p className="panel-sub">How long the rover holds still while the AI decides whether the lettuce is healthy or defective. Longer gives the AI more photos to choose from; 3–6 s is a good start.</p>
          </div>

          <div className={`route-card ${route.obstacle_check ? "" : "warn"}`}>
            <div className="route-card-head"><span className="route-num">3</span><div><b>Blocker check</b><small>Ultrasonic sensor at the front</small></div></div>
            <label className="switch-line">
              <span className="switch"><input type="checkbox" id="r-obstacle" checked={route.obstacle_check} onChange={(e) => change("obstacle_check", e.target.checked)} /><span></span></span>
              <span>Stop when something blocks the path</span>
            </label>
            {numField("obstacle_stop_cm", "r-stopcm", "Stop if an object is closer than (cm) · 5 – 200", !route.obstacle_check)}
            {numField("obstacle_wait_seconds", "r-wait", "Wait for it to clear (seconds) · 1 – 120", !route.obstacle_check)}
            {route.obstacle_check
              ? <p className="panel-sub">If the path is still blocked after the wait, the mission pauses and you get an alert.</p>
              : <p className="route-warn">⚠ The rover will keep driving into anything in its path. Only turn this off for testing.</p>}
          </div>
        </div>

        <div className="route-preview">
          {planDone ? (
            <div className="route-summary wide">
              <div><small>STOPS</small><b>{stops.length}</b><span>from the farm map</span></div>
              <div><small>LETTUCE CHECKED</small><b>{lettuceChecks}</b><span>{sideCounts}</span></div>
              <div><small>LOOP LENGTH</small><b>{f1(loopLen)} m</b><span>{loopCount} loop points</span></div>
              <div><small>FULL SWEEP</small><b>≈ {sweepText}</b><span>{secs} s per lettuce + driving</span></div>
            </div>
          ) : (
            <>
              <div className="route-svg-wrap">
                <RoutePreview count={count} perRow={perRow} sides={route.scan_sides}
                  active={rover.hasActiveMission ? Math.min(rover.stationsCompleted, Math.min(Math.max(count, 1), 100) - 1) : -1} />
              </div>
              <div className="route-summary">
                <div><small>STOPS</small><b>{count}</b><span>in {rows} row{rows === 1 ? "" : "s"}</span></div>
                <div><small>LETTUCE CHECKED</small><b>{count * sideCount}</b><span>{route.scan_sides === "Both" ? "left and right" : route.scan_sides.toLowerCase() + " side"}</span></div>
                <div><small>ROW LENGTH</small><b>{f2(Math.max(0, Math.min(count, perRow) - 1) * spacing / 100)} m</b><span>{spacing} cm apart</span></div>
                <div><small>FULL SWEEP</small><b>≈ {sweepText}</b><span>{secs} s × {sideCount} per stop + driving</span></div>
              </div>
            </>
          )}
        </div>

        <div className="save-row">
          {rover.hasActiveMission && (
            <span className="muted">A mission is running: stop count, rows, spacing and sides apply to the next mission. Camera time and blocker settings apply now.</span>
          )}
          <span className={ok ? "" : "bad"}>{message}</span>
          <button type="button" className="btn btn-outline" onClick={revert} disabled={!dirty}>Discard changes</button>
          <button className="btn btn-primary" type="submit" id="save-route-btn" disabled={saving}>{saving ? "Saving…" : "Save route setup"}</button>
        </div>
      </form>
    </section>
  );
}

/** Top-down sketch of the route: snaking rows, a dot per stop, lettuce on the sides being checked, and the rover. */
function RoutePreview({ count, perRow, sides, active }: { count: number; perRow: number; sides: Side; active: number }) {
  const per = Math.min(50, Math.max(1, perRow));
  const total = Math.min(100, Math.max(1, count));
  const rows = Math.ceil(total / per);
  const maxCols = 16, maxRows = 6;
  const cols = Math.min(per, maxCols);
  const shownRows = Math.min(rows, maxRows);
  const gx = 46, gy = 64, padX = 44, padY = 34;
  const w = padX * 2 + Math.max(1, cols - 1) * gx;
  const h = padY * 2 + (shownRows - 1) * gy;
  const left = sides === "Left" || sides === "Both";
  const right = sides === "Right" || sides === "Both";
  const F = (v: number) => f1(v);
  const pos = (k: number): [number, number] => {
    const r = Math.floor(k / per); let c = k % per;
    if (r % 2 === 1) c = per - 1 - c;
    return [padX + Math.min(c, maxCols - 1) * gx, padY + r * gy];
  };
  const last = Math.min(total, shownRows * per) - 1;
  let d = "";
  for (let k = 0; k <= last; k++) { const [x, y] = pos(k); d += (k === 0 ? "M" : " L") + F(x) + " " + F(y); }
  const items = [];
  for (let k = 0; k <= last; k++) {
    const [x, y] = pos(k);
    const done = active >= 0 && k < active;
    // Left/right are relative to the direction of travel, so they swap on screen on rows driven back.
    const reverse = Math.floor(k / per) % 2 === 1;
    const plants: [boolean, number][] = [[left, reverse ? 18 : -18], [right, reverse ? -18 : 18]];
    items.push(
      <Fragment key={k}>
        {plants.map(([show, dy], i) => (
          <circle key={i} cx={F(x)} cy={F(y + dy)} r="7" className={show ? (done ? "route-plant done" : "route-plant on") : "route-plant off"} />
        ))}
        <circle cx={F(x)} cy={F(y)} r={k === active ? "7" : "4.5"} className={k === active ? "route-stop now" : done ? "route-stop done" : "route-stop"} />
        {(k === 0 || (k === last && last > 0)) && (
          <text x={F(x + (k === 0 ? -1 : Math.floor(k / per) % 2 === 0 ? 1 : -1) * 28)} y={F(y + 4)} className="route-label">
            {k === 0 ? "Start" : last + 1 < total ? "…" : "End"}
          </text>
        )}
      </Fragment>,
    );
  }
  return (
    <svg viewBox={`0 0 ${F(w)} ${F(h)}`} className="route-svg" role="img" aria-label={`Route preview: ${total} stops in ${rows} rows`}>
      <path d={d} className="route-path" />
      {items}
    </svg>
  );
}
