"use client";
// Rover location & setup: the farm map wizard (pin from the owner's shared location, the rover's loop, the
// lettuce stops), the scan route setup, power/sensors and the navigation log. The map itself is /js/farm.js.
import { useCallback, useEffect, useRef, useState } from "react";
import { HydroScene } from "@/components/HydroScene";
import { Icon } from "@/components/Icon";
import { StatCard } from "@/components/StatCard";
import { useLive } from "@/components/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import * as Ui from "@/lib/ui";
import { MAX_LOOP_POINTS, MAX_STOPS, type Farm, type GeoPoint, type PlaceAddress, type PlaceCheck, type PlanStop, type Side } from "@/lib/types";
import { RoutePanel } from "./route-setup";
import { StatusPanels } from "./status";
import { apiError, C, delay, errText, f1, hms, loadScript, postJson, round6, SIDES, sideLabel } from "./shared";

type Fn = (...a: unknown[]) => unknown;
type HydroFarm = Record<string, Fn>;
const hf = () => (window as unknown as { hydroFarm?: HydroFarm }).hydroFarm;
const LEAFLET = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";

/** Wizard state. Kept in a ref too, so the async steps (like the old page's fields) always read the latest values. */
interface W {
  step: number; // 0 = overview, 1 = location, 2 = rover loop, 3 = lettuce stops
  mapReady: boolean;
  consentLocal: string | null;
  showConsent: boolean; checkBusy: boolean; placeConfirmed: boolean;
  sharedAcc: number | null; // accuracy (m) of the location the owner shared this visit; the pin comes only from it
  placeCheck: PlaceCheck | null;
  locating: boolean; saving: boolean; saveBad: boolean; liveMe: boolean; globeOn: boolean; addrBusy: boolean;
  pinLat: number | null; pinLng: number | null;
  pinName: string; saveMsg: string; mapHint: string; addrError: string;
  addr: PlaceAddress | null;
  savedLoop: GeoPoint[]; savedStops: PlanStop[];
  loopPts: GeoPoint[]; stopsList: PlanStop[];
  loopLen: number; planDone: boolean; defaultSide: Side;
}
const W0: W = {
  step: 0, mapReady: false, consentLocal: null, showConsent: false, checkBusy: false, placeConfirmed: false, sharedAcc: null, placeCheck: null,
  locating: false, saving: false, saveBad: false, liveMe: false, globeOn: false, addrBusy: false, pinLat: null, pinLng: null,
  pinName: "", saveMsg: "", mapHint: "", addrError: "", addr: null, savedLoop: [], savedStops: [], loopPts: [], stopsList: [],
  loopLen: 0, planDone: false, defaultSide: "Both",
};

const locSetOf = (f: Farm | null) => f?.latitude != null && f?.longitude != null;
const loopJson = (l: GeoPoint[]) => JSON.stringify(l.map((p) => ({ lat: p.lat, lng: p.lng })));
const stopsJson = (s: PlanStop[]) => JSON.stringify(s.map((x, i) => ({ n: i + 1, lat: x.lat, lng: x.lng, side: x.side, alongM: Number(x.alongM) || 0 })));
const planDirtyOf = (w: W) => loopJson(w.savedLoop) !== loopJson(w.loopPts) || stopsJson(w.savedStops) !== stopsJson(w.stopsList);
const pinValidOf = (w: W) => w.pinLat != null && w.pinLng != null && w.pinLat >= -90 && w.pinLat <= 90 && w.pinLng >= -180 && w.pinLng <= 180;
/** The farm pin can be saved only on a real place: verified, or unclear and confirmed by the owner. */
const placeOkOf = (w: W) => !w.checkBusy && w.placeCheck != null && (w.placeCheck.status === "ok" || ((w.placeCheck.status === "warn" || w.placeCheck.status === "unknown") && w.placeConfirmed));
const planOf = (f: Farm): Partial<W> => {
  const loop = f.loop ?? [], stops = f.stops ?? [];
  const hasAddr = !!(f.country || f.region || f.province || f.city || f.barangay);
  return {
    savedLoop: loop, savedStops: stops, loopPts: loop, stopsList: stops, planDone: !!f.plan_done && stops.length > 0,
    addr: hasAddr ? { country: f.country, region: f.region, province: f.province, city: f.city, barangay: f.barangay } : null,
  };
};
const addressLine = (a: PlaceAddress | null) => {
  if (!a) return "Place name not looked up";
  return [a.barangay, a.city, a.province, a.region, a.country].filter((x) => x?.trim()).join(", ") || "No place name found";
};

function AddressTable({ a, busy }: { a: PlaceAddress | null; busy: boolean }) {
  const rows: [string, string | undefined][] = [["Country", a?.country], ["Region", a?.region], ["Province", a?.province], ["City / municipality", a?.city], ["Barangay", a?.barangay]];
  return (
    <div className="addr-table">
      {rows.map(([label, value]) => <div key={label}><span>{label}</span><b>{busy ? "Looking up…" : !value?.trim() ? "—" : value}</b></div>)}
      <small>Place names from OpenStreetMap. They can be approximate.</small>
    </div>
  );
}

export default function Monitoring() {
  const { ready, user, profile, farm, rover: S, reloadFarm, reloadProfile } = useLive();
  const [w, setW] = useState<W>(W0);
  const wRef = useRef<W>(W0);
  const set = useCallback((patch: Partial<W>) => { wRef.current = { ...wRef.current, ...patch }; setW(wRef.current); }, []);
  const cur = () => wRef.current;
  const farmRef = useRef<Farm | null>(farm);
  const profileRef = useRef(profile);
  const checkVersion = useRef(0);
  const last = useRef({ lat: 0, lng: 0, fix: false });
  const [routeKey, setRouteKey] = useState(0);
  const [routeSeed, setRouteSeed] = useState<Farm | null>(null);

  useEffect(() => { farmRef.current = farm; }, [farm]);
  useEffect(() => { profileRef.current = profile; }, [profile]);

  /** The rover's own GPS position is shown only while it is connected and reports a fix. */
  const fix = S.connected && S.hasGpsFix && (S.latitude !== 0 || S.longitude !== 0);
  const consent = w.consentLocal ?? profile?.location_consent ?? "";
  const accepted = consent === "Accepted";
  const locSet = locSetOf(farm);
  const farmPlace = farm ? Ui.farmPlace(farm) : "";
  const farmTitle = farm?.name?.trim() ? farm.name : farmPlace.trim() ? farmPlace : "Farm";
  const pinValid = pinValidOf(w), placeOk = placeOkOf(w), planDirty = planDirtyOf(w);
  const lettuceChecks = w.stopsList.reduce((a, s) => a + (s.side === "Both" ? 2 : 1), 0);
  const consentText = consent === "Accepted" ? "Shared" : consent === "Declined" ? "Not shared" : "Not asked yet";
  const checkTitle = w.placeCheck?.status === "ok" ? "Real place." : w.placeCheck?.status === "warn" ? "Check this spot." : w.placeCheck?.status === "bad" ? "Not a place." : "Couldn't check.";
  const steps: [number, string, boolean][] = [[1, "Farm location", locSet], [2, "Rover loop", w.savedLoop.length >= 2], [3, "Lettuce stops", w.planDone]];
  const headerText = w.step === 1 ? "Step 1 of 3 · share your location while you're at the farm: the pin goes exactly there."
    : w.step === 2 ? `Step 2 of 3 · draw the loop the rover drives (up to ${MAX_LOOP_POINTS} points).`
      : w.step === 3 ? "Step 3 of 3 · pin every lettuce stop on the loop, then press Done."
        : locSet ? `${farmTitle} · ${C(farm!.latitude!)}, ${C(farm!.longitude!)}` : "No farm location yet";
  const globeTip = !accepted ? "Touring the world · share your location to pin your farm" : w.locating ? "Finding you…" : "Press \"Pin my farm here\" to use your location";

  // ───────────── helpers that read the latest state ─────────────
  const isAccepted = () => (cur().consentLocal ?? profileRef.current?.location_consent ?? "") === "Accepted";
  const locSetNow = () => locSetOf(farmRef.current);

  async function map(fn: string, ...args: unknown[]) {
    if (!cur().mapReady) return;
    try { await hf()?.[fn]?.(...args); } catch { /* map call failed; the page keeps working */ }
  }

  function openConsent() { if (!isAccepted()) set({ showConsent: true }); }

  async function goStep(n: number) {
    set({ step: n, mapHint: "", saveMsg: "" });
    if (n !== 1) await hideGlobe();
    switch (n) {
      case 1: {
        openConsent();
        const f = farmRef.current;
        if (locSetNow() && cur().pinLat == null) set({ pinLat: round6(f!.latitude!), pinLng: round6(f!.longitude!), pinName: f!.name ?? "" });
        await map("setMode", "pin");
        const s = cur();
        if (!locSetNow() && s.pinLat == null) {
          await showGlobe();
          if (isAccepted()) await findMe();
        } else if (s.pinLat != null && s.placeCheck == null && !s.checkBusy) await lookupPin();
        break;
      }
      case 2: await map("setMode", "loop"); break;
      case 3: await map("setDefaultSide", cur().defaultSide); await map("setMode", "stops"); break;
      default: await map("setMode", "view"); break;
    }
  }

  function stepClicked(n: number) {
    const s = cur();
    if (n === s.step || (n === 2 && !locSetNow()) || (n === 3 && s.loopPts.length < 2)) return;
    void goStep(n);
  }

  async function editStopsFromRoute() {
    await goStep(3);
    document.getElementById("farm-setup")?.scrollIntoView({ behavior: "smooth" });
  }

  // location sharing agreement
  async function setConsent(accept: boolean) {
    const value = accept ? "Accepted" : "Declined";
    if (!user) return;
    const { error } = await supabaseBrowser().from("profiles").update({ location_consent: value, location_consent_at: new Date().toISOString() }).eq("id", user.id);
    // Not saved: keep the popup open, so the answer is never assumed.
    if (error) { set({ saveMsg: "Could not save your answer. Check the connection and try again." }); return; }
    set({ consentLocal: value, showConsent: false });
    void reloadProfile();
    const s = cur();
    if (accept && s.step === 1) await findMe();
    if (!accept && s.step === 1 && cur().pinLat == null) await showGlobe();
    else if (cur().liveMe) { set({ liveMe: false }); await map("watchMe", false); }
  }

  async function toggleLive(on: boolean) {
    set({ liveMe: on });
    await map("watchMe", on && isAccepted());
  }

  async function findMe() {
    if (!isAccepted()) { openConsent(); return; }
    if (!cur().mapReady) return;
    set({ locating: true, mapHint: "" });
    try {
      const p = (await hf()!.locate()) as [number, number, number];
      if (cur().globeOn) {
        await map("globeTo", p[0], p[1]);
        await delay(1800); // let the globe fly to them before switching to the map
        await hideGlobe();
      }
      set({ sharedAcc: p[2], pinLat: round6(p[0]), pinLng: round6(p[1]), addr: null, addrError: "" });
      await map("setShared", p[0], p[1], p[2]);
      await map("setPin", p[0], p[1], true);
      await map("setMode", "pin");
      set({ locating: false });
      await lookupPin();
    } catch (e) { set({ mapHint: errText(e) }); }
    finally { set({ locating: false }); }
  }

  // globe
  async function showGlobe() {
    if (!cur().mapReady) return;
    set({ globeOn: true });
    let on = false;
    try { on = !!(await hf()?.showGlobe("farm-globe")); } catch { on = false; }
    set({ globeOn: on });
    if (!on) set({ mapHint: "The globe could not load. You can still share your location to pin your farm." });
  }

  async function hideGlobe() {
    if (!cur().globeOn) return;
    set({ globeOn: false });
    await map("hideGlobe");
  }

  async function lookupPin() {
    const s = cur();
    if (!pinValidOf(s)) return;
    set({ addrBusy: true, checkBusy: true, addrError: "", placeCheck: null, placeConfirmed: false });
    const lat = s.pinLat!, lng = s.pinLng!;
    const v = ++checkVersion.current;
    let c: PlaceCheck;
    try {
      const h = hf();
      if (!h) throw new Error("map script unavailable");
      c = (await h.checkPlace(lat, lng)) as PlaceCheck;
    } catch { c = { status: "unknown", reason: "The map service didn't answer, so this spot couldn't be checked.", address: null, nearby: 0 }; }
    const n = cur();
    if (v !== checkVersion.current || n.pinLat !== lat || n.pinLng !== lng) return;
    set({ placeCheck: c, addr: c.address ?? n.addr, addrBusy: false, checkBusy: false });
  }

  async function saveLocation() {
    const s = cur();
    if (!pinValidOf(s) || !placeOkOf(s)) return;
    set({ saving: true, saveMsg: "" });
    try {
      const a = s.addr;
      const r = await postJson<Farm>("/api/farm/map", {
        pin: { latitude: s.pinLat, longitude: s.pinLng },
        address: { country: a?.country ?? "", region: a?.region ?? "", province: a?.province ?? "", city: a?.city ?? "", barangay: a?.barangay ?? "" },
        name: (s.pinName ?? "").trim(),
      });
      if (!r.ok || !r.farm) throw new Error(apiError(r));
      farmRef.current = r.farm;
      await reloadFarm();
      await map("setPin", s.pinLat, s.pinLng, false);
      await goStep(2);
      set({ saveMsg: "Location saved.", saveBad: false });
    } catch (e) { set({ saveMsg: "Could not save: " + errText(e), saveBad: true }); }
    finally { set({ saving: false }); }
  }

  async function savePlan(done: boolean): Promise<boolean> {
    set({ saving: true, saveMsg: "" });
    try {
      const s = cur();
      const planDone = done && s.stopsList.length > 0 && s.loopPts.length >= 2;
      const r = await postJson<Farm>("/api/farm/map", { loop: s.loopPts, stops: s.stopsList, planDone });
      if (!r.ok || !r.farm) throw new Error(apiError(r));
      let f = r.farm;
      if (planDone) {
        const stationCount = Math.min(MAX_STOPS, Math.max(1, s.stopsList.length));
        const r2 = await postJson("/api/farm/settings", { station_count: stationCount });
        if (!r2.ok) throw new Error(apiError(r2));
        f = { ...f, station_count: stationCount };
        setRouteSeed(f); setRouteKey((k) => k + 1);
      }
      farmRef.current = f;
      void reloadFarm();
      set(planOf(f));
      return true;
    } catch (e) { set({ saveMsg: "Could not save: " + errText(e), saveBad: true }); return false; }
    finally { set({ saving: false }); }
  }

  async function saveLoop() {
    // Changing the loop or the stops makes the plan a draft again until Done is pressed.
    const keepDone = cur().planDone && !planDirtyOf(cur());
    if (await savePlan(keepDone)) { await goStep(3); set({ saveMsg: keepDone ? "Loop saved." : "Loop saved. Now pin the lettuce stops.", saveBad: false }); }
  }

  async function saveDraft() {
    if (await savePlan(false)) set({ saveMsg: `Draft saved at ${hms(new Date())}. Press Done when every stop is plotted.`, saveBad: false });
  }

  async function donePlotting() {
    if (await savePlan(true)) { await goStep(0); set({ saveMsg: `All ${cur().stopsList.length} stops plotted and sent to the rover.`, saveBad: false }); }
  }

  async function discardPlan() {
    const { data } = await supabaseBrowser().from("farms").select("*").maybeSingle();
    const f = (data as Farm | null) ?? farmRef.current;
    if (!f) return;
    set(planOf(f));
    await map("load", cur().loopPts, cur().stopsList);
    set({ saveMsg: "Changes discarded.", saveBad: false });
  }

  async function setDefaultSide(side: Side) {
    set({ defaultSide: side });
    await map("setDefaultSide", side);
  }

  // Calls from farm.js (it talks to the page as if it were the old .NET object).
  const handlers = useRef<Record<string, Fn>>({});
  useEffect(() => {
    handlers.current = {
      OnPinMoved: async (lat, lng) => {
        set({ pinLat: round6(lat as number), pinLng: round6(lng as number), saveMsg: "" });
        await lookupPin();
      },
      OnLoopChanged: (points, lengthM) => set({ loopPts: points as GeoPoint[], loopLen: lengthM as number, saveMsg: "" }),
      OnStopsChanged: (stops) => set({ stopsList: stops as PlanStop[], saveMsg: "" }),
      OnMapHint: (text) => set({ mapHint: String(text ?? "") }),
    };
  });

  // First visit: load the plan, the GPS trail and the map scripts, start the map, then ask for location sharing.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false, started = false;
    (async () => {
      const f = farmRef.current;
      if (f) {
        set({ ...planOf(f), ...(locSetOf(f) ? { pinLat: round6(f.latitude!), pinLng: round6(f.longitude!), pinName: f.name ?? "" } : {}) });
      }
      let trail: number[][] = [];
      if (f) {
        const { data } = await supabaseBrowser().from("gps_readings").select("latitude,longitude").eq("farm_id", f.id).order("recorded_at", { ascending: false }).limit(60);
        trail = ((data as { latitude: number; longitude: number }[] | null) ?? []).reverse().map((r) => [r.latitude, r.longitude]);
      }
      try { await loadScript(LEAFLET, () => !!(window as unknown as { L?: unknown }).L); } catch { /* farm.js shows "Map library unavailable" */ }
      try { await loadScript("/js/farm.js", () => !!hf()); } catch { /* map script unavailable; telemetry cards still update */ }
      if (cancelled) return;
      const s = S; // rover state at first render of the map
      const hasFix = s.connected && s.hasGpsFix && (s.latitude !== 0 || s.longitude !== 0);
      if (hasFix) trail.push([s.latitude, s.longitude]);
      const dotnet = { invokeMethodAsync: (name: string, ...args: unknown[]) => { void handlers.current[name]?.(...args); return Promise.resolve(); } };
      let ok = false;
      try {
        const w0 = cur();
        ok = !!hf()?.init("farm-map", {
          hasFix, lat: s.latitude, lng: s.longitude, trail,
          farm: locSetOf(f) ? [f!.latitude, f!.longitude] : null,
          loop: w0.loopPts, stops: w0.stopsList,
        }, dotnet);
        started = !!hf();
      } catch { ok = false; }
      last.current = { lat: s.latitude, lng: s.longitude, fix: hasFix };
      set({ mapReady: ok });
      if (ok) { try { set({ loopLen: Number(hf()!.length()) || 0 }); } catch { /* ignore */ } }
      openConsent(); // asked on every visit until they agree
      if (!locSetOf(farmRef.current)) await goStep(1);
    })();
    return () => {
      cancelled = true;
      if (started || wRef.current.mapReady) { try { hf()?.dispose(); } catch { /* ignore */ } }
      wRef.current = { ...wRef.current, mapReady: false, globeOn: false };
    };
    // Runs once when the live data is ready (like the old page's first render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // Live rover marker.
  useEffect(() => {
    if (!w.mapReady) return;
    const l = last.current;
    if (S.latitude !== l.lat || S.longitude !== l.lng || fix !== l.fix) {
      last.current = { lat: S.latitude, lng: S.longitude, fix };
      void hf()?.update(S.latitude, S.longitude, fix);
    }
  }, [w.mapReady, S.latitude, S.longitude, fix]);

  return (
    <>
      <title>Rover location & setup · HydroRover AI</title>

      <div className="page-heading">
        <div><div className="eyebrow">ROVER / LOCATION & SETUP</div><h1>Rover location & setup</h1><p>Find your farm, draw the loop the rover drives, and pin every lettuce stop on it.</p></div>
        <span className="live-label"><i></i> TELEMETRY LIVE · {S.lastSeenUtc ? hms(new Date(S.lastSeenUtc)) : "—"}</span>
      </div>

      <div className="stats-grid">
        <StatCard title="Latitude" value={fix ? S.latitude.toFixed(6) : "—"} icon="⌖" foot={fix ? "From the rover's GPS" : S.connected ? "Rover has no GPS fix" : "Rover offline"} />
        <StatCard title="Longitude" value={fix ? S.longitude.toFixed(6) : "—"} icon="⌖" foot={fix ? "From the rover's GPS" : S.connected ? "Rover has no GPS fix" : "Rover offline"} />
        <StatCard title="Farm location" value={locSet ? "Pinned" : "Not set"} icon="◎" foot={locSet ? farmTitle : "Set it up on the farm map below"} />
        <StatCard title="Speed · heading" value={Ui.speed(S)} icon="➤" foot={S.connected ? `Heading ${Ui.heading(S)} · ${Ui.statusText(S)}` : `Offline · ${Ui.lastSeen(S)}`} />
      </div>

      <div className="scene-banner">
        <div className="scene-copy">
          <small>HOW A SCAN WORKS</small>
          <b>Drive, stop, look left and right</b>
          <span>The rover follows its loop. At every lettuce stop it halts, turns its camera neck to the side you chose, and the AI checks the plant before it moves on.</span>
        </div>
        <HydroScene sun={false} />
      </div>

      <section className="panel farm-setup" id="farm-setup">
        <div className="section-head">
          <div><h3>Farm map</h3><p>{headerText}</p></div>
          {w.step === 0 && (
            <div className="button-row">
              <button className="btn btn-primary slim-btn" id="edit-location-btn" onClick={() => void goStep(1)}><Icon name="pin" size={14} /> {locSet ? "Edit location" : "Set farm location"}</button>
              <button className="btn btn-outline slim-btn" id="edit-loop-btn" onClick={() => void goStep(2)} disabled={!locSet}>Edit rover loop</button>
              <button className="btn btn-outline slim-btn" id="edit-stops-btn" onClick={() => void goStep(3)} disabled={w.loopPts.length < 2}>Edit lettuce stops</button>
              <button className="btn btn-outline slim-btn" onClick={() => void map("focus", fix ? "rover" : "all")}><Icon name="crosshair" size={14} /> {fix ? "Follow rover" : "Show all"}</button>
            </div>
          )}
        </div>

        <ol className="farm-steps">
          {steps.map(([n, label, done]) => (
            <li key={n} className={`${w.step === n ? "now" : ""} ${done ? "done" : ""}`} onClick={() => stepClicked(n)}><span>{done && w.step !== n ? "✓" : String(n)}</span>{label}</li>
          ))}
        </ol>

        <div className="farm-body">
          <div className="farm-map-wrap">
            <div id="farm-map" className="map-panel tall"></div>
            <div id="farm-globe" className="farm-globe">
              <div className="globe-tip">{globeTip}</div>
              {!accepted && <button type="button" className="btn btn-primary slim-btn globe-share" id="globe-share" onClick={openConsent}><Icon name="crosshair" size={14} /> Share my location</button>}
            </div>
          </div>

          <aside className="farm-side">
            {w.mapHint && <p className="pin-note warn" id="map-hint">{w.mapHint}</p>}

            {w.step === 0 ? (
              <>
                <div className="farm-summary">
                  <div><small>FARM</small><b>{locSet ? farmTitle : "Not set yet"}</b><span>{locSet ? addressLine(w.addr) : "Step 1 · share your location at the farm"}</span></div>
                  <div><small>ROVER LOOP</small><b>{w.loopPts.length} / {MAX_LOOP_POINTS} points</b><span>{w.loopPts.length >= 2 ? `${f1(w.loopLen)} m ${w.loopPts.length >= 3 ? "around" : "long"}` : "Step 2 · draw where the rover drives"}</span></div>
                  <div><small>LETTUCE STOPS</small><b>{w.stopsList.length}</b><span>{w.planDone ? "Done · sent to the rover" : w.stopsList.length > 0 ? "Draft · press Done in step 3" : "Step 3 · pin each lettuce stop"}</span></div>
                  <div><small>LOCATION SHARING</small><b>{consentText}</b><span><button type="button" className="link-btn" onClick={() => void goStep(1)}>Change</button></span></div>
                </div>
                <p className="panel-sub">The map is the plan. On the floor the rover still follows its guide line and counts the stop markers: stop 1 on this map is the first marker, stop 2 the second, and so on. Its GPS is only accurate to a few metres.</p>
              </>
            ) : w.step === 1 ? (
              <>
                <div className="consent-line">
                  <span>Location sharing: <b className={accepted ? "good-text" : ""}>{consentText}</b></span>
                  {accepted
                    ? <button type="button" className="link-btn" id="consent-toggle" onClick={() => void setConsent(false)}>Stop sharing</button>
                    : <button type="button" className="link-btn" id="consent-toggle" onClick={openConsent}>Read the agreement</button>}
                </div>
                {!accepted ? (
                  <div className="share-needed" id="share-needed">
                    <b>Share your location to pin your farm</b>
                    <p>Your farm is pinned exactly where you are, so open this page while you&apos;re standing at the farm. There&apos;s no search and no suggested place: the rover needs the real spot.</p>
                    <button type="button" className="btn btn-primary slim-btn" onClick={openConsent}><Icon name="crosshair" size={14} /> Share my location</button>
                  </div>
                ) : (
                  <>
                    <div className="button-row">
                      <button className="btn btn-outline slim-btn" id="find-me" onClick={() => void findMe()} disabled={w.locating}><Icon name="crosshair" size={14} className={w.locating ? "spin" : ""} /> {w.locating ? "Finding you…" : w.sharedAcc == null ? "Pin my farm here" : "Use my location again"}</button>
                      <label className="switch-line tight"><span className="switch"><input type="checkbox" checked={w.liveMe} onChange={(e) => void toggleLive(e.target.checked)} /><span></span></span><span>Show me live</span></label>
                    </div>
                    {w.sharedAcc != null && (
                      <p className="pin-note" id="shared-note">Pinned at your shared location, accurate to about {Math.round(w.sharedAcc)} m. Drag the pin up to {Math.round(Math.min(300, Math.max(50, w.sharedAcc)))} m to put it exactly on the farm.</p>
                    )}
                  </>
                )}
                {w.pinLat != null && (
                  <div className="pinned-card">
                    <small>FARM PIN</small>
                    <AddressTable a={w.addr} busy={w.addrBusy} />
                    {w.addrError && <p className="pin-note bad">{w.addrError}</p>}
                    {w.checkBusy ? <p className="place-check busy" id="place-check">Checking that this place is real…</p>
                      : w.placeCheck != null && (
                        <>
                          <p className={`place-check ${w.placeCheck.status}`} id="place-check"><b>{checkTitle}</b> {w.placeCheck.reason}</p>
                          {(w.placeCheck.status === "warn" || w.placeCheck.status === "unknown") && (
                            <label className="check-line" id="place-confirm"><input type="checkbox" checked={w.placeConfirmed} onChange={(e) => set({ placeConfirmed: e.target.checked })} /> I checked the satellite view. My farm is really at this spot.</label>
                          )}
                        </>
                      )}
                  </div>
                )}

                <div className="pin-fields">
                  <label><span>Farm name (optional)</span><input className="form-control" id="pin-name" value={w.pinName} onChange={(e) => set({ pinName: e.target.value })} placeholder="e.g. Greenhouse 1" maxLength={60} /></label>
                  {w.pinLat != null && <div className="coords-line"><span>Farm pin</span><b className="coords" id="pin-coords">{C(w.pinLat)}, {C(w.pinLng!)}</b></div>}
                </div>

                <div className="side-actions">
                  <span className="grow"></span>
                  {locSet && <button type="button" className="btn btn-outline slim-btn" onClick={() => void goStep(0)}>Cancel</button>}
                  <button type="button" className="btn btn-primary slim-btn" id="save-location-btn" onClick={() => void saveLocation()} disabled={!pinValid || w.saving || !placeOk || w.sharedAcc == null}>{w.saving ? "Saving…" : "Save location & continue"}</button>
                </div>
              </>
            ) : w.step === 2 ? (
              <>
                <p className="step-lead"><b>Draw the rover&apos;s loop.</b> Click up to {MAX_LOOP_POINTS} points on the map, in the order the rover drives. With 3 or more points it drives back to point 1 and keeps circling. Drag a point to adjust it.</p>
                <ol className="pt-list">
                  {w.loopPts.map((p, k) => (
                    <li key={k}><span className="pt-num">{k + 1}</span><span className="coords">{C(p.lat)}, {C(p.lng)}</span><button type="button" className="link-btn danger" title="Remove point" onClick={() => void map("removeLoopPoint", k)}>Remove</button></li>
                  ))}
                  {Array.from({ length: Math.max(0, MAX_LOOP_POINTS - w.loopPts.length) }, (_, j) => w.loopPts.length + j).map((i) => (
                    <li key={i} className="empty"><span className="pt-num">{i + 1}</span><span>{i === w.loopPts.length ? "Click the map to add" : "—"}</span></li>
                  ))}
                </ol>
                <p className="muted">{w.loopPts.length} of {MAX_LOOP_POINTS} points{w.loopPts.length >= 2 ? ` · ${f1(w.loopLen)} m` : ""}{w.stopsList.length > 0 ? ` · ${w.stopsList.length} stops move with the line` : ""}</p>
                <div className="side-actions">
                  <button type="button" className="btn btn-outline slim-btn" onClick={() => void goStep(1)}>Back</button>
                  <button type="button" className="btn btn-outline slim-btn" onClick={() => void map("clearLoop")} disabled={w.loopPts.length === 0}>Clear</button>
                  {planDirty && <button type="button" className="btn btn-outline slim-btn" onClick={() => void discardPlan()}>Discard changes</button>}
                  <span className="grow"></span>
                  <button type="button" className="btn btn-primary slim-btn" id="save-loop-btn" onClick={() => void saveLoop()} disabled={w.loopPts.length < 2 || w.saving}>{w.saving ? "Saving…" : "Save loop & continue"}</button>
                </div>
              </>
            ) : (
              <>
                <p className="step-lead"><b>Pin each lettuce stop.</b> Click on the green loop line where the rover should stop. Choose which side the camera checks; click a stop on the map to switch it. Add as many as you need.</p>
                <span className="field-label">Side for new stops</span>
                <div className="seg" role="radiogroup" aria-label="Side for new stops">
                  {SIDES.map((side) => (
                    <button key={side} type="button" role="radio" aria-checked={w.defaultSide === side ? "true" : "false"} className={w.defaultSide === side ? "on" : ""} onClick={() => void setDefaultSide(side)}>{sideLabel(side)}</button>
                  ))}
                </div>
                <div className="stop-list" id="stop-list">
                  {w.stopsList.length === 0 && <p className="muted">No stops yet.</p>}
                  {w.stopsList.map((st, k) => (
                    <div className="stop-row" key={k}>
                      <span className="pt-num stop">{st.n}</span>
                      <span className="coords">{C(st.lat)}, {C(st.lng)}<small>{(Number(st.alongM) || 0).toFixed(1)} m along</small></span>
                      <span className="mini-seg">
                        {SIDES.map((side) => (
                          <button key={side} type="button" className={st.side === side ? "on" : ""} title={side} onClick={() => void map("setStopSide", k, side)}>{side === "Left" ? "◀" : side === "Right" ? "▶" : "◀▶"}</button>
                        ))}
                      </span>
                      <button type="button" className="link-btn danger" title="Remove stop" onClick={() => void map("removeStop", k)}>✕</button>
                    </div>
                  ))}
                </div>
                <p className="muted">{w.stopsList.length} stop{w.stopsList.length === 1 ? "" : "s"} · {lettuceChecks} lettuce checks · {w.planDone && !planDirty ? "Done" : "Draft"}</p>
                <div className="side-actions">
                  <button type="button" className="btn btn-outline slim-btn" onClick={() => void goStep(2)}>Back</button>
                  <button type="button" className="btn btn-outline slim-btn" onClick={() => void saveDraft()} disabled={w.saving || !planDirty}>Save draft</button>
                  {planDirty && <button type="button" className="btn btn-outline slim-btn" onClick={() => void discardPlan()}>Discard changes</button>}
                  <span className="grow"></span>
                  <button type="button" className="btn btn-primary slim-btn" id="done-stops-btn" onClick={() => void donePlotting()} disabled={w.stopsList.length === 0 || w.saving}>{w.saving ? "Saving…" : "Done, all stops plotted"}</button>
                </div>
              </>
            )}
            {w.saveMsg && <p className={`pin-note ${w.saveBad ? "bad" : "ok"}`} id="save-msg">{w.saveMsg}</p>}
          </aside>
        </div>
      </section>

      <RoutePanel key={farm ? `r${routeKey}` : "loading"} seed={routeSeed ?? farm} planDone={w.planDone} stops={w.stopsList}
        loopCount={w.loopPts.length} loopLen={w.loopLen} maxSpeed={farm?.max_speed || 0.6} onEditStops={() => void editStopsFromRoute()} />

      <StatusPanels />

      {w.showConsent && (
        <div className="modal-backdrop consent-pop" id="consent-pop">
          <div className="consent-modal" role="dialog" aria-modal="true" aria-labelledby="consent-title">
            <span className="consent-badge"><Icon name="crosshair" size={22} /></span>
            <h2 id="consent-title">Location sharing agreement</h2>
            <p>HydroRover needs your location to find your farm and guide the rover. Before you agree:</p>
            <ul>
              <li>Your farm is pinned <b>exactly where you are</b> when you share, so share it while you are at the farm. You can then nudge the pin a few metres, and nothing is saved until you press Save.</li>
              <li>Only the farm pin you confirm is saved, not where you are or where you go.</li>
              <li>&quot;Show me live&quot; displays your position on this map while the page is open, and is never saved.</li>
              <li>To show place names (region, city, barangay) and to check the place is real, the point is looked up with OpenStreetMap.</li>
              <li>Your answer is saved to your account. You can stop sharing at any time.</li>
            </ul>
            {consent === "Declined" && <p className="consent-again">You haven&apos;t agreed yet. This will keep coming back until you do.</p>}
            <div className="button-row">
              <button className="btn btn-primary" id="consent-yes" onClick={() => void setConsent(true)}>I agree, share my location</button>
              <button className="btn btn-outline" id="consent-no" onClick={() => void setConsent(false)}>Not now</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
