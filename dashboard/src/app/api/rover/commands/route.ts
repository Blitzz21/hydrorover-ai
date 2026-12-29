import { farmForRequest, unauthorized } from "@/lib/api";
import { pendingCommands } from "@/lib/rover";

/** Commands waiting for the rover, for a rover that polls separately from telemetry. */
export async function GET(req: Request) {
  const farmId = await farmForRequest(req);
  if (!farmId) return unauthorized();
  const after = Number(new URL(req.url).searchParams.get("after")) || 0;
  return Response.json({ serverTime: new Date().toISOString(), commands: await pendingCommands(farmId, after) });
}
