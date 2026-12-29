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
  if (tokenHash && type) {
    const { error } = await sb.auth.verifyOtp({ type, token_hash: tokenHash });
    return NextResponse.redirect(new URL(error ? "/login?error=confirm" : next, url.origin));
  }
  if (code) {
    // Supabase only sends a code after it has confirmed the email. Signing in with it fails when the link opens in
    // another browser or app than the one used to register; the email is still confirmed, so ask for a normal log-in.
    const { error } = await sb.auth.exchangeCodeForSession(code);
    return NextResponse.redirect(new URL(error ? "/login?confirmed=1" : next, url.origin));
  }
  return NextResponse.redirect(new URL("/login?error=confirm", url.origin));
}
