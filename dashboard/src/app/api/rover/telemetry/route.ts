import { bad, farmForRequest, readJson, unauthorized } from "@/lib/api";
import { receiveTelemetry, type Telemetry } from "@/lib/rover";

/** The rover reports its status about once a second; the reply carries the commands waiting for it. */
export async function POST(req: Request) {
  const farmId = await farmForRequest(req);
  if (!farmId) return unauthorized();
  const t = await readJson<Telemetry>(req);
  if (!t || typeof t !== "object") return bad("Send the telemetry as a JSON object.");
  const commands = await receiveTelemetry(farmId, t);
  return Response.json({ serverTime: new Date().toISOString(), commands });
}
