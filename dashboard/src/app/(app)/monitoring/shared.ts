// Small helpers for the Location & setup page.
import type { Side } from "@/lib/types";

export const SIDES: Side[] = ["Left", "Both", "Right"];
export const sideLabel = (side: Side) => (side === "Both" ? "◀ Both ▶" : side === "Left" ? "◀ Left" : "Right ▶");

/** 6 decimals, like the first dashboard's coordinates. */
export const C = (v: number) => v.toFixed(6);
/** "0.#" */
export const f1 = (v: number) => String(Math.round(v * 10) / 10);
/** "0.##" */
export const f2 = (v: number) => String(Math.round(v * 100) / 100);
export const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
/** HH:mm:ss in local time. */
export const hms = (d: Date) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
export const isToday = (d: Date) => d.toDateString() === new Date().toDateString();
export const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const errText = (e: unknown) => String(e instanceof Error ? e.message : e).split("\n")[0];

export interface ApiResult<T = unknown> { ok?: boolean; error?: string; errors?: Record<string, string>; farm?: T }

/** POSTs JSON and returns the parsed answer ({ ok } / { error } / { errors }). Network failures become { error }. */
export async function postJson<T = unknown>(url: string, body: unknown): Promise<ApiResult<T>> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = (await r.json().catch(() => ({}))) as ApiResult<T>;
    if (!r.ok && !j.error && !j.errors) j.error = `The server answered ${r.status}.`;
    if (!r.ok) j.ok = false;
    return j;
  } catch { return { ok: false, error: "No connection to the dashboard server." }; }
}

/** Text of an { error } / { errors } answer. */
export const apiError = (j: ApiResult) => j.error ?? (j.errors ? Object.values(j.errors).join(" ") : "Something went wrong.");

/** Loads a script once (shared across visits). Resolves when it has run, rejects if it fails to load. */
export function loadScript(src: string, ready: () => boolean): Promise<void> {
  if (ready()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let el = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (el?.dataset.failed) { el.remove(); el = null; }
    if (!el) { el = document.createElement("script"); el.src = src; el.async = true; document.head.appendChild(el); }
    el.addEventListener("load", () => resolve(), { once: true });
    el.addEventListener("error", () => { if (el) el.dataset.failed = "1"; reject(new Error("Could not load " + src)); }, { once: true });
    // Already loaded by an earlier visit (load event will not fire again).
    if (ready()) resolve();
  });
}
