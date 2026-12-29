import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { safeReturn } from "@/lib/safe-return";
import { supabaseServer } from "@/lib/supabase/server";

/** The link in the confirmation email lands here: it confirms the email, signs the user in and opens the dashboard. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const code = url.searchParams.get("code");
  const next = safeReturn(url.searchParams.get("next"));
  const sb = await supabaseServer();
  const { error } = tokenHash && type
    ? await sb.auth.verifyOtp({ type, token_hash: tokenHash })
    : code ? await sb.auth.exchangeCodeForSession(code) : { error: new Error("missing token") };
  return NextResponse.redirect(new URL(error ? "/login?error=confirm" : next, url.origin));
}
