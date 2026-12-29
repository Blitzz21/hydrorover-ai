import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "./supabase/admin";
import { currentFarm } from "./supabase/server";

export const hashKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

/** A new rover key: shown to the owner once; only its hash is stored. */
export function newRoverKey() {
  const key = "hr_" + randomBytes(24).toString("base64url");
  return { key, hash: hashKey(key), hint: key.slice(0, 6) + "…" + key.slice(-4) };
}

/**
 * Which farm a machine request belongs to: the farm whose rover key is in the X-Api-Key header,
 * or (for testing from the browser) the signed-in user's farm. Null means "not allowed".
 */
export async function farmForRequest(req: Request): Promise<string | null> {
  const key = req.headers.get("x-api-key")?.trim();
  if (key) {
    const hash = hashKey(key);
    const { data } = await supabaseAdmin().from("farms").select("id,rover_key_hash").eq("rover_key_hash", hash).maybeSingle();
    if (!data?.rover_key_hash) return null;
    const a = Buffer.from(data.rover_key_hash, "hex"), b = Buffer.from(hash, "hex");
    return a.length === b.length && timingSafeEqual(a, b) ? (data.id as string) : null;
  }
  return (await currentFarm())?.farmId ?? null;
}

export const unauthorized = () =>
  Response.json({ error: "Send this farm's rover key in the X-Api-Key header (Settings → Rover key)." }, { status: 401 });

export const bad = (error: string | Record<string, string>, status = 400) =>
  Response.json(typeof error === "string" ? { error } : { errors: error }, { status });

export async function readJson<T>(req: Request): Promise<T | null> {
  try { return (await req.json()) as T; } catch { return null; }
}
