import { bad, readJson } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { currentFarm } from "@/lib/supabase/server";

/** Keeps detections pointing at their photo after the Datasets page moves it ({from, to}) or deletes it ({from, to: null}). */
export async function POST(req: Request) {
  const me = await currentFarm();
  if (!me) return bad("Please log in again.", 401);
  const body = await readJson<{ from?: unknown; to?: unknown }>(req);
  const own = (p: unknown): p is string => typeof p === "string" && p.startsWith(`${me.farmId}/`) && !p.includes("..");
  if (!body || !own(body.from) || (body.to !== null && !own(body.to))) return bad("Bad photo path.");
  const { error } = await supabaseAdmin().from("detections")
    .update({ image_path: body.to }).eq("farm_id", me.farmId).eq("image_path", body.from);
  if (error) return bad("Could not update detections.", 500);
  return Response.json({ ok: true });
}
