"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon } from "@/components/Icon";
import { Lettuce } from "@/components/Lettuce";
import { safeReturn } from "@/lib/safe-return";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function LoginPage() {
  const q = useSearchParams();
  const ret = q.get("returnUrl");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState(q.get("error") === "confirm" ? "That confirmation link has expired or was already used. Links work for 5 minutes. If you confirmed already, just log in; if not, register again with the same email for a new link." : "");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v: Record<string, string> = {};
    if (!email.trim()) v.email = "Enter your email.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) v.email = "Enter a valid email address.";
    if (!password) v.password = "Enter your password.";
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setError("");
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setBusy(false);
      setError(/confirm/i.test(error.message) ? "Confirm your email first: open the link we sent you." : "That email and password don't match an account.");
      return;
    }
    window.location.href = safeReturn(ret);
  }

  return (
    <>
      <title>Log in · HydroRover AI</title>
      <div className="auth-head">
        <span className="auth-icon"><Lettuce pot={false} width={40} height={34} /></span>
        <h1>Welcome back</h1>
        <p>Log in to check on your lettuce.</p>
      </div>
      {q.get("loggedOut") === "1" && <div className="auth-note ok">You&apos;ve been logged out.</div>}
      {q.get("confirmed") === "1" && <div className="auth-note ok">Email confirmed — log in to continue.</div>}
      {error && <div className="auth-note bad">{error}</div>}
      <form className="auth-form" onSubmit={submit} noValidate>
        <label className="auth-label" htmlFor="email">Email</label>
        <div className="auth-input"><Icon name="mail" size={16} /><input id="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" placeholder="you@example.com" /></div>
        {errors.email && <div className="validation-message">{errors.email}</div>}
        <label className="auth-label" htmlFor="password">Password</label>
        <div className="auth-input"><Icon name="lock" size={16} /><input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="Your password" /></div>
        {errors.password && <div className="validation-message">{errors.password}</div>}
        <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>{busy ? "Logging in…" : "Log in"} <Icon name="arrow-right" size={15} /></button>
      </form>
      <p className="auth-switch">New to HydroRover? <Link href={ret ? `/register?returnUrl=${encodeURIComponent(ret)}` : "/register"}>Create an account</Link></p>
    </>
  );
}
