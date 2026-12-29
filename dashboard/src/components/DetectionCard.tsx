"use client";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Detection } from "@/lib/types";
import * as Ui from "@/lib/ui";
import { PhotoBoxes } from "@/components/PhotoBoxes";

/** Default picture when a detection has no photo (same as the first dashboard). */
export const placeholderImage = (d: Pick<Detection, "result">) =>
  d.result === "Healthy" ? "/images/lettuce-healthy.svg" : "/images/lettuce-symptoms.svg";

/** "Left side" / "Right side", or "" when the rover did not say. */
export const sideText = (d: Pick<Detection, "side">) => (d.side ? `${d.side.charAt(0).toUpperCase()}${d.side.slice(1)} side` : "");

/** Picture URL for each detection: a signed link for photos in the private bucket, else image_url, else the placeholder. */
export async function photoUrls(items: Detection[]): Promise<Record<number, string>> {
  const out: Record<number, string> = {};
  for (const d of items) out[d.id] = d.image_url?.trim() ? d.image_url : placeholderImage(d);
  const paths = [...new Set(items.map((d) => d.image_path).filter((p) => p?.trim()))];
  if (paths.length) {
    const { data } = await supabaseBrowser().storage.from("rover-photos").createSignedUrls(paths, 3600);
    const byPath: Record<string, string> = {};
    for (const s of data ?? []) if (s.path && s.signedUrl) byPath[s.path] = s.signedUrl;
    for (const d of items) if (d.image_path && byPath[d.image_path]) out[d.id] = byPath[d.image_path];
  }
  return out;
}

export function ConfidenceBar({ value }: { value: number }) {
  const v = Number.isFinite(value) ? value : 0;
  return (
    <div className="confidence-wrap">
      <div className="confidence-track"><div className="confidence-fill" style={{ width: `${Math.min(1, Math.max(0, v)) * 100}%` }} /></div>
      <b>{Ui.pct(v)}</b>
    </div>
  );
}

/** One lettuce scan in a grid. imageUrl is the resolved picture (see photoUrls); without it the card falls back to image_url / placeholder. */
export function DetectionCard({ item, imageUrl }: { item: Detection; imageUrl?: string }) {
  const src = imageUrl ?? (item.image_url?.trim() ? item.image_url : placeholderImage(item));
  const side = sideText(item);
  return (
    <article className="detection-card">
      <div className="detection-img">
        {!src?.trim()
          ? <div className="no-image">No image</div>
          : <PhotoBoxes src={src} alt={`Lettuce scan ${item.plant_id}`} boxes={item.boxes} loading="lazy" />}
        {item.reviewed
          ? <span className="reviewed-chip">✓ Reviewed</span>
          : item.needs_review ? <span className="reviewed-chip review-needed">Needs review</span> : null}
      </div>
      <div className="detection-body">
        <div className="flex-between"><b>{item.plant_id}</b><span className={`result-pill ${item.result === "Healthy" ? "healthy" : "sick"}`}>{Ui.resultText(item.result)}</span></div>
        <small>{item.station}{side ? ` · ${side}` : ""} · {Ui.localTime(item.captured_at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</small>
        <p>{Ui.condition(item)}</p>
        <ConfidenceBar value={item.confidence} />
      </div>
    </article>
  );
}
