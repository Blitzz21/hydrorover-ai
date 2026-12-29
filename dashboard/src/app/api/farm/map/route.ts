import { bad, readJson } from "@/lib/api";
import { sendConfig } from "@/lib/rover";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { currentFarm } from "@/lib/supabase/server";
import { MAX_LOOP_POINTS, MAX_STOPS, type GeoPoint, type PlanStop } from "@/lib/types";

interface MapBody {
  pin?: { latitude: number; longitude: number } | null;
  address?: { country?: string; region?: string; province?: string; city?: string; barangay?: string } | null;
  name?: string;
  loop?: GeoPoint[];
  stops?: PlanStop[];
  planDone?: boolean;
}

const okLat = (v: unknown) => typeof v === "number" && v >= -90 && v <= 90;
const okLng = (v: unknown) => typeof v === "number" && v >= -180 && v <= 180;
const clip = (v: unknown, n = 120) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** Saves the farm pin, its address, the rover's loop and the lettuce stops; the plan goes to the rover after "Done". */
export async function POST(req: Request) {
  const me = await currentFarm();
  if (!me) return bad("Please log in again.", 401);
  const b = await readJson<MapBody>(req);
  if (!b || typeof b !== "object") return bad("Send the farm map as a JSON object.");

  // The pin may only be set by someone who agreed to share their location (the page also limits it to that location).
  const { data: profile } = await supabaseAdmin().from("profiles").select("location_consent").eq("id", me.userId).single();
  const update: Record<string, unknown> = { map_updated_at: new Date().toISOString() };
  if (b.pin !== undefined) {
    if (b.pin === null) Object.assign(update, { latitude: null, longitude: null, country: "", region: "", province: "", city: "", barangay: "" });
    else {
      if (profile?.location_consent !== "Accepted") return bad("Agree to share your location before pinning the farm.", 403);
      if (!okLat(b.pin.latitude) || !okLng(b.pin.longitude)) return bad("The farm pin is not a valid location.");
      Object.assign(update, { latitude: b.pin.latitude, longitude: b.pin.longitude });
      if (b.address) Object.assign(update, { country: clip(b.address.country), region: clip(b.address.region), province: clip(b.address.province), city: clip(b.address.city), barangay: clip(b.address.barangay) });
    }
  }
  if (b.name !== undefined) update.name = clip(b.name);
  if (b.loop !== undefined) {
    if (!Array.isArray(b.loop) || b.loop.length > MAX_LOOP_POINTS || !b.loop.every((p) => okLat(p?.lat) && okLng(p?.lng)))
      return bad(`The loop must have at most ${MAX_LOOP_POINTS} valid points.`);
    update.loop = b.loop.map((p) => ({ lat: p.lat, lng: p.lng }));
  }
  if (b.stops !== undefined) {
    if (!Array.isArray(b.stops) || b.stops.length > MAX_STOPS || !b.stops.every((s) => okLat(s?.lat) && okLng(s?.lng)))
      return bad(`At most ${MAX_STOPS} valid stops.`);
    update.stops = b.stops.map((s, i) => ({ n: i + 1, lat: s.lat, lng: s.lng, side: s.side === "Left" || s.side === "Right" ? s.side : "Both", alongM: Number(s.alongM) || 0 }));
  }
  if (b.planDone !== undefined) update.plan_done = !!b.planDone;

  const { data: farm, error } = await supabaseAdmin().from("farms").update(update).eq("id", me.farmId).select("*").single();
  if (error || !farm) return bad("Could not save the farm map.", 500);
  const stops = (farm.stops as PlanStop[]).length, loop = (farm.loop as GeoPoint[]).length;
  await sendConfig(me.farmId, farm.plan_done ? "Farm map sent to rover" : "Farm map saved (draft)",
    farm.plan_done ? `${stops} lettuce stops on a ${loop}-point loop` : `${loop}-point loop · ${stops} stops so far · press Done to send the stops`);
  return Response.json({ ok: true, farm });
}
