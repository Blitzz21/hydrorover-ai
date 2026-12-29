import { bad, readJson } from "@/lib/api";
import { sendConfig, sidesText, plannedStops } from "@/lib/rover";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { currentFarm } from "@/lib/supabase/server";
import type { Farm } from "@/lib/types";

type Rule = { min?: number; max?: number; values?: string[]; maxLen?: number; kind: "int" | "num" | "bool" | "str" };
const RULES: Record<string, Rule> = {
  name: { kind: "str", maxLen: 120 },
  station_count: { kind: "int", min: 1, max: 1000 },
  stops_per_row: { kind: "int", min: 1, max: 50 },
  station_spacing_cm: { kind: "int", min: 5, max: 100 },
  scan_sides: { kind: "str", values: ["Left", "Right", "Both"] },
  scan_interval_seconds: { kind: "int", min: 1, max: 120 },
  obstacle_check: { kind: "bool" },
  obstacle_stop_cm: { kind: "int", min: 5, max: 200 },
  obstacle_wait_seconds: { kind: "int", min: 1, max: 120 },
  max_speed: { kind: "num", min: 0.1, max: 2 },
  default_mode: { kind: "str", values: ["Autonomous", "Manual"] },
  camera_stream_url: { kind: "str", maxLen: 500 },
  operator_name: { kind: "str", maxLen: 80 },
  alert_notifications: { kind: "bool" },
  critical_only: { kind: "bool" },
};
const ROVER_FIELDS = ["station_count", "stops_per_row", "station_spacing_cm", "scan_sides", "scan_interval_seconds", "obstacle_check", "obstacle_stop_cm", "obstacle_wait_seconds", "max_speed"];

/** Saves route, scanning and dashboard settings for the signed-in user's farm; route changes are sent to the rover. */
export async function POST(req: Request) {
  const me = await currentFarm();
  if (!me) return bad("Please log in again.", 401);
  const body = await readJson<Record<string, unknown>>(req);
  if (!body || typeof body !== "object") return bad("Send the settings as a JSON object.");
  const update: Record<string, unknown> = {}, errors: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) {
    const r = RULES[k];
    if (!r) continue;
    if (r.kind === "bool") { if (typeof v !== "boolean") errors[k] = "must be true or false"; else update[k] = v; continue; }
    if (r.kind === "str") {
      if (typeof v !== "string") { errors[k] = "must be text"; continue; }
      const t = v.trim();
      if (r.values && !r.values.includes(t)) errors[k] = `must be one of ${r.values.join(", ")}`;
      else if (r.maxLen && t.length > r.maxLen) errors[k] = `must be at most ${r.maxLen} characters`;
      else if (k === "camera_stream_url" && t && !/^https?:\/\//i.test(t)) errors[k] = "must start with http:// or https://";
      else update[k] = t;
      continue;
    }
    const n = Number(v);
    if (!Number.isFinite(n) || (r.kind === "int" && !Number.isInteger(n))) errors[k] = r.kind === "int" ? "must be a whole number" : "must be a number";
    else if ((r.min != null && n < r.min) || (r.max != null && n > r.max)) errors[k] = `must be between ${r.min} and ${r.max}`;
    else update[k] = n;
  }
  if (Object.keys(errors).length) return bad(errors);
  if (!Object.keys(update).length) return bad("Nothing to save.");
  const { data: farm, error } = await supabaseAdmin().from("farms").update(update).eq("id", me.farmId).select("*").single();
  if (error || !farm) return bad("Could not save the settings.", 500);
  if (Object.keys(update).some((k) => ROVER_FIELDS.includes(k))) {
    const f = farm as Farm;
    await sendConfig(me.farmId, "Settings sent to rover", `${plannedStops(f)} stops · checking ${sidesText(f)} · ${f.scan_interval_seconds}s per lettuce · `
      + (f.obstacle_check ? `blocker check on (${f.obstacle_stop_cm} cm, wait ${f.obstacle_wait_seconds}s)` : "blocker check OFF"));
  }
  return Response.json({ ok: true });
}
