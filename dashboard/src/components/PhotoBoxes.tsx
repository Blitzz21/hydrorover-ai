"use client";
// A detection photo with the symptom detector's boxes drawn on top. Boxes are stored normalised (0..1, top-left
// x/y plus width/height), so they fit any photo size. The overlay uses the same crop as the photo's
// object-fit: cover ("slice"), so boxes stay on the right leaf.
import { useState } from "react";
import type { DetectionBox } from "@/lib/types";
import * as Ui from "@/lib/ui";

/** Boxes worth drawing: symptoms only (healthy boxes from the detector are not shown). */
export function symptomBoxes(boxes: DetectionBox[] | null | undefined) {
  return (boxes ?? []).filter((b) => b.label !== "healthy");
}

/** "Downy mildew ×3, Septoria leaf spot ×1": a short summary of what the boxes found. */
export function boxSummary(boxes: DetectionBox[] | null | undefined) {
  const counts = new Map<string, number>();
  for (const b of symptomBoxes(boxes)) counts.set(b.label, (counts.get(b.label) ?? 0) + 1);
  return [...counts].map(([label, n]) => `${Ui.prettyClass(label)} ×${n}`).join(", ");
}

export function PhotoBoxes({ src, alt, boxes, className, imgClassName, labels = false, loading }: {
  src: string; alt: string; boxes: DetectionBox[] | null | undefined; className?: string; imgClassName?: string;
  labels?: boolean; loading?: "lazy" | "eager";
}) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const shown = symptomBoxes(boxes);
  return (
    <div className={className} style={{ position: "relative" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} className={imgClassName} loading={loading}
        onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
      {size && shown.length > 0 && (
        <svg viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="xMidYMid slice" aria-label={boxSummary(boxes)}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
          {shown.map((b, i) => {
            const x = b.x * size.w, y = b.y * size.h;
            return (
              <g key={i}>
                <rect x={x} y={y} width={b.w * size.w} height={b.h * size.h} fill="none" stroke="#f59e0b"
                  strokeWidth={2.5} vectorEffect="non-scaling-stroke" rx={size.w / 160} />
                {labels && (
                  <text x={x + 4} y={Math.max(y - 6, size.h / 28)} fill="#fff" stroke="#7c2d12" strokeWidth={size.w / 300}
                    paintOrder="stroke" fontSize={size.w / 28} fontWeight={700} fontFamily="DM Sans, sans-serif">
                    {Ui.prettyClass(b.label)} {Math.round(b.confidence * 100)}%
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
