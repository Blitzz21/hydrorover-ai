import Link from "next/link";
import type { CSSProperties } from "react";
import { HydroScene } from "@/components/HydroScene";
import { Icon } from "@/components/Icon";
import { Lettuce } from "@/components/Lettuce";
import { safeReturn } from "@/lib/safe-return";

const i = (n: number) => ({ "--i": n }) as CSSProperties;

/** First page people see before logging in: what the system is, then "Next" to the login page. */
export default async function Welcome({ searchParams }: PageProps<"/welcome">) {
  const ret = (await searchParams).returnUrl;
  const r = safeReturn(typeof ret === "string" ? ret : null);
  const next = r === "/" ? "/login" : `/login?returnUrl=${encodeURIComponent(r)}`;
  return (
    <main className="welcome-shell">
      <title>HydroRover</title>
      <div className="auth-art-glow" />
      <div className="welcome-center">
        <div className="welcome-brand">
          <span className="hnav-logo"><Lettuce pot={false} width={40} height={36} /></span>
          <b>HydroRover</b>
        </div>
        <h1 className="cover-title" aria-label="An autonomous GPS-based monitoring system for disease detection in hydroponic lettuce">
          <span className="ct-line" aria-hidden="true" style={i(0)}>An <em className="ct-auto">autonomous</em></span>
          <span className="ct-line" aria-hidden="true" style={i(1)}>
            <span className="ct-gps"><span className="ct-pin"><svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.6" /></svg></span>GPS-based</span>
            {" "}monitoring system
          </span>
          <span className="ct-line" aria-hidden="true" style={i(2)}>for <span className="ct-scan">disease detection</span></span>
          <span className="ct-line" aria-hidden="true" style={i(3)}>in hydroponic <span className="ct-leaf">lettuce<svg viewBox="0 0 24 24"><path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z" /><path d="M5 19c3-4 6-7 10-9" className="vein" /></svg></span></span>
        </h1>
        <Link className="welcome-next" id="welcome-next" href={next}>Next <Icon name="arrow-right" size={18} /></Link>
      </div>
      <HydroScene className="welcome-scene" />
    </main>
  );
}
