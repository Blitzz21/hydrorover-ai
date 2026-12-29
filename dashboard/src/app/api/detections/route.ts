import { bad, farmForRequest, readJson, unauthorized } from "@/lib/api";
import { ingestDetection, validateDetection, type DetectionInput } from "@/lib/rover";

/** An AI result as JSON (with imageUrl when the photo is hosted elsewhere). */
export async function POST(req: Request) {
  const farmId = await farmForRequest(req);
  if (!farmId) return unauthorized();
  const d = await readJson<DetectionInput>(req);
  if (!d || typeof d !== "object") return bad("Send the detection as a JSON object.");
  const problems = validateDetection(d);
  if (Object.keys(problems).length) return bad(problems);
  return Response.json(await ingestDetection(farmId, d));
}
