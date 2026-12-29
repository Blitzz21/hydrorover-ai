"use client";
// The dashboard frame: side navigation, top bar (status, battery, notifications, account, theme) and the garden footer.
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Alert } from "@/lib/types";
import * as Ui from "@/lib/ui";
import { Icon } from "./Icon";
import { Lettuce } from "./Lettuce";
import { useLive } from "./live";

const v = (name: string, value: string | number) => ({ [name]: value }) as CSSProperties;

type NavLink = { title: string; href: string; icon: string; hint?: string; badge?: "pending" | "alerts" };
type Group = { title: string; icon: string; href?: string; children: NavLink[] };

const GROUPS: Group[] = [
  { title: "Overview", icon: "dashboard", href: "/", children: [] },
  { title: "Rover", icon: "rover", children: [
    { title: "Mission control", href: "/control", icon: "gamepad", hint: "Start, pause, drive" },
    { title: "Location & setup", href: "/monitoring", icon: "pin", hint: "Farm pin, stops, camera, blockers" },
  ] },
  { title: "Insights", icon: "scan", children: [
    { title: "AI detections", href: "/detections", icon: "scan", hint: "Gallery & classifications" },
    { title: "Needs review", href: "/detections?review=pending", icon: "alert", hint: "Flagged plants", badge: "pending" },
    { title: "History & reports", href: "/history", icon: "history", hint: "Missions, CSV, print" },
    { title: "Datasets", href: "/datasets", icon: "camera", hint: "Rover lettuce photos" },
  ] },
  { title: "System", icon: "sliders", children: [
    { title: "Alerts", href: "/alerts", icon: "bell", hint: "Notifications inbox", badge: "alerts" },
    { title: "Settings", href: "/settings", icon: "sliders", hint: "Rover & scan config" },
  ] },
];

function useActive() {
  const path = usePathname();
  const query = useSearchParams().toString();
  return (href: string) => {
    const [hp, hq = ""] = href.split("?");
    if (path.replace(/\/$/, "") !== hp.replace(/\/$/, "")) return false;
    // "/detections" is active unless the more specific "Needs review" link matches.
    return hq ? query.includes(hq) : !query.includes("review=pending");
  };
}

function NavMenu({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { rover: s, pendingReview, unread, act } = useLive();
  const isActive = useActive();
  const path = usePathname();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const groupActive = (g: Group) => g.children.some((c) => isActive(c.href));
  // Open the group that holds the current page (adjusted during render when the page changes).
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  if (openedFor !== path) {
    setOpenedFor(path);
    setOpen((o) => { const n = new Set(o); GROUPS.filter((g) => g.children.some((c) => c.href.split("?")[0] === path)).forEach((g) => n.add(g.title)); return n; });
  }
  const badgeFor = (l: NavLink) => (l.badge === "pending" ? pendingReview : l.badge === "alerts" ? unread : 0);
  const toggle = (t: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(t)) n.add(t); return n; });
  const battery = s.connected && s.hasBattery ? s.batteryPercent.toFixed(0) : "0";

  return (
    <aside className={`hnav ${collapsed ? "is-rail" : ""}`} aria-label="Main navigation">
      <div className="hnav-aurora" aria-hidden="true"><Lettuce className="hnav-watermark" pot={false} /></div>
      <div className="hnav-head">
        <Link href="/" className="hnav-brand" title="HydroRover home">
          <span className="hnav-logo"><Lettuce pot={false} width={34} height={30} /></span>
          <span className="hnav-brand-text"><b>HydroRover</b></span>
        </Link>
        <button className="hnav-toggle" onClick={onToggle} title={collapsed ? "Expand navigation" : "Collapse navigation"} aria-label="Toggle navigation width">
          <Icon name="chevrons-left" size={16} />
        </button>
      </div>
      <div className="hnav-caption"><span>Navigate</span></div>
      <nav className="hnav-list">
        {GROUPS.map((g, gi) => {
          if (g.href) {
            return (
              <Link key={g.title} href={g.href} className={`hnav-item ${isActive(g.href) ? "active" : ""}`} style={v("--i", gi)}>
                <span className="hnav-ico"><Icon name={g.icon} /></span>
                <span className="hnav-label">{g.title}</span>
                <span className="hnav-tip">{g.title}</span>
              </Link>
            );
          }
          const isOpen = open.has(g.title);
          const badge = g.children.reduce((t, c) => t + badgeFor(c), 0);
          return (
            <div key={g.title} className={`hnav-group ${isOpen ? "open" : ""} ${groupActive(g) ? "has-active" : ""}`} style={v("--i", gi)}>
              <button type="button" className="hnav-item hnav-group-btn" onClick={() => toggle(g.title)} aria-expanded={isOpen}>
                <span className="hnav-ico"><Icon name={g.icon} />{badge > 0 && <i className="hnav-ping" />}</span>
                <span className="hnav-label">{g.title}</span>
                {badge > 0 && <span className="hnav-count">{badge > 99 ? "99+" : badge}</span>}
                <span className="hnav-chev"><Icon name="chevron-down" size={15} /></span>
              </button>
              <div className="hnav-drop">
                <div className="hnav-drop-inner">
                  <div className="hnav-fly-title"><Icon name={g.icon} size={14} /> {g.title}</div>
                  {g.children.map((c, ci) => {
                    const b = badgeFor(c);
                    return (
                      <Link key={c.href} href={c.href} className={`hnav-sub ${isActive(c.href) ? "active" : ""}`} style={v("--d", ci)}>
                        <span className="hnav-sub-ico"><Icon name={c.icon} size={15} /></span>
                        <span className="hnav-sub-text"><b>{c.title}</b><small>{c.hint}</small></span>
                        {b > 0 && <span className="hnav-count soft">{b > 99 ? "99+" : b}</span>}
                      </Link>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </nav>
      <div className={`hnav-rover ${Ui.statusCss(s)}`}>
        <Link href="/control" className="hnav-rover-main" title="Open rover control">
          <span className="hnav-ring" style={v("--p", battery)}><b>{s.connected && s.hasBattery ? s.batteryPercent.toFixed(0) : "—"}</b></span>
          <span className="hnav-rover-text">
            <b>Rover <em><i />{Ui.statusText(s)}</em></b>
            <small>{s.hasActiveMission ? `${s.missionProgress}% · ${s.currentStation}` : s.connected ? `Stop ${Ui.stopName(s)}` : Ui.lastSeen(s)}</small>
            <span className="hnav-wave"><span style={{ width: `${s.hasActiveMission ? s.missionProgress : 0}%` }} /></span>
          </span>
        </Link>
        {s.emergencyStopActive
          ? <button className="hnav-estop reset" onClick={() => act({ action: "estop-reset" })} title="Reset emergency stop"><Icon name="refresh" size={14} /><span>Reset E-stop</span></button>
          : <button className="hnav-estop" onClick={() => act({ action: "estop" })} title="Emergency stop"><Icon name="octagon" size={14} /><span>E-stop</span></button>}
      </div>
    </aside>
  );
}

function section(path: string, query: string): [string, string] {
  switch (path) {
    case "/control": return ["Rover", "Mission control"];
    case "/monitoring": return ["Rover", "Location & setup"];
    case "/detections": return ["Insights", query.includes("review=pending") ? "Needs review" : "AI detections"];
    case "/history": return ["Insights", "History & reports"];
    case "/datasets": return ["Insights", "Datasets"];
    case "/alerts": return ["System", "Alerts"];
    case "/settings": return ["System", "Settings"];
    default: return ["Farm operations", "Overview"];
  }
}

function TopBar({ dark, onTheme, onMenu }: { dark: boolean; onTheme: () => void; onMenu: () => void }) {
  const { rover: s, unread, user, profile, fresh, dismissFresh, dataVersion, reloadCounts } = useLive();
  const sb = supabaseBrowser();
  const path = usePathname();
  const query = useSearchParams().toString();
  const [group, page] = section(path, query);
  const [open, setOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [recent, setRecent] = useState<Alert[]>([]);
  const name = profile?.display_name || user?.email?.split("@")[0] || "";

  // Close the panels when the page changes.
  const here = `${path}?${query}`;
  const [panelsFor, setPanelsFor] = useState(here);
  if (panelsFor !== here) { setPanelsFor(here); setOpen(false); setUserOpen(false); }
  useEffect(() => {
    if (!open) return;
    void sb.from("alerts").select("*").order("created_at", { ascending: false }).limit(7).then(({ data }) => setRecent((data as Alert[]) ?? []));
  }, [open, sb, dataVersion]);

  const read = async (a: Alert) => {
    await sb.from("alerts").update({ is_read: true }).eq("id", a.id);
    setRecent((l) => l.map((x) => (x.id === a.id ? { ...x, is_read: true } : x)));
    void reloadCounts();
  };
  const markAll = async () => {
    await sb.from("alerts").update({ is_read: true }).eq("is_read", false);
    setRecent((l) => l.map((x) => ({ ...x, is_read: true })));
    void reloadCounts();
  };
  const logout = async () => { await sb.auth.signOut(); window.location.href = "/login?loggedOut=1"; };

  return (
    <>
      <header className="topbar">
        <div className="crumb">
          <button className="icon-btn mobile-menu" onClick={onMenu} aria-label="Open navigation"><Icon name="menu" size={20} /></button>
          <span className="crumb-group">{group}</span><b>/</b><strong>{page}</strong>
        </div>
        <div className="top-actions">
          <span className={`connection ${Ui.statusCss(s)}`} title={Ui.linkText(s)}>
            <i className="pulse" />{Ui.statusText(s)}
            {s.connected && s.link && <small className={`link-tag ${s.link}`}>{s.link === "cellular" ? "Data" : "Wi-Fi"}</small>}
          </span>
          <span className={`battery ${s.connected && s.hasBattery && s.batteryPercent < 20 ? "low" : ""}`} title="Rover battery"><Icon name="battery" size={16} /> {Ui.battery(s)}</span>
          <div className="notif-wrap">
            <button className={`icon-btn ${open ? "on" : ""}`} onClick={() => setOpen((o) => !o)} title="Notifications" aria-label="Notifications">
              <Icon name="bell" size={19} />{unread > 0 && <sup>{unread > 99 ? "99+" : unread}</sup>}
            </button>
            {open && (
              <>
                <div className="notif-scrim" onClick={() => setOpen(false)} />
                <div className="notif-panel" role="dialog" aria-label="Notifications">
                  <div className="notif-head">
                    <div><b>Notifications</b><small>{unread} unread</small></div>
                    <button className="text-btn" disabled={unread === 0} onClick={markAll}><Icon name="check-all" size={14} /> Mark all read</button>
                  </div>
                  <div className="notif-list">
                    {recent.length === 0 && <div className="notif-empty"><Icon name="inbox" size={26} /><span>You&apos;re all caught up</span></div>}
                    {recent.map((a, i) => (
                      <button key={a.id} className={`notif-row ${a.is_read ? "" : "unread"}`} style={v("--d", i)} onClick={() => read(a)}>
                        <span className={`alert-symbol ${a.severity.toLowerCase()}`}><Icon name={a.severity === "Info" ? "sparkle" : "alert"} size={14} /></span>
                        <span className="notif-text"><b>{a.title}</b><span>{a.message}</span><small>{Ui.ago(a.created_at)}</small></span>
                        {!a.is_read && <i className="notif-dot" />}
                      </button>
                    ))}
                  </div>
                  <Link className="notif-foot" href="/alerts" onClick={() => setOpen(false)}>View all alerts <Icon name="arrow-right" size={14} /></Link>
                </div>
              </>
            )}
          </div>
          <div className="user-wrap">
            <button className={`user-chip ${userOpen ? "on" : ""}`} onClick={() => setUserOpen((o) => !o)} aria-label="Account menu">
              <span className="avatar">{Ui.initials(name)}</span><span className="user-name">{name}</span><Icon name="chevron-down" size={14} />
            </button>
            {userOpen && (
              <>
                <div className="notif-scrim" onClick={() => setUserOpen(false)} />
                <div className="user-menu">
                  <div className="user-menu-head"><span className="avatar big">{Ui.initials(name)}</span><div><b>{name}</b><small>{user?.email}</small></div></div>
                  <Link href="/settings" onClick={() => setUserOpen(false)}><Icon name="sliders" size={15} /> Settings</Link>
                  <button type="button" onClick={logout}><Icon name="logout" size={15} /> Log out</button>
                </div>
              </>
            )}
          </div>
          <button className="icon-btn theme-btn" onClick={onTheme} title={dark ? "Switch to light mode" : "Switch to dark mode"} aria-label="Toggle theme">
            <Icon name={dark ? "sun" : "moon"} size={19} />
          </button>
        </div>
      </header>
      <div className="toast-stack" aria-live="polite">
        {fresh.map((t) => (
          <div key={t.id} className={`toast-card ${t.severity.toLowerCase()}`}>
            <span className={`alert-symbol ${t.severity.toLowerCase()}`}><Icon name={t.severity === "Info" ? "sparkle" : "alert"} size={14} /></span>
            <div><b>{t.title}</b><span>{t.message}</span></div>
            <button onClick={() => dismissFresh(t.id)} aria-label="Dismiss"><Icon name="x" size={14} /></button>
          </div>
        ))}
      </div>
    </>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [dark, setDark] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const path = usePathname();

  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem("hydro.prefs") || "null");
      // Saved preferences exist only in the browser, so they are read after the first render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (p) { setCollapsed(!!p.collapsed); setDark(!!p.dark); }
    } catch { /* private mode: keep defaults */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem("hydro.prefs", JSON.stringify({ collapsed, dark })); } catch { /* ignore */ }
    document.documentElement.classList.toggle("hydro-dark", dark);
  }, [collapsed, dark]);
  const [mobileFor, setMobileFor] = useState(path);
  if (mobileFor !== path) { setMobileFor(path); setMobileOpen(false); }
  useEffect(() => { (document.activeElement as HTMLElement | null)?.blur?.(); }, [path]);

  return (
    <div className={`app-shell ${dark ? "dark" : ""} ${collapsed ? "nav-rail" : ""} ${mobileOpen ? "nav-mobile-open" : ""}`}>
      <NavMenu collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />
      <div className="hnav-scrim" onClick={() => setMobileOpen(false)} />
      <main className="main-area">
        <TopBar dark={dark} onTheme={() => setDark((d) => !d)} onMenu={() => setMobileOpen(true)} />
        <div className="page-wrap">{children}</div>
        <footer className="garden-bed" aria-hidden="true">
          {Array.from({ length: 14 }, (_, i) => <Lettuce key={i} className="bed-lettuce" pot={false} style={v("--d", `${(i * 0.37).toFixed(2)}s`)} />)}
        </footer>
      </main>
    </div>
  );
}

/** useSearchParams needs a Suspense boundary. */
export function Shell({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}><ShellInner>{children}</ShellInner></Suspense>;
}
