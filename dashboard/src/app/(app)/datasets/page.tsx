"use client";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ChangeEvent } from "react";
import { Icon } from "@/components/Icon";
import { Lettuce } from "@/components/Lettuce";
import { StatCard } from "@/components/StatCard";
import { useLive } from "@/components/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import * as Ui from "@/lib/ui";

// Lettuce photos in the private "rover-photos" bucket. The folder a photo sits in is its label:
// {farm}/raw/ (not sorted yet), {farm}/healthy/, {farm}/defective/ (optionally {farm}/defective/<disease>/).
const BUCKET = "rover-photos";
const FOLDERS = ["raw", "healthy", "defective"] as const;
type Folder = (typeof FOLDERS)[number];
const DISEASES = ["tipburn", "downy-mildew", "bacterial-leaf-spot", "nutrient-deficiency", "other"];
const TYPES: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
const EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_FILES = 500;
const PAGE_SIZE = 36;
const SIGN_SECONDS = 3600;

/** One photo. path is relative to the farm folder, e.g. "defective/tipburn/leaf.jpg". */
interface DatasetImage { path: string; name: string; folder: Folder; disease: string | null; bytes: number; modified: string }

interface StorageEntry { name: string; id: string | null; created_at?: string | null; updated_at?: string | null; metadata?: { size?: number } | null }

const pretty = (s: string) => (s.length === 0 ? s : s[0].toUpperCase() + s.slice(1).replace(/-/g, " "));

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

const extOf = (name: string) => { const i = name.lastIndexOf("."); return i > 0 ? name.slice(i).toLowerCase() : ""; };
const isImage = (name: string) => EXTENSIONS.includes(extOf(name));

/** Storage-safe file name with an image extension; empty names get a time stamp. */
function safeName(fileName: string, type: string) {
  const base = (fileName.split(/[\\/]/).pop() ?? "").trim().replace(/^\.+/, "");
  let ext = extOf(base);
  let stem = ext ? base.slice(0, -ext.length) : base;
  if (!EXTENSIONS.includes(ext)) ext = TYPES[type] ?? ext;
  if (ext === ".jpeg") ext = ".jpg";
  stem = stem.replace(/[^A-Za-z0-9 ._-]/g, "_").replace(/\s+/g, "_").slice(0, 80);
  if (!stem.replace(/[_.-]/g, "")) {
    const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
    stem = `image-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
  }
  return stem + ext;
}

/** name, or name-2, name-3 … so nothing in the folder is overwritten. */
function unique(taken: Set<string>, name: string) {
  const ext = extOf(name), stem = ext ? name.slice(0, -ext.length) : name;
  let n = name;
  for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${stem}-${i}${ext}`;
  return n;
}

const subscribeNever = () => () => {};

export default function DatasetsPage() {
  const sb = supabaseBrowser();
  const { farm, dataVersion } = useLive();
  const farmId = farm?.id ?? null;
  const origin = useSyncExternalStore(subscribeNever, () => window.location.origin, () => "");

  const [images, setImages] = useState<DatasetImage[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<"all" | Folder>("all");
  const [search, setSearch] = useState("");
  const [uploadFolder, setUploadFolder] = useState<Folder>("raw");
  const [uploadDisease, setUploadDisease] = useState("");
  const [page, setPage] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [uploadDone, setUploadDone] = useState(0);
  const [uploadTotal, setUploadTotal] = useState(0);
  const [uploadMessage, setUploadMessage] = useState("");
  const [uploadBad, setUploadBad] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [actionMessage, setActionMessage] = useState("");
  const [actionBad, setActionBad] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const bucket = useCallback(() => sb.storage.from(BUCKET), [sb]);

  /** Every entry of one folder (storage lists one level at a time, 1000 per call). */
  const listAll = useCallback(async (prefix: string) => {
    const out: StorageEntry[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await bucket().list(prefix, { limit: 1000, offset, sortBy: { column: "created_at", order: "desc" } });
      if (error || !data) break;
      out.push(...(data as StorageEntry[]));
      if (data.length < 1000) break;
    }
    return out;
  }, [bucket]);

  const fetchImages = useCallback(async (): Promise<DatasetImage[]> => {
    if (!farmId) return [];
    const toImage = (e: StorageEntry, folder: Folder, sub: string | null): DatasetImage => ({
      path: `${folder}/${sub ? sub + "/" : ""}${e.name}`,
      name: e.name, folder, disease: folder === "defective" ? sub : null,
      bytes: e.metadata?.size ?? 0,
      modified: e.updated_at ?? e.created_at ?? new Date(0).toISOString(),
    });
    const lists = await Promise.all(FOLDERS.map(async (folder) => {
      const top = await listAll(`${farmId}/${folder}`);
      const files = top.filter((e) => e.id !== null && isImage(e.name)).map((e) => toImage(e, folder, null));
      const subs = top.filter((e) => e.id === null);
      const nested = await Promise.all(subs.map(async (s) =>
        (await listAll(`${farmId}/${folder}/${s.name}`)).filter((e) => e.id !== null && isImage(e.name)).map((e) => toImage(e, folder, s.name))));
      return [...files, ...nested.flat()];
    }));
    return lists.flat().sort((a, b) => Date.parse(b.modified) - Date.parse(a.modified) || a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));
  }, [farmId, listAll]);

  useEffect(() => {
    let cancelled = false;
    void fetchImages().then((list) => { if (!cancelled) setImages(list); });
    return () => { cancelled = true; };
  }, [fetchImages, dataVersion, version]);

  const reload = () => { setUrls({}); setVersion((v) => v + 1); };

  const summary = useMemo(() => {
    const raw = images.filter((i) => i.folder === "raw").length;
    const healthy = images.filter((i) => i.folder === "healthy").length;
    const defective = images.filter((i) => i.folder === "defective").length;
    return { raw, healthy, defective, total: raw + healthy + defective, totalBytes: images.reduce((s, i) => s + i.bytes, 0) };
  }, [images]);

  const tabs: [typeof tab, string, number][] = [["all", "All", summary.total], ["raw", "Raw", summary.raw], ["healthy", "Healthy", summary.healthy], ["defective", "Defective", summary.defective]];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return images.filter((i) => (tab === "all" || i.folder === tab) && (!q || i.path.toLowerCase().includes(q)));
  }, [images, tab, search]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const pageItems = useMemo(() => filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE), [filtered, current]);

  // Signed links (private bucket) for the photos on this page.
  useEffect(() => {
    if (!farmId) return;
    const missing = pageItems.map((i) => i.path).filter((p) => !urls[p]);
    if (!missing.length) return;
    let cancelled = false;
    void bucket().createSignedUrls(missing.map((p) => `${farmId}/${p}`), SIGN_SECONDS).then(({ data }) => {
      if (cancelled || !data) return;
      const add: Record<string, string> = {};
      data.forEach((d, i) => { if (d.signedUrl) add[missing[i]] = d.signedUrl; });
      setUrls((u) => ({ ...u, ...add }));
    });
    return () => { cancelled = true; };
  }, [pageItems, urls, farmId, bucket]);

  const selectTab = (key: typeof tab) => { setTab(key); setPage(1); setConfirmDelete(null); };

  const takenIn = (folder: Folder, disease: string | null) =>
    new Set(images.filter((i) => i.folder === folder && (folder !== "defective" || i.disease === disease)).map((i) => i.name.toLowerCase()));

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!files.length || !farmId) return;
    setUploadErrors([]);
    setUploadMessage("");
    if (files.length > MAX_FILES) { setUploadBad(true); setUploadMessage(`Pick at most ${MAX_FILES} files at a time.`); return; }
    const folder = uploadFolder;
    const disease = folder === "defective" && uploadDisease ? uploadDisease : null;
    const dir = `${farmId}/${folder}/${disease ? disease + "/" : ""}`;
    const taken = takenIn(folder, disease);
    const errors: string[] = [];
    setUploading(true); setUploadDone(0); setUploadTotal(files.length);
    let saved = 0;
    for (const f of files) {
      const name = safeName(f.name, f.type);
      if (!isImage(name) || (f.type && !TYPES[f.type])) errors.push(`"${f.name}" is not a supported image. Use ${EXTENSIONS.join(", ")}.`);
      else if (f.size > MAX_FILE_BYTES) errors.push(`${f.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
      else {
        let ok = false;
        for (let attempt = 0; attempt < 5 && !ok; attempt++) {
          const target = unique(taken, name);
          taken.add(target.toLowerCase());
          const { error } = await bucket().upload(dir + target, f, { contentType: f.type || undefined, upsert: false });
          if (!error) { ok = true; saved++; break; }
          if (!/exist|duplicate/i.test(error.message)) { errors.push(`${f.name}: ${error.message}`); break; }
        }
      }
      setUploadDone((n) => n + 1);
    }
    setUploadErrors(errors);
    setUploading(false);
    setUploadBad(saved === 0);
    setUploadMessage(saved === 0 ? "No images were added." : `Added ${saved} image${saved === 1 ? "" : "s"} to ${folder}${disease ? "/" + disease : ""}.`);
    setTab(folder); setPage(1);
    reload();
  };

  /** Keeps any detection that uses this photo pointing at its new place (or at nothing, after a delete). */
  const photoMoved = (from: string, to: string | null) =>
    fetch("/api/farm/photo-moved", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from, to }) })
      .catch(() => undefined);

  const move = async (img: DatasetImage, folder: Folder) => {
    if (!farmId) return;
    if (img.folder === folder && img.disease === null) return;
    const target = unique(takenIn(folder, null), img.name);
    const from = `${farmId}/${img.path}`, to = `${farmId}/${folder}/${target}`;
    const { error } = await bucket().move(from, to);
    if (!error) await photoMoved(from, to);
    if (error) { setActionBad(true); setActionMessage("Could not move it: " + error.message); }
    else { setActionBad(false); setActionMessage(`Moved ${img.name} to ${pretty(folder).toLowerCase()}.`); }
    reload();
  };

  const remove = async (img: DatasetImage) => {
    if (!farmId) return;
    const { error } = await bucket().remove([`${farmId}/${img.path}`]);
    if (!error) await photoMoved(`${farmId}/${img.path}`, null);
    if (error) { setActionBad(true); setActionMessage("Could not delete it: " + error.message); }
    else { setActionBad(false); setActionMessage(`Deleted ${img.name}.`); }
    setConfirmDelete(null);
    reload();
  };

  const keyOn = !!farm?.rover_key_hint;

  return (
    <>
      <title>Datasets · HydroRover AI</title>

      <div className="page-heading">
        <div><div className="eyebrow">INSIGHTS / DATASETS</div><h1>Datasets</h1><p>Raw lettuce photos for testing and training. They are kept in your farm&apos;s private photo storage.</p></div>
        <button className="btn btn-outline" onClick={reload} title="Pick up photos added by the rover or over the API"><Icon name="refresh" size={14} /> Refresh</button>
      </div>

      <div className="stats-grid">
        <StatCard title="Raw · not sorted" value={String(summary.raw)} icon="◌" foot="raw/" />
        <StatCard title="Healthy" value={String(summary.healthy)} icon="✓" foot="healthy/" />
        <StatCard title="Defective" value={String(summary.defective)} icon="!" foot="defective/" />
        <StatCard title="Total size" value={size(summary.totalBytes)} icon="▤" foot={`${summary.total} image${summary.total === 1 ? "" : "s"}`} />
      </div>

      <div className="content-grid ds-top">
        <section className="panel">
          <div className="section-head"><div><h3>Add images</h3><p>JPG, PNG or WebP · up to {MAX_FILE_BYTES / 1024 / 1024} MB each · many at once</p></div></div>
          <div className="ds-target">
            <label><span>Put them in</span>
              <select className="form-control" id="ds-folder" value={uploadFolder} onChange={(e) => setUploadFolder(e.target.value as Folder)}>
                <option value="raw">Raw · sort later</option>
                <option value="healthy">Healthy</option>
                <option value="defective">Defective</option>
              </select>
            </label>
            {uploadFolder === "defective" && (
              <label><span>Defect (optional)</span>
                <select className="form-control" value={uploadDisease} onChange={(e) => setUploadDisease(e.target.value)}>
                  <option value="">Not specified</option>
                  {DISEASES.map((d) => <option key={d} value={d}>{pretty(d)}</option>)}
                </select>
              </label>
            )}
          </div>
          <label className={`ds-drop ${uploading ? "busy" : ""}`}>
            <input type="file" id="ds-input" multiple accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" disabled={uploading || !farmId} onChange={upload} />
            <Lettuce width={74} height={58} />
            {uploading ? (
              <>
                <b>Uploading {uploadDone} of {uploadTotal}…</b>
                <div className="progress-track"><div className="progress-fill" style={{ width: `${uploadTotal === 0 ? 0 : Math.floor(uploadDone * 100 / uploadTotal)}%` }}></div></div>
              </>
            ) : (
              <>
                <b>Drop lettuce photos here</b>
                <small>or click to choose files</small>
              </>
            )}
          </label>
          {uploadMessage && <p className={`ds-msg ${uploadBad ? "bad" : ""}`}>{uploadMessage}</p>}
          {uploadErrors.slice(0, 5).map((e, i) => <p key={i} className="ds-msg bad">✕ {e}</p>)}
        </section>

        <section className="panel dev-panel">
          <div className="section-head"><div><h3>For developers</h3><p>Add datasets without the dashboard</p></div><span className={`result-pill ${keyOn ? "healthy" : "sick"}`}>{keyOn ? "ROVER KEY ON" : "NO ROVER KEY"}</span></div>
          <ol className="dev-steps">
            <li><b>Upload over HTTP</b><span>Multipart form, field name <code>files</code>, with the rover key from Settings. Add <code>?disease=&lt;defect&gt;</code> for <code>defective</code>:</span>
              <pre>{`curl -F "files=@leaf1.jpg" -F "files=@leaf2.jpg" -H "X-Api-Key: <rover key>" ${origin}/api/datasets/raw`}</pre></li>
            <li><b>Where they are kept</b><span>Private storage bucket <code>{BUCKET}</code>, in <code>raw</code>, <code>healthy</code> or <code>defective/&lt;defect&gt;</code> under your farm&apos;s folder. Press Refresh to see new ones.</span>
              {farmId && <code className="dev-path" title="Your farm's folder">{BUCKET}/{farmId}/</code>}</li>
            <li><b>Rover photos</b><span>Photos the rover sends with <code>POST /api/detections/upload</code> land in <code>raw</code>.</span></li>
            <li><b>Send AI results</b><span><code>POST /api/detections</code> (JSON) adds a detection to the gallery. See the README.</span></li>
          </ol>
        </section>
      </div>

      <section className="panel">
        <div className="section-head ds-head">
          <div className="ds-tabs" role="tablist">
            {tabs.map(([key, label, count]) => (
              <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "on" : ""} onClick={() => selectTab(key)}>{label} <em>{count}</em></button>
            ))}
          </div>
          <input className="form-control ds-search" placeholder="Search file names…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>

        {filtered.length === 0 ? (
          <div className="ds-empty">
            <Lettuce width={110} height={86} />
            <h3>{summary.total === 0 ? "No images yet" : "Nothing matches"}</h3>
            <p>{summary.total === 0 ? "There are no photos yet. Upload raw photos above, or let the rover send them, then press Refresh." : "Try another tab or clear the search."}</p>
          </div>
        ) : (
          <>
            <div className="ds-grid">
              {pageItems.map((img) => (
                <figure className={`ds-card ${img.folder}`} key={img.path}>
                  <a href={urls[img.path]} target="_blank" rel="noopener" className="ds-thumb" title="Open full size">
                    {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link from private storage */}
                    {urls[img.path] && <img src={urls[img.path]} alt={img.name} loading="lazy" />}
                  </a>
                  <figcaption>
                    <b title={img.path}>{img.name}</b>
                    <small>{size(img.bytes)} · {Ui.localTime(img.modified, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}</small>
                    <span className={`ds-label ${img.folder}`}>{img.folder === "defective" && img.disease ? pretty(img.disease) : pretty(img.folder)}</span>
                  </figcaption>
                  <div className="ds-actions">
                    {confirmDelete === img.path ? (
                      <>
                        <button className="danger" onClick={() => remove(img)}>Delete file</button>
                        <button onClick={() => setConfirmDelete(null)}>Keep</button>
                      </>
                    ) : (
                      <>
                        {img.folder !== "healthy" && <button className="ok" onClick={() => move(img, "healthy")} title="Move to healthy">✓ Healthy</button>}
                        {img.folder !== "defective" && <button className="warn" onClick={() => move(img, "defective")} title="Move to defective">! Defective</button>}
                        {img.folder !== "raw" && <button onClick={() => move(img, "raw")} title="Move back to raw">↺ Raw</button>}
                        <button className="icon" onClick={() => setConfirmDelete(img.path)} title="Delete"><Icon name="trash" size={13} /></button>
                      </>
                    )}
                  </div>
                </figure>
              ))}
            </div>
            <Pager page={current} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} />
          </>
        )}
        {actionMessage && <p className={`ds-msg ${actionBad ? "bad" : ""}`}>{actionMessage}</p>}
      </section>
    </>
  );
}

/** Page buttons (port of the old Pager component). */
function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const set = new Set<number>([1, pages]);
  for (let p = page - 1; p <= page + 1; p++) if (p >= 1 && p <= pages) set.add(p);
  const nums: number[] = [];
  let prev = 0;
  for (const p of [...set].sort((a, b) => a - b)) {
    if (prev !== 0 && p - prev > 1) nums.push(0);
    nums.push(p);
    prev = p;
  }
  return (
    <div className="pagination">
      <button className="btn btn-outline" disabled={page <= 1} onClick={() => onPage(page - 1)}><Icon name="chevron-left" size={14} /> Prev</button>
      {nums.map((p, i) => p === 0
        ? <span key={`gap-${i}`} className="muted">…</span>
        : <button key={p} className={`page-num ${p === page ? "on" : ""}`} onClick={() => onPage(p)}>{p}</button>)}
      <button className="btn btn-outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next <Icon name="chevron-right" size={14} /></button>
    </div>
  );
}
