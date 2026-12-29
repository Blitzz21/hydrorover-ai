// Display helpers shared by the pages (port of the first dashboard's Ui.cs).
import type { Detection, DiseaseCategory, Farm, LiveRover, RoverState, RoverStateRow } from "./types";
import { EMPTY_STATE } from "./types";

export const OFFLINE_AFTER_SECONDS = Math.min(120, Math.max(2, Number(process.env.NEXT_PUBLIC_ROVER_OFFLINE_AFTER_SECONDS) || 10));

/** Combines the stored rover row with the current time: the rover is online only if it reported recently. */
export function liveRover(row: RoverStateRow | null, now = Date.now()): LiveRover {
  const s: RoverState = { ...EMPTY_STATE, ...(row?.state ?? {}) };
  const seen = row?.last_seen_at ? Date.parse(row.last_seen_at) : NaN;
  const connected = Number.isFinite(seen) && now - seen <= OFFLINE_AFTER_SECONDS * 1000;
  const started = s.missionStartedAt ? Date.parse(s.missionStartedAt) : NaN;
  return {
    ...s,
    status: connected ? s.status : "Offline",
    speedMps: connected ? s.speedMps : 0,
    connected,
    lastSeenUtc: row?.last_seen_at ?? null,
    hasActiveMission: (s.missionId ?? 0) > 0,
    missionElapsedSeconds: Number.isFinite(started) ? Math.max(0, Math.round((now - started) / 1000)) : 0,
  };
}

export function disease(d: DiseaseCategory): string {
  switch (d) {
    case "None": return "No visible symptoms";
    case "Tipburn": return "Tipburn";
    case "DownyMildew": return "Downy mildew";
    case "BacterialLeafSpot": return "Bacterial leaf spot";
    case "NutrientDeficiency": return "Nutrient deficiency";
    default: return "Unknown";
  }
}

/** What to show for a detection: the AI model's condition name when it sent one, otherwise the category. */
export const condition = (d: Pick<Detection, "condition_name" | "disease">) => d.condition_name?.trim() ? d.condition_name : disease(d.disease);

/** Closest dashboard category for an AI model class (used for the charts). */
export function diseaseFor(c: string): DiseaseCategory {
  if (!c) return "Unknown";
  if (c === "healthy") return "None";
  if (c === "tipburn") return "Tipburn";
  if (c === "downy_mildew") return "DownyMildew";
  if (c === "bacterial_leaf_spot") return "BacterialLeafSpot";
  if (c.endsWith("_deficiency") || c === "nutrient_deficiency_unspecified") return "NutrientDeficiency";
  return "Unknown";
}

/** Readable name for a model class without its display name: "downy_mildew" → "Downy mildew". */
export const prettyClass = (c: string) => (c ? c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, " ") : "");

export const resultText = (r: Detection["result"]) => (r === "Healthy" ? "Healthy" : "Symptoms");

export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`;

export function localTime(iso: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) {
  return new Date(iso).toLocaleString(undefined, opts);
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const s = (now - Date.parse(iso)) / 1000;
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function duration(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}

export const statusText = (s: LiveRover) =>
  !s.connected ? (s.emergencyStopActive ? "Offline · E-stop sent" : "Offline")
    : s.emergencyStopActive ? "E-stop"
      : s.missionPaused && s.status === "Idle" ? "Paused"
        : s.status;

export const statusCss = (s: LiveRover) =>
  !s.connected ? "offline" : s.emergencyStopActive ? "estop" : s.missionPaused && s.status === "Idle" ? "paused" : s.status.toLowerCase();

/** How the rover is reaching the dashboard, for the status chip. */
export const linkText = (s: LiveRover) =>
  !s.connected ? "No signal · rover works offline"
    : (s.link === "wifi" ? "Wi-Fi" : s.link === "cellular" ? "Mobile data" : "Connected")
      + (s.signalPercent != null ? ` · ${s.signalPercent}% signal` : "")
      + (s.backlog > 0 ? ` · uploading ${s.backlog} offline readings` : "");

export const linkIcon = (s: LiveRover) => (!s.connected ? "wifi-off" : s.link === "cellular" ? "signal" : "wifi");

export const battery = (s: LiveRover) => (s.connected && s.hasBattery ? `${s.batteryPercent.toFixed(0)}%` : "—");
export const speed = (s: LiveRover) => (s.connected ? `${s.speedMps.toFixed(2)} m/s` : "—");
export const heading = (s: LiveRover) => (s.connected ? `${s.headingDeg.toFixed(0)}°` : "—");
export const stopName = (s: LiveRover) => s.currentStation || "—";
export const obstacle = (s: LiveRover) => (s.connected && s.hasObstacleReading ? `${s.obstacleDistanceCm.toFixed(0)} cm` : "—");
export const lastSeen = (s: LiveRover) => (s.lastSeenUtc ? `last report ${ago(s.lastSeenUtc)}` : "never connected");

/** Line-follower offset from -2 (far left) to 2 (far right); 0 is centred. */
/** The rover's IR line array: 3 channels, left = bit 2, centre = bit 1, right = bit 0. */
export const LINE_CHANNELS = 3;
/** Where the line is: -1 (under the left sensor) .. +1 (under the right sensor). */
export function lineOffset(mask: number) {
  let sum = 0, on = 0;
  for (let i = 0; i < LINE_CHANNELS; i++) if (mask & (1 << (LINE_CHANNELS - 1 - i))) { sum += i - 1; on++; }
  return on === 0 ? 0 : sum / on;
}
export function lineLabel(mask: number) {
  if (mask === 0) return "Line lost";
  const o = lineOffset(mask);
  return Math.abs(o) < 0.5 ? "Centred on line" : o < 0 ? "Drifting left · correcting" : "Drifting right · correcting";
}
export const lineConfidence = (mask: number) => (mask === 0 ? 0 : Math.round(100 - Math.abs(lineOffset(mask)) * 45));

/** "Barangay, City" for cards. */
export const farmPlace = (f: Pick<Farm, "barangay" | "city">) => [f.barangay, f.city].filter((x) => x?.trim()).join(", ");

export const initials = (name: string) =>
  name.split(" ").filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
