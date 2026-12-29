import { bad, farmForRequest, unauthorized } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

const FOLDERS = ["raw", "healthy", "defective"];
const TYPES: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };

/** Extra photos for the farm's dataset folders (multipart, field "files"). Optional ?disease= for defective/. */
export async function POST(req: Request, ctx: RouteContext<"/api/datasets/[folder]">) {
  const farmId = await farmForRequest(req);
  if (!farmId) return unauthorized();
  const { folder } = await ctx.params;
  if (!FOLDERS.includes(folder)) return bad(`folder must be one of: ${FOLDERS.join(", ")}`);
  const disease = (new URL(req.url).searchParams.get("disease") ?? "").trim().replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 40);
  let form: FormData;
  try { form = await req.formData(); } catch { return bad('Send the images as multipart/form-data (field name: "files").'); }
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return bad('No files were attached. Use the field name "files".');
  const saved: string[] = [], errors: string[] = [];
  for (const f of files.slice(0, 100)) {
    if (!TYPES[f.type]) { errors.push(`${f.name}: only JPEG, PNG or WebP`); continue; }
    if (f.size > 15 * 1024 * 1024) { errors.push(`${f.name}: larger than 15 MB`); continue; }
    const name = f.name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60) || "photo";
    const path = `${farmId}/${folder}/${folder === "defective" && disease ? disease + "/" : ""}${name}_${crypto.randomUUID().slice(0, 6)}${TYPES[f.type]}`;
    const { error } = await supabaseAdmin().storage.from("rover-photos").upload(path, await f.arrayBuffer(), { contentType: f.type });
    if (error) errors.push(`${f.name}: ${error.message}`); else saved.push(path.slice(farmId.length + 1));
  }
  return saved.length ? Response.json({ saved, errors }) : bad({ files: errors.join("; ") });
}
