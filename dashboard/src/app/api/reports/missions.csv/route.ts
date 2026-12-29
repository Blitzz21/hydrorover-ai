import { csv } from "@/lib/csv";
import { supabaseServer } from "@/lib/supabase/server";
import type { Mission } from "@/lib/types";

export async function GET() {
  const sb = await supabaseServer();
  const { data: claims } = await sb.auth.getClaims();
  if (!claims?.claims?.sub) return new Response("Please log in.", { status: 401 });
  const { data } = await sb.from("missions").select("*").order("started_at", { ascending: false }).limit(10000);
  const body = csv([
    ["Id", "Name", "Started (UTC)", "Completed (UTC)", "Status", "Plants scanned", "Healthy", "Flagged", "Notes"],
    ...((data ?? []) as Mission[]).map((m) => [m.id, m.name, m.started_at, m.completed_at ?? "", m.status, m.plants_scanned, m.healthy_count, m.diseased_count, m.notes]),
  ]);
  return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="hydrorover-missions.csv"' } });
}
