import { csv } from "@/lib/csv";
import { supabaseServer } from "@/lib/supabase/server";
import { condition } from "@/lib/ui";
import type { Detection } from "@/lib/types";

export async function GET() {
  const sb = await supabaseServer();
  const { data: claims } = await sb.auth.getClaims();
  if (!claims?.claims?.sub) return new Response("Please log in.", { status: 401 });
  const rows: Detection[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await sb.from("detections").select("*").order("captured_at", { ascending: false }).range(from, from + 999);
    rows.push(...((data ?? []) as Detection[]));
    if (!data || data.length < 1000 || rows.length >= 50000) break;
  }
  const body = csv([
    ["Id", "Captured (UTC)", "Plant", "Stop", "Side", "Result", "Condition", "Group", "Confidence", "Needs review", "Reviewed", "Model", "Notes"],
    ...rows.map((d) => [d.id, d.captured_at, d.plant_id, d.station, d.side, d.result, condition(d), d.condition_group, d.confidence.toFixed(3), d.needs_review, d.reviewed, d.model_version, d.notes]),
  ]);
  return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="hydrorover-detections.csv"' } });
}
