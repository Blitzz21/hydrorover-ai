import { bad, farmForRequest, readJson, unauthorized } from "@/lib/api";
import { receiveBacklog, type Backlog } from "@/lib/rover";

/** GPS points and events the rover saved while it had no Wi-Fi and no mobile data, uploaded oldest first. */
export async function POST(req: Request) {
  const farmId = await farmForRequest(req);
  if (!farmId) return unauthorized();
  const b = await readJson<Backlog>(req);
  if (!b || typeof b !== "object") return bad("Send the backlog as a JSON object: { gps: [...], events: [...] }.");
  const r = await receiveBacklog(farmId, b);
  return Response.json({ serverTime: new Date().toISOString(), storedGps: r.gps, storedEvents: r.events });
}
