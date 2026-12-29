"use client";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLive } from "@/components/live";
import { Icon } from "@/components/Icon";
import { Lettuce } from "@/components/Lettuce";
import { ConfidenceBar, DetectionCard, photoUrls, sideText } from "@/components/DetectionCard";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Detection } from "@/lib/types";
import * as Ui from "@/lib/ui";
import { Pager, ilikeTerm } from "./Pager";
import { PhotoBoxes, boxSummary, symptomBoxes } from "@/components/PhotoBoxes";

const PAGE_SIZE = 24;

interface Filters { query: string; result: string; review: string; threshold: number; from: string; to: string }

function topGuesses(d: Detection): { condition: string; confidence: number }[] {
  let t: unknown = d.top;
  if (typeof t === "string") { try { t = JSON.parse(t); } catch { return []; } }
  if (!Array.isArray(t)) return [];
  return t.filter((g) => g && typeof g.condition === "string").map((g) => ({ condition: g.condition as string, confidence: Number(g.confidence) || 0 }));
}

/** Start of a local date (yyyy-mm-dd) as a UTC timestamp, optionally a number of days later. */
const localDay = (d: string, addDays = 0) => {
  const t = new Date(`${d}T00:00:00`);
  t.setDate(t.getDate() + addDays);
  return t.toISOString();
};

async function search(f: Filters, page: number) {
  let x = supabaseBrowser().from("detections").select("*", { count: "exact" });
  const term = ilikeTerm(f.query);
  if (term) x = x.or(`plant_id.ilike.${term},station.ilike.${term},notes.ilike.${term}`);
  // "Needs review": not reviewed, and the model either saw symptoms or was unsure.
  if (f.review === "pending" && f.result === "VisibleSymptoms") x = x.or("result.eq.VisibleSymptoms,needs_review.eq.true");
  else if (f.result) x = x.eq("result", f.result);
  if (f.review === "pending") x = x.eq("reviewed", false);
  else if (f.review === "reviewed") x = x.eq("reviewed", true);
  if (f.threshold > 0) x = x.gte("confidence", f.threshold);
  if (f.from) x = x.gte("captured_at", localDay(f.from));
  if (f.to) x = x.lt("captured_at", localDay(f.to, 1));
  const from = (page - 1) * PAGE_SIZE;
  const { data, count } = await x.order("captured_at", { ascending: false }).range(from, from + PAGE_SIZE - 1);
  return { items: (data as Detection[]) ?? [], total: count ?? 0 };
}

function DetectionsPage() {
  const { dataVersion, reloadCounts, pendingReview: pendingCount } = useLive();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const reviewQuery = params.get("review");
  const idQuery = params.get("id");

  const [items, setItems] = useState<Detection[]>([]);
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [resultFilter, setResultFilter] = useState(reviewQuery === "pending" ? "VisibleSymptoms" : "");
  const [reviewFilter, setReviewFilter] = useState(reviewQuery === "pending" ? "pending" : "");
  const [threshold, setThreshold] = useState(0);
  const [appliedThreshold, setAppliedThreshold] = useState(0);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  const [selected, setSelected] = useState<Detection | null>(null);
  const [selectedUrl, setSelectedUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [savedMsg, setSavedMsg] = useState("");
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  const changed = useRef(false);
  const stale = useRef(false);
  const selectedRef = useRef<Detection | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);

  // Search box and confidence slider wait 300 ms after the last change.
  useEffect(() => {
    if (query === appliedQuery && threshold === appliedThreshold) return;
    const t = setTimeout(() => { setAppliedQuery(query); setAppliedThreshold(threshold); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [query, threshold, appliedQuery, appliedThreshold]);

  // ?review=pending opens the "Needs review" view; leaving it clears those filters.
  const [appliedReview, setAppliedReview] = useState(reviewQuery ?? "");
  if ((reviewQuery ?? "") !== appliedReview) {
    const review = reviewQuery ?? "";
    setAppliedReview(review);
    setReviewFilter(review === "pending" ? "pending" : "");
    setResultFilter(review === "pending" ? "VisibleSymptoms" : "");
    setPage(1);
  }

  // New data: refresh the gallery, but never while a detail is open (it refreshes when closed).
  const firstVersion = useRef(dataVersion);
  useEffect(() => {
    if (dataVersion === firstVersion.current) return;
    firstVersion.current = dataVersion;
    if (selectedRef.current) stale.current = true;
    else setReloadKey((k) => k + 1);
  }, [dataVersion]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const f: Filters = { query: appliedQuery, result: resultFilter, review: reviewFilter, threshold: appliedThreshold, from, to };
      let r = await search(f, page);
      if (r.items.length === 0 && page > 1 && r.total > 0) {
        const last = Math.ceil(r.total / PAGE_SIZE);
        r = await search(f, last);
        if (!cancelled) setPage(last);
      }
      const u = await photoUrls(r.items);
      if (cancelled) return;
      setItems(r.items);
      setTotal(r.total);
      setUrls(u);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [appliedQuery, resultFilter, reviewFilter, appliedThreshold, from, to, page, reloadKey]);

  const open = useCallback(async (d: Detection, known?: string) => {
    setSelected(d);
    setNotes(d.notes ?? "");
    setSavedMsg("");
    setSaveError(false);
    setSelectedUrl(known ?? "");
    if (!known) {
      const u = await photoUrls([d]);
      if (selectedRef.current?.id === d.id) setSelectedUrl(u[d.id] ?? "");
    }
  }, []);

  // ?id=123 opens that detection.
  useEffect(() => {
    const id = Number(idQuery);
    if (!idQuery || !Number.isFinite(id) || selectedRef.current?.id === id) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabaseBrowser().from("detections").select("*").eq("id", id).maybeSingle();
      if (!cancelled && data) void open(data as Detection);
    })();
    return () => { cancelled = true; };
  }, [idQuery, open]);

  const quick = (review: string, result: string) => { setReviewFilter(review); setResultFilter(result); setPage(1); };

  const resetFilters = () => {
    setQuery(""); setAppliedQuery(""); setResultFilter(""); setReviewFilter(""); setThreshold(0); setAppliedThreshold(0); setFrom(""); setTo(""); setPage(1);
    if (reviewQuery != null) router.push("/detections");
  };

  const close = () => {
    setSelected(null);
    if (idQuery != null) {
      const p = new URLSearchParams(params.toString());
      p.delete("id");
      const qs = p.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname);
    }
    if (changed.current || stale.current) { changed.current = false; stale.current = false; setReloadKey((k) => k + 1); }
  };

  const step = (delta: number) => {
    if (!selected) return;
    const i = items.findIndex((x) => x.id === selected.id) + delta;
    if (i >= 0 && i < items.length) void open(items[i], urls[items[i].id]);
  };

  const saveReview = async (reviewed: boolean) => {
    if (!selected) return;
    setSaving(true);
    try {
      const { error } = await supabaseBrowser().from("detections").update({ reviewed, notes }).eq("id", selected.id);
      if (error) { setSaveError(true); setSavedMsg(`Could not save: ${error.message}`); return; }
      const updated = { ...selected, reviewed, notes };
      setSelected(updated);
      setItems((list) => list.map((x) => (x.id === updated.id ? updated : x)));
      setSaveError(false);
      setSavedMsg(reviewed ? "Saved — marked as reviewed." : "Marked as not reviewed.");
      changed.current = true;
      void reloadCounts();
    } finally { setSaving(false); }
  };

  const noFilters = !appliedQuery && !query && resultFilter === "" && reviewFilter === "" && threshold === 0 && !from && !to;
  const idx = selected ? items.findIndex((x) => x.id === selected.id) : -1;
  const top = selected ? topGuesses(selected) : [];
  const selSide = selected ? sideText(selected) : "";

  return (
    <>
      <title>AI Detections · HydroRover AI</title>

      <div className="page-heading">
        <div>
          <div className="eyebrow">INTELLIGENCE / CLASSIFICATION</div>
          <h1>{reviewFilter === "pending" ? "Needs review" : "AI Disease Detection"}</h1>
          <p>{reviewFilter === "pending" ? "Plants the model flagged that nobody has checked yet." : "Review captured lettuce images and model classifications."}</p>
        </div>
        <a className="btn btn-outline" href="/api/reports/detections.csv" download><Icon name="download" size={14} /> Export CSV</a>
      </div>

      <div className="chip-row">
        <button className={`chip ${reviewFilter === "" && resultFilter === "" ? "on" : ""}`} onClick={() => quick("", "")}>All</button>
        <button className={`chip ${reviewFilter === "pending" ? "on" : ""}`} onClick={() => quick("pending", "VisibleSymptoms")}>Needs review {pendingCount > 0 && <b>{pendingCount}</b>}</button>
        <button className={`chip ${resultFilter === "Healthy" && reviewFilter === "" ? "on" : ""}`} onClick={() => quick("", "Healthy")}>Healthy</button>
        <button className={`chip ${resultFilter === "VisibleSymptoms" && reviewFilter === "" ? "on" : ""}`} onClick={() => quick("", "VisibleSymptoms")}>Symptoms</button>
        <button className={`chip ${reviewFilter === "reviewed" ? "on" : ""}`} onClick={() => quick("reviewed", "")}>Reviewed</button>
      </div>

      <div className="filter-bar">
        <div className="search-field"><Icon name="search" size={15} /><input placeholder="Search plant ID, station or notes..." value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <select value={resultFilter} onChange={(e) => { setResultFilter(e.target.value); setPage(1); }}><option value="">All results</option><option value="Healthy">Healthy</option><option value="VisibleSymptoms">Visible symptoms</option></select>
        <select value={reviewFilter} onChange={(e) => { setReviewFilter(e.target.value); setPage(1); }}><option value="">Any review state</option><option value="pending">Not reviewed</option><option value="reviewed">Reviewed</option></select>
        <label>Min confidence <b>{Ui.pct(threshold)}</b></label>
        <input type="range" min="0" max="1" step=".05" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
        <input type="date" className="form-control date" title="From date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
        <input type="date" className="form-control date" title="To date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
        <button className="btn btn-outline" onClick={resetFilters}>Reset</button>
      </div>

      <div className="result-summary">Showing {total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total} detections</div>

      {loading && items.length === 0 ? (
        <div className="panel skeleton">Loading detections…</div>
      ) : items.length === 0 ? (
        pendingCount === 0 && noFilters ? (
          <div className="empty-state"><Lettuce className="empty-lettuce" width={110} height={92} /><h3>No detections yet</h3><p>Your dataset or model adds them by posting to <code>POST /api/detections</code> — see Settings → AI model for the format.</p></div>
        ) : (
          <div className="empty-state"><span>◉</span><h3>No detections found</h3><p>Try adjusting your filters.</p><button className="btn btn-outline" onClick={resetFilters}>Clear filters</button></div>
        )
      ) : (
        <>
          <div className="detection-grid large-grid">
            {items.map((d) => (
              <button className="card-button" key={d.id} onClick={() => void open(d, urls[d.id])}><DetectionCard item={d} imageUrl={urls[d.id]} /></button>
            ))}
          </div>
          <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
        </>
      )}

      {selected && (
        <div className="modal-backdrop" onClick={close}>
          <div className="detail-modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={close} aria-label="Close">×</button>
            {!selectedUrl.trim()
              ? <div className="detail-image no-image">No image provided</div>
              : <PhotoBoxes className="detail-photo" imgClassName="detail-image" src={selectedUrl} alt={`Plant ${selected.plant_id}`} boxes={selected.boxes} labels />}
            <div className="detail-content">
              <div className="eyebrow">DETECTION DETAIL · #{selected.id}</div>
              <h2>{selected.plant_id} <span className={`result-pill ${selected.result === "Healthy" ? "healthy" : "sick"}`}>{Ui.resultText(selected.result)}</span></h2>
              <p>{selected.station}{selSide ? ` · ${selSide}` : ""} · {Ui.localTime(selected.captured_at, { dateStyle: "full", timeStyle: "short" })}</p>
              <div className="detail-kpis">
                <div><small>CLASSIFICATION</small><b>{Ui.condition(selected)}</b>{selected.condition_group ? <small className="cond-group">{selected.condition_group.replace(/_/g, " ")}</small> : null}</div>
                <div><small>CONFIDENCE</small><b>{Ui.pct(selected.confidence, 1)}</b></div>
                <div><small>STATUS</small><b className={selected.reviewed ? "good-text" : "warn-text"}>{selected.reviewed ? "Reviewed" : selected.needs_review ? "AI unsure · check" : "Not reviewed"}</b></div>
              </div>
              {top.length > 0 && (
                <>
                  <h4>AI&apos;s best guesses</h4>
                  {top.map((g, i) => <div key={`${g.condition}-${i}`}>{g.condition.replace(/_/g, " ")} <ConfidenceBar value={g.confidence} /></div>)}
                </>
              )}
              {symptomBoxes(selected.boxes).length > 0 && (
                <>
                  <h4>Spots the detector marked</h4>
                  <p className="muted">{boxSummary(selected.boxes)}. Boxes show where; the classification above is the answer for the plant.</p>
                </>
              )}
              <h4>Model confidence</h4>
              <div>Healthy <ConfidenceBar value={selected.healthy_confidence} /></div>
              <div>Symptoms <ConfidenceBar value={selected.symptom_confidence} /></div>
              <label className="field-label">Review notes</label>
              <textarea value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} placeholder="Add inspection notes..." />
              <div className="button-row">
                {selected.reviewed ? (
                  <>
                    <button className="btn btn-primary" onClick={() => void saveReview(true)} disabled={saving}>Save notes</button>
                    <button className="btn btn-outline" onClick={() => void saveReview(false)} disabled={saving}>Mark as not reviewed</button>
                  </>
                ) : (
                  <button className="btn btn-primary" onClick={() => void saveReview(true)} disabled={saving}><Icon name="check" size={14} /> Mark as reviewed</button>
                )}
              </div>
              {savedMsg && <p className={`${saveError ? "warn-text" : "good-text"} small-note`}>{savedMsg}</p>}
              <div className="modal-nav">
                <button className="btn btn-outline" disabled={idx <= 0} onClick={() => step(-1)}><Icon name="chevron-left" size={14} /> Previous</button>
                <span className="muted">{idx + 1} of {items.length} on this page</span>
                <button className="btn btn-outline" disabled={idx < 0 || idx >= items.length - 1} onClick={() => step(1)}>Next <Icon name="chevron-right" size={14} /></button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <DetectionsPage />
    </Suspense>
  );
}
