"use client";
import { Icon } from "@/components/Icon";

/** Page numbers to show; 0 marks a gap. */
function windowOf(page: number, pages: number): number[] {
  const set = new Set<number>([1, pages]);
  for (let p = page - 1; p <= page + 1; p++) if (p >= 1 && p <= pages) set.add(p);
  const out: number[] = [];
  let prev = 0;
  for (const p of [...set].sort((a, b) => a - b)) {
    if (prev !== 0 && p - prev > 1) out.push(0);
    out.push(p);
    prev = p;
  }
  return out;
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="pagination">
      <button className="btn btn-outline" disabled={page <= 1} onClick={() => onPage(page - 1)}><Icon name="chevron-left" size={14} /> Prev</button>
      {windowOf(page, pages).map((p, i) => p === 0
        ? <span key={`gap-${i}`} className="muted">…</span>
        : <button key={p} className={`page-num ${p === page ? "on" : ""}`} onClick={() => onPage(p)}>{p}</button>)}
      <button className="btn btn-outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next <Icon name="chevron-right" size={14} /></button>
    </div>
  );
}

/** A typed search term made safe for a PostgREST `or=(…ilike…)` filter (characters that would break the filter are dropped); matches anywhere. "" when empty. */
export function ilikeTerm(q: string): string {
  const t = q.replace(/[,()"*\\:]/g, " ").trim();
  return t ? `*${t}*` : "";
}
