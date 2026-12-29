"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

export function AuthTabs() {
  const isRegister = usePathname().startsWith("/register");
  const ret = useSearchParams().get("returnUrl");
  const link = (p: string) => (ret ? `${p}?returnUrl=${encodeURIComponent(ret)}` : p);
  return (
    <nav className="auth-tabs" aria-label="Log in or create an account">
      <Link href={link("/login")} className={isRegister ? "" : "on"} aria-current={isRegister ? undefined : "page"}>Log in</Link>
      <Link href={link("/register")} className={isRegister ? "on" : ""} aria-current={isRegister ? "page" : undefined}>Create account</Link>
    </nav>
  );
}
