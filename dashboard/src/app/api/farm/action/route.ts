import { bad, readJson } from "@/lib/api";
import { runAction, type Action } from "@/lib/rover";
import { currentFarm } from "@/lib/supabase/server";

/** Dashboard buttons (start, pause, resume, stop, E-stop, manual drive). Signed-in users only, for their own farm. */
export async function POST(req: Request) {
  const me = await currentFarm();
  if (!me) return bad("Please log in again.", 401);
  const a = await readJson<Action>(req);
  if (!a?.action) return bad("Missing action.");
  const message = await runAction(me.farmId, a);
  return Response.json({ ok: !message, message });
}
