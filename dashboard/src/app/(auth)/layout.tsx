import Link from "next/link";
import { Suspense } from "react";
import { HydroScene } from "@/components/HydroScene";
import { Lettuce } from "@/components/Lettuce";
import { AuthTabs } from "./tabs";

/** One card: the rover scene on a green top and the log in / create account form below. */
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="auth-one">
      <div className="auth-one-glow g1" />
      <div className="auth-one-glow g2" />
      <div className="auth-card">
        <div className="auth-card-top">
          <Link href="/welcome" className="auth-brand">
            <span className="hnav-logo"><Lettuce pot={false} width={30} height={26} /></span>
            <span><b>HydroRover</b></span>
          </Link>
          <HydroScene className="auth-scene" />
        </div>
        <div className="auth-card-body">
          <Suspense fallback={null}><AuthTabs /></Suspense>
          <Suspense fallback={null}>{children}</Suspense>
        </div>
      </div>
    </div>
  );
}
