"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon } from "@/components/Icon";
import { safeReturn } from "@/lib/safe-return";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function RegisterPage() {
  const ret = useSearchParams().get("returnUrl");
  const [f, setF] = useState({ name: "", email: "", password: "", confirm: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v: Record<string, string> = {};
    if (!f.name.trim()) v.name = "Enter your name."; else if (f.name.trim().length > 60) v.name = "Keep your name under 60 characters.";
    if (!f.email.trim()) v.email = "Enter your email."; else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) v.email = "Enter a valid email address.";
    if (!f.password) v.password = "Choose a password."; else if (f.password.length < 8) v.password = "Use at least 8 characters.";
    if (!f.confirm) v.confirm = "Confirm your password."; else if (f.confirm !== f.password) v.confirm = "The passwords don't match.";
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setError("");
    const { data, error } = await supabaseBrowser().auth.signUp({
      email: f.email.trim(), password: f.password,
      options: { data: { display_name: f.name.trim() }, emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(safeReturn(ret))}` },
    });
    setBusy(false);
    if (error) { setError(/registered|exists/i.test(error.message) ? "An account with that email already exists." : error.message); return; }
    // With email confirmation on, Supabase returns no session until the link is opened.
    if (!data.session) { setSent(f.email.trim()); return; }
    window.location.href = safeReturn(ret);
  }

  if (sent) {
    return (
      <>
        <div className="auth-head">
          <span className="auth-icon"><Icon name="mail" size={26} /></span>
          <h1>Check your email</h1>
          <p>We sent a confirmation link to <b>{sent}</b>. Open it within 5 minutes to finish creating your account.</p>
        </div>
        <p className="auth-switch">Already confirmed? <Link href="/login">Log in</Link></p>
      </>
    );
  }

  return (
    <>
      <title>Create account · HydroRover AI</title>
      <div className="auth-head">
        <span className="auth-icon"><Icon name="sprout" size={26} /></span>
        <h1>Create your account</h1>
        <p>Set up access to your farm&apos;s dashboard.</p>
      </div>
      {error && <div className="auth-note bad">{error}</div>}
      <form className="auth-form" onSubmit={submit} noValidate>
        <label className="auth-label" htmlFor="name">Your name</label>
        <div className="auth-input"><Icon name="user" size={16} /><input id="name" value={f.name} onChange={set("name")} autoComplete="name" placeholder="Your name" /></div>
        {errors.name && <div className="validation-message">{errors.name}</div>}
        <label className="auth-label" htmlFor="email">Email</label>
        <div className="auth-input"><Icon name="mail" size={16} /><input id="email" value={f.email} onChange={set("email")} autoComplete="email" placeholder="you@example.com" /></div>
        {errors.email && <div className="validation-message">{errors.email}</div>}
        <label className="auth-label" htmlFor="password">Password</label>
        <div className="auth-input"><Icon name="lock" size={16} /><input id="password" type="password" value={f.password} onChange={set("password")} autoComplete="new-password" placeholder="At least 8 characters" /></div>
        {errors.password && <div className="validation-message">{errors.password}</div>}
        <label className="auth-label" htmlFor="confirm">Confirm password</label>
        <div className="auth-input"><Icon name="lock" size={16} /><input id="confirm" type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" placeholder="Type it again" /></div>
        {errors.confirm && <div className="validation-message">{errors.confirm}</div>}
        <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>{busy ? "Creating…" : "Create account"} <Icon name="arrow-right" size={15} /></button>
      </form>
      <p className="auth-switch">Already have an account? <Link href={ret ? `/login?returnUrl=${encodeURIComponent(ret)}` : "/login"}>Log in</Link></p>
    </>
  );
}
