import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import type { DiseaseCategory, Farm, RoverState, Severity } from "./types";
import { EMPTY_STATE, MAX_STOPS } from "./types";
import { condition as conditionText, diseaseFor } from "./ui";
import type { Action } from "./rover-actions";

// Link to the real rover (port of the first dashboard's RoverLinkService). Nothing is simulated: every reading
// comes from telemetry the rover posts, and dashboard buttons become commands the rover collects in the reply.
// State lives in Supabase (rover_state) instead of server memory, so it works on serverless hosting.

const OFFLINE_AFTER_MS = Math.min(120, Math.max(2, Number(process.env.ROVER_OFFLINE_AFTER_SECONDS) || 10)) * 1000;
const MOVE_COMMAND_LIFETIME_MS = 1500;
const SEVERITIES: Severity[] = ["Info", "Warning", "Critical"];

interface Row {
  farm_id: string;
  last_seen_at: string | null;
  state: Partial<RoverState>;
  estop_cmd: number; manual_cmd: number; pause_cmd: number;
  low_battery_alerted: boolean; lost_alerted: boolean;
  last_stored_stops: number; last_gps_at: string | null;
}

type Patch = Partial<Omit<Row, "farm_id" | "state">>;

class Ctx {
  s: RoverState;
  events: { title: string; message: string; severity: Severity; at?: string }[] = [];
  alerts: { title: string; message: string; severity: Severity; created_at?: string }[] = [];
  patch: Patch = {};
  constructor(public farmId: string, public row: Row, public farm: Farm) {
    this.s = { ...EMPTY_STATE, ...(row.state ?? {}) };
  }
  get connected() {
    return !!this.row.last_seen_at && Date.now() - Date.parse(this.row.last_seen_at) <= OFFLINE_AFTER_MS;
  }
  log(title: string, message: string, severity: Severity = "Info") {
    this.events.push({ title: clip(title, 120), message: clip(message, 400), severity });
    this.s.navigationMessage = title;
  }
  alert(title: string, message: string, severity: Severity) {
    this.alerts.push({ title: clip(title, 120), message: clip(message, 600), severity });
  }
}

const db = () => supabaseAdmin();
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n));
const sev = (v: unknown): Severity => SEVERITIES.find((x) => x.toLowerCase() === String(v ?? "").toLowerCase()) ?? "Info";

async function load(farmId: string): Promise<Ctx> {
  const [{ data: row, error: e1 }, { data: farm, error: e2 }] = await Promise.all([
    db().from("rover_state").select("*").eq("farm_id", farmId).single(),
    db().from("farms").select("*").eq("id", farmId).single(),
  ]);
  if (e1 || e2 || !row || !farm) throw new Error("Farm not found");
  return new Ctx(farmId, row as Row, farm as Farm);
}

async function save(c: Ctx) {
  const ops: PromiseLike<unknown>[] = [
    db().from("rover_state").update({ ...c.patch, state: c.s, updated_at: new Date().toISOString() }).eq("farm_id", c.farmId),
  ];
  if (c.events.length) {
    const now = Date.now();
    ops.push(db().from("rover_events").insert(c.events.map((e, i) => ({ farm_id: c.farmId, title: e.title, message: e.message, severity: e.severity, at: e.at ?? new Date(now + i).toISOString() }))));
  }
  if (c.alerts.length) ops.push(db().from("alerts").insert(c.alerts.map((a) => ({ farm_id: c.farmId, ...a }))));
  await Promise.all(ops);
  if (Math.random() < 0.02) void tidy(c.farmId);
}

/** Keeps the log and the command queue small: old events and commands the rover has long carried out. */
async function tidy(farmId: string) {
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
  await Promise.all([
    db().from("rover_commands").delete().eq("farm_id", farmId).lt("created_at", dayAgo),
    db().from("rover_events").delete().eq("farm_id", farmId).lt("at", monthAgo),
  ]);
}

async function enqueue(c: Ctx, type: string, data: unknown, lifetimeMs?: number): Promise<number> {
  const { data: cmd, error } = await db().from("rover_commands")
    .insert({ farm_id: c.farmId, type, data: data ?? null, expires_at: lifetimeMs ? new Date(Date.now() + lifetimeMs).toISOString() : null })
    .select("id").single();
  if (error || !cmd) throw new Error("Could not queue the command");
  c.s.commandsQueued = cmd.id as number;
  return cmd.id as number;
}

export interface Command { id: number; type: string; createdAt: string; expiresAt: string | null; data: unknown }

export async function pendingCommands(farmId: string, after: number): Promise<Command[]> {
  const { data } = await db().from("rover_commands").select("id,type,data,created_at,expires_at")
    .eq("farm_id", farmId).gt("id", after).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .order("id").limit(200);
  return (data ?? []).map((r) => ({ id: r.id, type: r.type, createdAt: r.created_at, expiresAt: r.expires_at, data: r.data }));
}

// ───────────────────────── helpers ─────────────────────────

const planDone = (f: Farm) => f.plan_done && (f.stops?.length ?? 0) > 0;
const plannedStops = (f: Farm) => (planDone(f) ? f.stops.length : Math.min(MAX_STOPS, Math.max(1, f.station_count)));
const sidesText = (f: Farm) => (planDone(f) ? "sides set per stop" : f.scan_sides === "Both" ? "left and right" : `${f.scan_sides.toLowerCase()} side only`);
const stopText = (s: RoverState) => s.currentStation || "its current position";

function eta(s: RoverState, f: Farm) {
  const remaining = Math.max(0, s.stationsTotal - s.stationsCompleted);
  const sides = f.scan_sides === "Both" ? 2 : 1;
  const drive = Math.max(1, Math.ceil(f.station_spacing_cm / 100 / Math.max(0.05, Number(f.max_speed) * 0.31)));
  return Math.ceil((remaining * (sides * f.scan_interval_seconds + drive)) / 60);
}

/** The route and the owner's map plan, as sent to the rover in start-mission and config commands. */
export function route(f: Farm) {
  return {
    stops: plannedStops(f),
    stopsPerRow: Math.min(50, Math.max(1, f.stops_per_row)),
    spacingCm: f.station_spacing_cm,
    sides: f.scan_sides.toLowerCase(),
    secondsPerLettuce: f.scan_interval_seconds,
    obstacleCheck: f.obstacle_check,
    obstacleStopCm: f.obstacle_stop_cm,
    obstacleWaitSeconds: f.obstacle_wait_seconds,
    maxSpeedMps: Number(f.max_speed),
    farm: f.latitude != null && f.longitude != null
      ? { latitude: f.latitude, longitude: f.longitude, name: f.name, country: f.country, region: f.region, province: f.province, city: f.city, barangay: f.barangay }
      : null,
    // Sent only after "Done": loop points in driving order, then each stop with the side(s) to check.
    plan: planDone(f)
      ? {
        loop: f.loop.map((p) => ({ latitude: p.lat, longitude: p.lng })),
        closedLoop: f.loop.length >= 3,
        stops: f.stops.map((x) => ({ n: x.n, latitude: x.lat, longitude: x.lng, side: x.side.toLowerCase(), alongM: Math.round(x.alongM * 100) / 100 })),
      }
      : null,
  };
}

function clearMission(s: RoverState) {
  Object.assign(s, { missionId: null, missionPaused: false, missionName: "", missionStartedAt: null, scanPhase: "", phaseSecondsLeft: 0, blockedSecondsLeft: 0, etaMinutes: 0 });
}

async function finishMission(c: Ctx, id: number, status: "Completed" | "Stopped", notes: string) {
  const { data: m } = await db().from("missions").select("plants_scanned,healthy_count,diseased_count").eq("id", id).eq("farm_id", c.farmId).maybeSingle();
  if (!m) return;
  await db().from("missions").update({
    status, notes, completed_at: new Date().toISOString(),
    plants_scanned: Math.max(m.plants_scanned, c.s.scannedCount),
    healthy_count: Math.max(m.healthy_count, c.s.healthyCount),
    diseased_count: Math.max(m.diseased_count, c.s.symptomCount),
  }).eq("id", id).eq("farm_id", c.farmId);
}

const setMissionStatus = (farmId: string, id: number, status: string) =>
  db().from("missions").update({ status }).eq("id", id).eq("farm_id", farmId);

// ───────────────────────── telemetry from the rover ─────────────────────────

export interface Telemetry {
  batteryPercent?: number; latitude?: number; longitude?: number; gpsFix?: boolean; speedMps?: number; headingDeg?: number;
  status?: string; emergencyStop?: boolean; manualMode?: boolean; missionId?: number; missionState?: string;
  stopsCompleted?: number; stopsTotal?: number; currentStop?: string; phase?: string; phaseSecondsLeft?: number;
  obstacleCm?: number; obstacleDetected?: boolean; blockedSecondsLeft?: number; lineSensors?: number; lastCommandId?: number;
  events?: { title?: string; message?: string; severity?: string }[];
  link?: string; signalPercent?: number; backlog?: number;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const int = (v: unknown) => { const n = num(v); return n === undefined ? undefined : Math.trunc(n); };
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export async function receiveTelemetry(farmId: string, t: Telemetry): Promise<Command[]> {
  const c = await load(farmId);
  const s = c.s, f = c.farm, r = c.row, now = new Date();
  const wasConnected = c.connected;
  c.patch.last_seen_at = now.toISOString();
  if (!wasConnected) { c.patch.lost_alerted = false; c.log("Rover connected", "Telemetry is coming in"); }

  const acked = int(t.lastCommandId) ?? 0;
  if (acked > s.commandsAcked) s.commandsAcked = acked;

  // Which link the report came over. The rover prefers Wi-Fi, falls back to mobile data, and works offline with neither.
  const l = (str(t.link) ?? "").trim().toLowerCase();
  const link = ["wifi", "wi-fi", "wlan"].includes(l) ? "wifi" : ["cellular", "mobile", "data", "lte", "4g", "3g", "5g"].includes(l) ? "cellular" : "";
  if (link && link !== s.link) {
    if (s.link) c.log(link === "wifi" ? "Rover back on Wi-Fi" : "Rover switched to mobile data", link === "wifi" ? "Reports come over Wi-Fi again" : "Wi-Fi is out of reach; reports now come over the rover's SIM");
    s.link = link;
  }
  const sig = int(t.signalPercent); if (sig !== undefined) s.signalPercent = Math.min(100, Math.max(0, sig));
  const bk = int(t.backlog);
  if (bk !== undefined) {
    if (bk > 0 && s.backlog === 0) c.log("Uploading offline data", `${bk} readings saved while the rover had no signal`);
    s.backlog = Math.max(0, bk);
  }

  const b = num(t.batteryPercent); if (b !== undefined) { s.batteryPercent = Math.min(100, Math.max(0, b)); s.hasBattery = true; }
  const fix = bool(t.gpsFix); if (fix !== undefined) s.hasGpsFix = fix;
  const lat = num(t.latitude), lng = num(t.longitude);
  if (lat !== undefined && lng !== undefined && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    s.latitude = lat; s.longitude = lng;
    if (fix === undefined) s.hasGpsFix = true;
  }
  const sp = num(t.speedMps); if (sp !== undefined) s.speedMps = Math.max(0, sp);
  const hd = num(t.headingDeg); if (hd !== undefined) s.headingDeg = ((hd % 360) + 360) % 360;
  const ob = num(t.obstacleCm); if (ob !== undefined) { s.obstacleDistanceCm = Math.max(0, ob); s.hasObstacleReading = true; }
  const od = bool(t.obstacleDetected); if (od !== undefined) s.obstacleDetected = od;
  const bl = int(t.blockedSecondsLeft); if (bl !== undefined) s.blockedSecondsLeft = Math.max(0, bl);
  const ls = int(t.lineSensors); if (ls !== undefined) { s.lineSensorMask = ls & 0b11111; s.hasLineSensors = true; }
  if (str(t.phase) !== undefined) s.scanPhase = clip(t.phase!, 60);
  const pl = int(t.phaseSecondsLeft); if (pl !== undefined) s.phaseSecondsLeft = Math.max(0, pl);
  if (str(t.currentStop)?.trim()) s.currentStation = clip(t.currentStop!.trim(), 60);

  // Fields the operator can change from the dashboard: trust the rover only once it has seen that command.
  const es = bool(t.emergencyStop); if (es !== undefined && acked >= r.estop_cmd) s.emergencyStopActive = es;
  const mm = bool(t.manualMode); if (mm !== undefined && acked >= r.manual_cmd) s.manualMode = mm;

  const st = (str(t.status) ?? "").trim().toLowerCase();
  s.status = st === "moving" ? "Moving" : st === "scanning" ? "Scanning" : st === "idle" ? "Idle" : (!wasConnected || s.status === "Offline" ? "Online" : s.status);

  // Mission progress reported by the rover.
  const mid = s.missionId ?? 0;
  let progressStored = false;
  if (mid > 0 && (t.missionId == null || t.missionId === mid)) {
    const total = int(t.stopsTotal); if (total !== undefined && total > 0) s.stationsTotal = total;
    const done = int(t.stopsCompleted);
    if (done !== undefined) {
      s.stationsCompleted = Math.min(s.stationsTotal, Math.max(0, done));
      s.missionProgress = s.stationsTotal === 0 ? 0 : Math.round((s.stationsCompleted * 100) / s.stationsTotal);
    }
    s.etaMinutes = eta(s, f);

    const ms = (str(t.missionState) ?? "").trim().toLowerCase();
    if (ms === "completed" || ms === "stopped") {
      const detections = s.healthyCount + s.symptomCount;
      c.log(ms === "completed" ? "Mission completed" : "Mission stopped by rover", `${s.stationsCompleted} of ${s.stationsTotal} stops · ${detections} detections received`);
      if (ms === "completed") c.alert("Mission completed", `Row sweep finished: ${s.stationsCompleted} stops, ${detections} detections received (${s.symptomCount} flagged).`, "Info");
      await finishMission(c, mid, ms === "completed" ? "Completed" : "Stopped", ms === "completed" ? "Completed by the rover" : "Stopped by the rover");
      clearMission(s);
    } else {
      if (acked >= r.pause_cmd && (ms === "running" || ms === "paused" || ms === "blocked")) {
        const paused = ms !== "running";
        if (paused !== s.missionPaused) {
          s.missionPaused = paused;
          await setMissionStatus(farmId, mid, paused ? "Paused" : "Running");
          if (ms === "blocked") {
            c.log("Path blocked", `Rover paused the mission at ${s.currentStation}: something is in the way`, "Critical");
            c.alert("Rover path blocked", `The rover paused before ${s.currentStation} because its path is blocked. Clear it and press Resume.`, "Critical");
          }
        }
      }
      if (s.stationsCompleted !== r.last_stored_stops) {
        c.patch.last_stored_stops = s.stationsCompleted;
        progressStored = true;
        await db().from("missions").update({ plants_scanned: s.healthyCount + s.symptomCount, healthy_count: s.healthyCount, diseased_count: s.symptomCount })
          .eq("id", mid).eq("farm_id", farmId);
      }
    }
  }

  const lastGps = r.last_gps_at ? Date.parse(r.last_gps_at) : 0;
  if (s.hasGpsFix && (s.latitude !== 0 || s.longitude !== 0) && (progressStored || (s.speedMps > 0 && now.getTime() - lastGps > 10_000))) {
    await db().from("gps_readings").insert({ farm_id: farmId, latitude: s.latitude, longitude: s.longitude, recorded_at: now.toISOString() });
    c.patch.last_gps_at = now.toISOString();
  }

  let criticalAlerted = false;
  for (const e of (t.events ?? []).slice(0, 20)) {
    const title = str(e?.title)?.trim();
    if (!title) continue;
    const sv = sev(e.severity);
    c.log(clip(title, 80), clip(str(e.message) ?? "", 300), sv);
    if (sv === "Critical" && !criticalAlerted) { criticalAlerted = true; c.alert(clip(title, 80), clip(str(e.message) ?? "", 300), sv); }
  }

  if (s.hasBattery && s.batteryPercent < 20 && !r.low_battery_alerted) {
    c.patch.low_battery_alerted = true;
    c.log("Low battery", `Battery at ${s.batteryPercent.toFixed(0)}% — return to dock soon`, "Warning");
    c.alert("Low battery", `Rover battery at ${s.batteryPercent.toFixed(0)}%. Return it to its dock.`, "Warning");
  } else if (s.batteryPercent > 30 && r.low_battery_alerted) c.patch.low_battery_alerted = false;

  await save(c);
  return pendingCommands(farmId, acked);
}

// ───────────────────────── backlog saved while offline ─────────────────────────

export interface Backlog {
  gps?: { latitude?: number; longitude?: number; at?: string }[];
  events?: { title?: string; message?: string; severity?: string; at?: string }[];
}

export async function receiveBacklog(farmId: string, b: Backlog) {
  const c = await load(farmId);
  const now = Date.now();
  const recent = (at?: string) => { const t = at ? Date.parse(at) : NaN; return Number.isFinite(t) && t <= now + 60_000 && t > now - 30 * 86_400_000; };
  const gps = (b.gps ?? []).slice(0, 5000)
    .filter((p) => recent(p.at) && num(p.latitude) !== undefined && num(p.longitude) !== undefined
      && p.latitude! >= -90 && p.latitude! <= 90 && p.longitude! >= -180 && p.longitude! <= 180 && (p.latitude !== 0 || p.longitude !== 0))
    .map((p) => ({ farm_id: farmId, latitude: p.latitude!, longitude: p.longitude!, recorded_at: new Date(p.at!).toISOString() }));
  const evs = (b.events ?? []).slice(0, 500).filter((e) => str(e?.title)?.trim() && recent(e.at))
    .sort((x, y) => Date.parse(x.at!) - Date.parse(y.at!));
  for (const e of evs) {
    const sv = sev(e.severity), title = clip(e.title!.trim(), 80) + " (while offline)", at = new Date(e.at!).toISOString();
    c.events.push({ title, message: clip(str(e.message) ?? "", 300), severity: sv, at });
    if (sv === "Critical") c.alerts.push({ title, message: clip(str(e.message) ?? "", 300), severity: sv, created_at: at });
  }
  if (gps.length + evs.length > 0) {
    c.s.lastBacklogAt = new Date(now).toISOString();
    c.log("Offline data received", `${gps.length} GPS points and ${evs.length} events recorded while the rover had no signal`);
  }
  for (let i = 0; i < gps.length; i += 1000) await db().from("gps_readings").insert(gps.slice(i, i + 1000));
  await save(c);
  return { gps: gps.length, events: evs.length };
}

// ───────────────────────── AI results ─────────────────────────

export interface DetectionInput {
  plantId?: string; station?: string; side?: string; result?: string; disease?: string; confidence?: number; imageUrl?: string; notes?: string;
  capturedAt?: string; condition?: string; conditionName?: string; conditionGroup?: string; needsReview?: boolean; modelVersion?: string;
  top?: { condition?: string; confidence?: number }[];
  boxes?: { label?: string; confidence?: number; x?: number; y?: number; w?: number; h?: number }[];
}

const DISEASES: DiseaseCategory[] = ["None", "Tipburn", "DownyMildew", "BacterialLeafSpot", "NutrientDeficiency", "Unknown"];

/** Problems with a detection body, by field. Empty when it is valid. */
export function validateDetection(d: DetectionInput) {
  const p: Record<string, string> = {};
  if (!str(d.plantId)?.trim()) p.plantId = 'plantId is required, e.g. "L-A01-03".';
  if (!str(d.station)?.trim()) p.station = 'station is required, e.g. "S03".';
  if (!str(d.result)?.trim()) p.result = 'result is required: "Healthy" or "VisibleSymptoms".';
  return p;
}

/** Detector boxes: at most 50, label kept short, every number clamped into the photo. */
function cleanBoxes(list: DetectionInput["boxes"]) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const unit = (v: unknown) => Math.min(1, Math.max(0, num(v) ?? 0));
  const out = list.slice(0, 50).map((b) => {
    const x = unit(b?.x), y = unit(b?.y);
    return { label: clip((str(b?.label) ?? "").trim().toLowerCase(), 60), confidence: unit(b?.confidence),
             x, y, w: Math.min(unit(b?.w), 1 - x), h: Math.min(unit(b?.h), 1 - y) };
  }).filter((b) => b.label && b.w > 0 && b.h > 0);
  return out.length ? out : null;
}

export async function ingestDetection(farmId: string, d: DetectionInput, imagePath = "") {
  const cond = clip((str(d.condition) ?? "").trim().toLowerCase(), 60);
  let result: "Healthy" | "VisibleSymptoms" = (str(d.result) ?? "").toLowerCase() === "healthy" ? "Healthy" : "VisibleSymptoms";
  if (cond === "healthy") result = "Healthy";
  const conf = Math.min(1, Math.max(0, num(d.confidence) ?? 0));
  const named = DISEASES.find((x) => x.toLowerCase() === (str(d.disease) ?? "").toLowerCase());
  const taken = str(d.capturedAt) ? Date.parse(d.capturedAt!) : NaN;
  const now = Date.now();
  const side = (str(d.side) ?? "").toLowerCase();
  const row = {
    farm_id: farmId,
    plant_id: clip(d.plantId!.trim(), 60),
    station: clip(d.station!.trim(), 60),
    side: side === "left" || side === "right" ? side : "",
    result,
    disease: named ?? (result === "Healthy" ? "None" : diseaseFor(cond)),
    confidence: conf,
    healthy_confidence: result === "Healthy" ? conf : 1 - conf,
    symptom_confidence: result === "Healthy" ? 1 - conf : conf,
    condition: cond,
    condition_name: clip((str(d.conditionName) ?? "").trim(), 80),
    condition_group: clip((str(d.conditionGroup) ?? "").trim().toLowerCase(), 40),
    needs_review: bool(d.needsReview) ?? false,
    model_version: clip((str(d.modelVersion) ?? "").trim(), 60),
    top: Array.isArray(d.top) && d.top.length
      ? d.top.slice(0, 5).map((x) => ({ condition: clip(str(x?.condition) ?? "", 60), confidence: Math.min(1, Math.max(0, num(x?.confidence) ?? 0)) }))
      : null,
    boxes: cleanBoxes(d.boxes),
    image_path: imagePath,
    image_url: imagePath ? "" : clip((str(d.imageUrl) ?? "").trim(), 500),
    notes: clip(str(d.notes) ?? "", 1000),
    // Detections made offline keep the time they were taken (never in the future, at most 30 days back).
    captured_at: Number.isFinite(taken) && taken <= now + 60_000 && taken > now - 30 * 86_400_000 ? new Date(Math.min(taken, now)).toISOString() : new Date(now).toISOString(),
  };

  const c = await load(farmId);
  const mid = c.s.missionId ?? 0;
  const { data: saved, error } = await db().from("detections").insert({ ...row, mission_id: mid > 0 ? mid : null }).select("*").single();
  if (error || !saved) throw new Error("Could not save the detection");

  const label = conditionText(saved);
  if (saved.needs_review) c.alert("Uncertain result: please check", `${saved.plant_id} at ${saved.station}: the AI is not sure (${label}, ${(conf * 100).toFixed(0)}%). Look at the photo and mark it reviewed.`, "Warning");
  else if (result !== "Healthy") c.alert("Detection requires review", `${saved.plant_id} at ${saved.station}: ${label} (${(conf * 100).toFixed(0)}%).`, "Warning");
  if (mid > 0) {
    if (result === "Healthy") c.s.healthyCount++; else c.s.symptomCount++;
    c.s.scannedCount = c.s.healthyCount + c.s.symptomCount;
    c.log(result === "Healthy" ? "Detection received" : "Symptoms flagged", `${saved.plant_id} at ${saved.station}: ${label} (${(conf * 100).toFixed(0)}%)`, result === "Healthy" ? "Info" : "Warning");
  }
  await save(c);
  return saved;
}

// ───────────────────────── dashboard buttons ─────────────────────────

export type { Action } from "./rover-actions";

/** Carries out a dashboard button for the signed-in user's farm. Returns a short message for the page. */
export async function runAction(farmId: string, a: Action): Promise<string> {
  const c = await load(farmId);
  const s = c.s, f = c.farm, connected = c.connected;
  switch (a.action) {
    case "start": {
      if (!connected) return "The rover is offline.";
      if (s.emergencyStopActive) return "Reset the emergency stop first.";
      if ((s.missionId ?? 0) !== 0) return "A mission is already running.";
      const name = `Row health sweep · ${new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}`;
      const { data: m, error } = await db().from("missions").insert({ farm_id: farmId, name, status: "Running", notes: "Started from the dashboard" }).select("id,started_at").single();
      if (error || !m) return "Could not start the mission.";
      Object.assign(s, {
        missionId: m.id, missionName: name, missionStartedAt: m.started_at, missionPaused: false,
        stationsTotal: plannedStops(f), stationsCompleted: 0, missionProgress: 0, scannedCount: 0, healthyCount: 0, symptomCount: 0,
      });
      s.etaMinutes = eta(s, f);
      c.patch.last_stored_stops = -1;
      await enqueue(c, "start-mission", { missionId: m.id, name, route: route(f) });
      c.log("Mission sent to rover", `${s.stationsTotal} stops · checking ${sidesText(f)} · ${f.scan_interval_seconds}s per lettuce`);
      break;
    }
    case "pause": {
      const id = s.missionId ?? 0;
      if (id <= 0 || s.missionPaused) return "";
      s.missionPaused = true;
      c.patch.pause_cmd = await enqueue(c, "pause", { missionId: id });
      c.log("Pause sent", `Rover will hold at ${stopText(s)}`);
      await setMissionStatus(farmId, id, "Paused");
      break;
    }
    case "resume": {
      const id = s.missionId ?? 0;
      if (id <= 0 || !s.missionPaused || s.emergencyStopActive || !connected) return "";
      s.missionPaused = false;
      c.patch.pause_cmd = await enqueue(c, "resume", { missionId: id });
      c.log("Resume sent", `Continuing from ${stopText(s)}`);
      await setMissionStatus(farmId, id, "Running");
      break;
    }
    case "stop": {
      const id = s.missionId ?? 0;
      await enqueue(c, "stop", id > 0 ? { missionId: id } : null);
      if (id > 0) {
        c.log("Stop sent", `Mission ended at ${stopText(s)} · ${s.healthyCount + s.symptomCount} detections received`);
        await finishMission(c, id, "Stopped", "Stopped by operator");
        clearMission(s);
      } else c.log("Stop sent", "Rover told to halt");
      break;
    }
    case "estop": {
      s.emergencyStopActive = true;
      c.patch.estop_cmd = await enqueue(c, "estop", null);
      const id = s.missionId ?? 0;
      if (id > 0 && !s.missionPaused) { s.missionPaused = true; await setMissionStatus(farmId, id, "Paused"); }
      c.log("Emergency stop sent", connected ? "Rover told to cut the motors" : "Rover is offline: it will stop as soon as it reconnects. Use the physical E-stop if it is moving.", "Critical");
      c.alert("Emergency stop activated", "Operator pressed the emergency stop on the dashboard.", "Critical");
      break;
    }
    case "estop-reset": {
      if (!s.emergencyStopActive) return "";
      s.emergencyStopActive = false;
      c.patch.estop_cmd = await enqueue(c, "estop-reset", null);
      c.log("E-stop reset sent", s.missionPaused ? "Mission stays paused — press Resume to continue" : "Awaiting command");
      break;
    }
    case "manual": {
      const enabled = !!a.enabled;
      if (s.manualMode === enabled) return "";
      const id = s.missionId ?? 0;
      let paused = false;
      if (enabled && id > 0 && !s.missionPaused) {
        s.missionPaused = true; paused = true;
        c.patch.pause_cmd = await enqueue(c, "pause", { missionId: id });
        await setMissionStatus(farmId, id, "Paused");
      }
      s.manualMode = enabled;
      c.patch.manual_cmd = await enqueue(c, "manual-mode", { enabled });
      c.log(enabled ? "Manual control on" : "Manual control off", enabled ? (paused ? "Mission paused for manual driving" : "Use the D-pad or arrow keys") : "Rover back under autonomous control");
      break;
    }
    case "move": {
      const dir = a.direction;
      if (!["Forward", "Backward", "Left", "Right", "Stop"].includes(dir)) return "";
      if (dir !== "Stop" && (!s.manualMode || s.emergencyStopActive || !connected)) return "";
      // Short-lived: a drive command that arrives late is dropped instead of moving the rover unexpectedly.
      await enqueue(c, "move", { direction: dir.toLowerCase(), speedMps: Math.round(Math.min(0.25, Number(f.max_speed)) * 100) / 100 }, dir === "Stop" ? undefined : MOVE_COMMAND_LIFETIME_MS);
      await db().from("rover_state").update({ state: s }).eq("farm_id", farmId); // no log line for each nudge
      return "";
    }
    case "watch": {
      // The dashboard calls this while it is open: raises the "connection lost" alert once if the rover went silent mid-mission.
      if (!connected && c.row.last_seen_at && (s.missionId ?? 0) > 0 && !c.row.lost_alerted) {
        c.patch.lost_alerted = true;
        c.log("Rover offline", `No telemetry for ${OFFLINE_AFTER_MS / 1000} s`, "Critical");
        c.alert("Rover connection lost", `The rover stopped reporting during a mission (last at ${stopText(s)}). It keeps driving its saved plan on its own and uploads what it saw when Wi-Fi or mobile data comes back. If it stays silent, check its power.`, "Critical");
        break;
      }
      return "";
    }
  }
  await save(c);
  return "";
}

/** Sends the farm's current route and map plan to the rover after the owner saved settings or the map. */
export async function sendConfig(farmId: string, title: string, message: string) {
  const c = await load(farmId);
  if ((c.s.missionId ?? 0) <= 0) c.s.stationsTotal = plannedStops(c.farm);
  await enqueue(c, "config", route(c.farm));
  c.log(title, message);
  await save(c);
}

export { plannedStops, sidesText };
