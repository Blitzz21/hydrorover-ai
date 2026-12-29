import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/** Supabase client for route handlers and server code, acting as the signed-in user (row-level security applies). */
export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try { list.forEach(({ name, value, options }) => store.set(name, value, options)); }
        catch { /* called from a place that can't set cookies; the proxy refreshes the session */ }
      },
    },
  });
}

/** The signed-in user's id and farm id, or null when nobody is signed in. */
export async function currentFarm(): Promise<{ userId: string; farmId: string } | null> {
  const sb = await supabaseServer();
  const { data: claims } = await sb.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;
  const { data } = await sb.from("farms").select("id").eq("owner_id", userId).maybeSingle();
  return data ? { userId, farmId: data.id as string } : null;
}
