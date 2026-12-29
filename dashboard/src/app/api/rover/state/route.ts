import { farmForRequest, unauthorized } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { liveRover } from "@/lib/ui";
import type { RoverStateRow } from "@/lib/types";

/** The rover's latest state as the dashboard sees it. */
export async function GET(req: Request) {
  const farmId = await farmForRequest(req);
  if (!farmId) return unauthorized();
  const { data } = await supabaseAdmin().from("rover_state").select("farm_id,last_seen_at,state,updated_at").eq("farm_id", farmId).maybeSingle();
  return Response.json(liveRover(data as RoverStateRow | null));
}
