"use client";
import Link from "next/link";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { Icon } from "@/components/Icon";
import { useLive } from "@/components/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Farm } from "@/lib/types";
import * as Ui from "@/lib/ui";

interface Form {
  name: string;
  default_mode: Farm["default_mode"];
  max_speed: string;
  camera_stream_url: string;
  operator_name: string;
  alert_notifications: boolean;
  critical_only: boolean;
}

const fromFarm = (f: Farm): Form => ({
  name: f.name ?? "",
  default_mode: f.default_mode,
  max_speed: String(f.max_speed),
  camera_stream_url: f.camera_stream_url ?? "",
  operator_name: f.operator_name ?? "",
  alert_notifications: f.alert_notifications,
  critical_only: f.critical_only,
});

// Defaults cover speed, camera and notifications; the farm name, pin and route are kept.
const DEFAULTS: Partial<Form> = { default_mode: "Autonomous", max_speed: "0.6", camera_stream_url: "", operator_name: "", alert_notifications: true, critical_only: false };

const LABELS: Record<string, string> = {
  name: "Farm name", default_mode: "Operation mode", max_speed: "Maximum speed", camera_stream_url: "Camera stream URL",
  operator_name: "Operator name", alert_notifications: "Pop-up alerts", critical_only: "Critical only",
};

const subscribeNever = () => () => {};
const clock = () => new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export default function SettingsPage() {
  const sb = supabaseBrowser();
  const { user, profile, farm, reloadFarm, reloadProfile } = useLive();
  const origin = useSyncExternalStore(subscribeNever, () => window.location.origin, () => "");

  // Only the fields the user changed; everything else shows the saved farm values.
  const [edits, setEdits] = useState<Partial<Form>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveMessage, setSaveMessage] = useState("");
  const [saveOk, setSaveOk] = useState(true);
  const [saving, setSaving] = useState(false);

  const [newKey, setNewKey] = useState<string | null>(null);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyMessage, setKeyMessage] = useState("");
  const [copied, setCopied] = useState(false);

  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const [accountMessage, setAccountMessage] = useState("");
  const [accountOk, setAccountOk] = useState(true);

  if (!farm) {
    return (
      <>
        <title>Settings · HydroRover AI</title>
        <div className="page-heading">
          <div><div className="eyebrow">CONFIGURATION / SYSTEM</div><h1>Settings</h1><p>Configure the rover key, speed, and notifications.</p></div>
        </div>
        <div className="panel skeleton">Loading configuration…</div>
      </>
    );
  }

  const saved = fromFarm(farm);
  const form: Form = { ...saved, ...edits };
  const dirty = (Object.keys(edits) as (keyof Form)[]).some((k) => edits[k] !== saved[k]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setEdits((e) => ({ ...e, [k]: v }));
    setErrors((e) => { if (!(k in e)) return e; const n = { ...e }; delete n[k]; return n; });
    setSaveMessage("");
  };

  const fieldError = (k: keyof Form) => errors[k] ? <div className="validation-message">{LABELS[k]} {errors[k]}.</div> : null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { ...form, max_speed: form.max_speed.trim() === "" ? NaN : Number(form.max_speed) };
      const r = await fetch("/api/farm/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) {
        await reloadFarm();
        setEdits({}); setErrors({}); setSaveOk(true);
        setSaveMessage(`Settings saved at ${clock()} and sent to the rover.`);
      } else if (j.errors && typeof j.errors === "object") {
        setErrors(j.errors as Record<string, string>);
        setSaveOk(false);
        setSaveMessage("Please fix the highlighted fields.");
      } else {
        setSaveOk(false);
        setSaveMessage("Could not save: " + (j.error ?? "something went wrong."));
      }
    } catch {
      setSaveOk(false);
      setSaveMessage("Could not save: no connection to the dashboard server.");
    } finally { setSaving(false); }
  };

  const defaults = () => { setEdits({ ...DEFAULTS }); setErrors({}); setSaveOk(true); setSaveMessage("Defaults loaded — press Save to apply them."); };
  const revert = () => { setEdits({}); setErrors({}); setSaveOk(true); setSaveMessage("Changes discarded."); };

  // ── Rover key ──
  const hasKey = !!farm.rover_key_hint;
  const makeKey = async () => {
    setKeyBusy(true); setKeyMessage(""); setCopied(false);
    try {
      const r = await fetch("/api/farm/rover-key", { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (r.ok && typeof j.key === "string") setNewKey(j.key);
      else setKeyMessage(j.error ?? "Could not create the key.");
      await reloadFarm();
    } catch { setKeyMessage("No connection to the dashboard server."); }
    finally { setKeyBusy(false); }
  };
  const turnOff = async () => {
    if (!window.confirm("Turn the rover key off? The rover can't send data until you make a new key.")) return;
    setKeyBusy(true); setKeyMessage(""); setNewKey(null);
    try {
      const r = await fetch("/api/farm/rover-key", { method: "DELETE" });
      const j = await r.json().catch(() => ({}));
      setKeyMessage(r.ok ? "Rover key turned off." : (j.error ?? "Could not turn the key off."));
      await reloadFarm();
    } catch { setKeyMessage("No connection to the dashboard server."); }
    finally { setKeyBusy(false); }
  };
  const copyKey = async () => {
    if (!newKey) return;
    try { await navigator.clipboard.writeText(newKey); setCopied(true); } catch { setCopied(false); }
  };

  // ── Account ──
  const displayName = nameEdit ?? profile?.display_name ?? "";
  const saveName = async () => {
    if (!user) return;
    const name = displayName.trim();
    if (!name) { setAccountOk(false); setAccountMessage("Enter your name."); return; }
    if (name.length > 80) { setAccountOk(false); setAccountMessage("Name must be at most 80 characters."); return; }
    const { error } = await sb.from("profiles").update({ display_name: name }).eq("id", user.id);
    if (error) { setAccountOk(false); setAccountMessage("Could not save your name."); return; }
    await reloadProfile();
    setNameEdit(null); setAccountOk(true); setAccountMessage("Name saved.");
  };
  const consent = profile?.location_consent ?? "";
  const withdraw = async () => {
    if (!user) return;
    const { error } = await sb.from("profiles").update({ location_consent: "Declined", location_consent_at: new Date().toISOString() }).eq("id", user.id);
    if (error) { setAccountOk(false); setAccountMessage("Could not update location access."); return; }
    await reloadProfile();
    setAccountOk(true); setAccountMessage("Location access withdrawn. The farm map will ask again.");
  };

  return (
    <>
      <title>Settings · HydroRover AI</title>

      <div className="page-heading">
        <div><div className="eyebrow">CONFIGURATION / SYSTEM</div><h1>Settings</h1><p>Configure the rover key, speed, and notifications.</p></div>
        <span className={`result-pill ${dirty ? "sick" : "healthy"}`}>{dirty ? "UNSAVED CHANGES" : "SAVED"}</span>
      </div>

      <form onSubmit={save} noValidate>
        <div className="settings-grid">
          <section className="panel">
            <h3>Rover key</h3>
            <p className="panel-sub">The rover sends its status and photos to this dashboard over the internet. It proves which farm it belongs to with this key.</p>
            <label className="field-label">Current key</label>
            <div className="form-control" aria-readonly="true">
              {hasKey ? <><code>{farm.rover_key_hint}</code>{farm.rover_key_created_at && <> · made {Ui.localTime(farm.rover_key_created_at, { month: "short", day: "numeric", year: "numeric" })} ({Ui.ago(farm.rover_key_created_at)})</>}</> : "No key yet"}
            </div>
            {newKey && (
              <>
                <label className="field-label">New key</label>
                <div className="test-row">
                  <input className="form-control" readOnly value={newKey} onFocus={(e) => e.target.select()} style={{ flex: 1, fontFamily: "ui-monospace, Consolas, monospace" }} aria-label="New rover key" />
                  <button type="button" className="btn btn-outline" onClick={copyKey}><Icon name={copied ? "check" : "lock"} size={14} /> {copied ? "Copied" : "Copy"}</button>
                </div>
                <p className="panel-sub"><b>Copy it now — it won&apos;t be shown again. The old key stops working.</b></p>
                <p className="panel-sub">On the rover, set <code>HYDROROVER_API_KEY=&lt;key&gt;</code> and send it as the <code>X-Api-Key</code> header. Dashboard address: <code>{origin}</code></p>
              </>
            )}
            <div className="test-row">
              <button type="button" className="btn btn-outline" onClick={makeKey} disabled={keyBusy}><Icon name="refresh" size={14} className={keyBusy ? "spin" : ""} /> {hasKey ? "Make a new key" : "Create rover key"}</button>
              {hasKey && <button type="button" className="btn btn-outline danger-outline" onClick={turnOff} disabled={keyBusy}><Icon name="trash" size={14} /> Turn key off</button>}
              {keyMessage && <span className="inline-feedback">{keyMessage}</span>}
            </div>
          </section>

          <section className="panel">
            <h3>Operation parameters</h3>
            <p className="panel-sub">Safe movement limits. Sent to the rover when you save.</p>
            <label className="field-label">Default operation mode (on startup)</label>
            <select className="form-control" value={form.default_mode} onChange={(e) => set("default_mode", e.target.value as Form["default_mode"])}><option>Autonomous</option><option>Manual</option></select>
            {fieldError("default_mode")}
            <label className="field-label">Maximum speed (m/s) · 0.1 – 2.0</label>
            <input className="form-control" type="number" step="0.1" value={form.max_speed} onChange={(e) => set("max_speed", e.target.value)} />
            {fieldError("max_speed")}
            <label className="field-label">Phone camera stream URL (overhead, above the lettuce)</label>
            <input className="form-control" value={form.camera_stream_url} onChange={(e) => set("camera_stream_url", e.target.value)} placeholder="https://…/video" />
            {fieldError("camera_stream_url")}
            <p className="panel-sub">Use an IP-camera app on the phone (for example one that serves MJPEG). The address must be reachable from the browser you open the dashboard in.</p>
          </section>

          <section className="panel moved-panel">
            <h3>Farm location & scan route</h3>
            <p className="panel-sub">These live next to the map so you can see the route while you set it.</p>
            <ul className="moved-list">
              <li><b>Farm location</b><span>{farm.latitude != null && farm.longitude != null ? `${farm.latitude.toFixed(6)}, ${farm.longitude.toFixed(6)}` : "Not pinned yet"}</span></li>
              <li><b>Stops</b><span>{farm.station_count} stops · {farm.stops_per_row} per row · {farm.station_spacing_cm} cm apart</span></li>
              <li><b>Camera check</b><span>{farm.scan_sides === "Both" ? "Left and right" : farm.scan_sides + " side"} · {farm.scan_interval_seconds} s per lettuce</span></li>
              <li><b>Blocker check</b><span>{farm.obstacle_check ? `On · stop under ${farm.obstacle_stop_cm} cm · wait ${farm.obstacle_wait_seconds} s` : "Off"}</span></li>
            </ul>
            <Link className="btn btn-outline" href="/monitoring"><Icon name="pin" size={14} /> Open rover location & setup</Link>
          </section>

          <section className="panel">
            <h3>Operator & notifications</h3>
            <p className="panel-sub">Your name appears on the overview greeting. Pop-up alerts follow these switches.</p>
            <label className="field-label">Farm name</label>
            <input className="form-control" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Optional" />
            {fieldError("name")}
            <label className="field-label">Operator name</label>
            <input className="form-control" value={form.operator_name} onChange={(e) => set("operator_name", e.target.value)} placeholder="Optional" />
            {fieldError("operator_name")}
            <label className="check-line"><input type="checkbox" checked={form.alert_notifications} onChange={(e) => set("alert_notifications", e.target.checked)} /> Show pop-up alert notifications</label>
            <label className="check-line"><input type="checkbox" checked={form.critical_only} disabled={!form.alert_notifications} onChange={(e) => set("critical_only", e.target.checked)} /> Critical alerts only</label>
          </section>

          <section className="panel">
            <h3>Account</h3>
            <p className="panel-sub">Your sign-in details. Each account has its own farm.</p>
            <label className="field-label">Name</label>
            <div className="test-row" style={{ marginTop: 0 }}>
              <input className="form-control" style={{ flex: 1 }} value={displayName} onChange={(e) => { setNameEdit(e.target.value); setAccountMessage(""); }} />
              <button type="button" className="btn btn-outline" onClick={saveName} disabled={nameEdit === null || nameEdit.trim() === (profile?.display_name ?? "")}>Save name</button>
            </div>
            <label className="field-label">Email</label>
            <input className="form-control" value={user?.email ?? ""} readOnly />
            <label className="field-label">Location access</label>
            <div className="test-row" style={{ marginTop: 0 }}>
              <span className="inline-feedback">
                {consent === "Accepted" ? "Allowed" : consent === "Declined" ? "Not allowed" : "Not answered yet"}
                {profile?.location_consent_at && ` · ${Ui.ago(profile.location_consent_at)}`}
              </span>
              {consent === "Accepted" && <button type="button" className="btn btn-outline danger-outline" onClick={withdraw}>Withdraw</button>}
            </div>
            {accountMessage && <p className={`inline-feedback ${accountOk ? "ok" : "bad"}`}>{accountMessage}</p>}
          </section>

          <section className="panel model-panel">
            <div><h3>AI model</h3><p className="panel-sub">No model data is bundled. Detections appear when your model or dataset import posts them to the API.</p></div>
            <span className="result-pill sick">NOT CONNECTED</span>
            <div className="model-grid api-help">
              <div><small>ENDPOINT</small><b>POST /api/detections</b></div>
              <div><small>FORMAT</small><b>JSON</b></div>
              <div><small>RESULT VALUES</small><b>Healthy · VisibleSymptoms</b></div>
              <div className="span-all"><small>EXAMPLE BODY</small><code>{`{"plantId":"L-01","station":"R1-S01","result":"VisibleSymptoms","disease":"Tipburn","confidence":0.91,"imageUrl":"http://…/L-01.jpg","notes":""}`}</code></div>
            </div>
          </section>
        </div>
        <div className="save-row">
          <span className={saveOk ? "" : "bad"}>{saveMessage}</span>
          <button type="button" className="btn btn-outline" onClick={defaults}>Restore defaults</button>
          <button type="button" className="btn btn-outline" onClick={revert} disabled={!dirty}>Discard changes</button>
          <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save settings"}</button>
        </div>
      </form>
    </>
  );
}
