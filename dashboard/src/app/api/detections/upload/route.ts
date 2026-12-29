import { bad, farmForRequest, unauthorized } from "@/lib/api";
import { ingestDetection, validateDetection, type DetectionInput } from "@/lib/rover";
import { supabaseAdmin } from "@/lib/supabase/admin";

const TYPES: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };

/**
 * The rover sends the photo and the AI result together (multipart: "image" file + "data" JSON).
 * The photo goes to the farm's private photo folder raw/, so the owner can sort it into healthy/defective later.
 */
export async function POST(req: Request) {
  const farmId = await farmForRequest(req);
  if (!farmId) return unauthorized();
  let form: FormData;
  try { form = await req.formData(); } catch { return bad('Send multipart/form-data with an "image" file and a "data" field holding the detection JSON.'); }
  const image = form.get("image");
  if (!(image instanceof File) || image.size === 0) return bad('Attach the photo as the "image" field.');
  if (image.size > 15 * 1024 * 1024) return bad("The photo is larger than 15 MB.");
  const ext = TYPES[image.type] ?? (/\.(png|webp)$/i.exec(image.name)?.[0]?.toLowerCase() ?? ".jpg");
  let d: DetectionInput;
  try { d = JSON.parse(String(form.get("data") ?? "")); } catch (e) { return bad(`The "data" field is not valid JSON: ${(e as Error).message}`); }
  const problems = validateDetection(d ?? {});
  if (Object.keys(problems).length) return bad(problems);

  const taken = d.capturedAt && Number.isFinite(Date.parse(d.capturedAt)) ? new Date(d.capturedAt) : new Date();
  const stamp = taken.toISOString().replace(/[-:]/g, "").replace("T", "_").slice(0, 15);
  const plant = d.plantId!.trim().replace(/[^A-Za-z0-9-]/g, "_").slice(0, 40);
  const path = `${farmId}/raw/rover_${stamp}_${plant}_${crypto.randomUUID().slice(0, 6)}${ext}`;
  const { error } = await supabaseAdmin().storage.from("rover-photos")
    .upload(path, await image.arrayBuffer(), { contentType: TYPES[image.type] ? image.type : "image/jpeg", upsert: false });
  if (error) return bad(`Could not store the photo: ${error.message}`, 500);
  return Response.json(await ingestDetection(farmId, d, path));
}
