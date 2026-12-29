import { bad, newRoverKey } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { currentFarm } from "@/lib/supabase/server";

/** Makes a new rover key for the signed-in user's farm. The old key stops working. The key is returned only now. */
export async function POST() {
  const me = await currentFarm();
  if (!me) return bad("Please log in again.", 401);
  const k = newRoverKey();
  const { error } = await supabaseAdmin().from("farms")
    .update({ rover_key_hash: k.hash, rover_key_hint: k.hint, rover_key_created_at: new Date().toISOString() }).eq("id", me.farmId);
  if (error) return bad("Could not create the key.", 500);
  return Response.json({ key: k.key, hint: k.hint });
}

/** Turns the rover key off: the rover can no longer send data until a new key is made. */
export async function DELETE() {
  const me = await currentFarm();
  if (!me) return bad("Please log in again.", 401);
  await supabaseAdmin().from("farms").update({ rover_key_hash: null, rover_key_hint: "", rover_key_created_at: null }).eq("id", me.farmId);
  return Response.json({ ok: true });
}
