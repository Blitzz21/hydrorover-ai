"use client";
// Small helpers shared by the Overview and Rover Control pages.
import { useEffect, useState, useSyncExternalStore } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Detection } from "@/lib/types";

/** Current time in whole seconds, ticking once a second. 0 while rendering on the server (avoids hydration mismatches). */
export function useClock(): number {
  return useSyncExternalStore(
    (cb) => { const t = setInterval(cb, 1000); return () => clearInterval(t); },
    () => Math.floor(Date.now() / 1000),
    () => 0,
  );
}

type PhotoSource = Pick<Detection, "id" | "image_path" | "image_url">;

/** Viewable photo URLs for detections: a signed URL for stored photos, otherwise the image_url the model sent. */
export function usePhotoUrls(items: PhotoSource[]): Record<number, string> {
  const [urls, setUrls] = useState<Record<number, string>>({});
  const key = items.map((d) => `${d.id}:${d.image_path}:${d.image_url}`).join("|");
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const sb = supabaseBrowser();
      const out: Record<number, string> = {};
      await Promise.all(items.map(async (d) => {
        if (d.image_path?.trim()) {
          const { data } = await sb.storage.from("rover-photos").createSignedUrl(d.image_path, 3600);
          if (data?.signedUrl) { out[d.id] = data.signedUrl; return; }
        }
        if (d.image_url?.trim()) out[d.id] = d.image_url;
      }));
      if (!cancelled) setUrls(out);
    })();
    return () => { cancelled = true; };
    // items is described fully by key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return urls;
}

/** Fallback drawing when a detection has no photo. */
export const fallbackPhoto = (d: Pick<Detection, "result">) =>
  d.result === "Healthy" ? "/images/lettuce-healthy.svg" : "/images/lettuce-symptoms.svg";

const two = (n: number) => String(n).padStart(2, "0");

/** "HH:mm" in local time. */
export const hhmm = (iso: string) => { const d = new Date(iso); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
/** "HH:mm:ss" in local time. */
export const hhmmss = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
/** TimeSpan "mm\:ss" (minutes part only, like .NET). */
export const mmss = (seconds: number) => `${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
/** "MMM d · h:mm tt" */
export const dayTime = (iso: string, sep = " · ") => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}${sep}${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
};
