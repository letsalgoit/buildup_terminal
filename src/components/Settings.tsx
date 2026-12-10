import { useEffect, useState } from "react";
import { getConnectionSettings, setConnectionSettings } from "../lib/settings/config";
import { getThreshold, getUpstoxTokenStatus, setThreshold, setUpstoxToken } from "../lib/api/endpoints";
import { thresholdStore, SAFE_FALLBACK_THRESHOLD_PCT } from "../lib/settings/thresholdStore";
import { useBuildupColors } from "../lib/settings/useBuildupColors";
import { buildupColorStore, BUILDUP_COLOR_LABELS, type BuildupColorSide, type BuildupColorLabel } from "../lib/settings/buildupColors";
import { useMoneynessColors } from "../lib/settings/useMoneynessColors";
import { moneynessColorStore, type MoneynessBand } from "../lib/settings/moneynessColors";
import { liveConnection } from "../state/appSingletons";
import { checkForUpdatesManual } from "../lib/updater";
import "./Settings.css";

const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const COLOR_SIDES: { key: BuildupColorSide; label: string }[] = [
  { key: "call", label: "Call" },
  { key: "put", label: "Put" },
  { key: "fut", label: "Fut" },
];

/** Single consolidated settings popover - backend connection, OI Change % alert threshold, Upstox
 * token, and per-side buildup colors. Each section saves independently and has its own reset. */
export function Settings() {
  const [open, setOpen] = useState(false);

  const [httpBaseUrl, setHttpBaseUrl] = useState("");
  const [bearerToken, setBearerToken] = useState("");

  const [threshold, setThresholdInput] = useState<number | null>(null);
  const [thresholdSaved, setThresholdSaved] = useState(false);

  const [upstoxToken, setUpstoxTokenInput] = useState("");
  const [upstoxStatus, setUpstoxStatus] = useState<{ configured: boolean; saved_at: string | null } | null>(null);
  const [upstoxSaved, setUpstoxSaved] = useState(false);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const buildupColors = useBuildupColors();
  const mnc = useMoneynessColors();


  // #3 Moneyness is edited PER (side,label) cell: click a swatch's "M" to open its band editor.
  const [mncEdit, setMncEdit] = useState<{ side: BuildupColorSide; label: BuildupColorLabel } | null>(null);
  const mncCell = mncEdit ? mnc.cells[mncEdit.side]?.[mncEdit.label] : null;
  const setBands = (bands: MoneynessBand[]) => mncEdit && void moneynessColorStore.setCell(mncEdit.side, mncEdit.label, { bands });
  const updateBand = (i: number, patch: Partial<MoneynessBand>) =>
    mncCell && setBands(mncCell.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)));

  useEffect(() => {
    if (!open) return;
    void getConnectionSettings().then((s) => {
      setHttpBaseUrl(s.httpBaseUrl);
      setBearerToken(s.bearerToken);
    });
    void getThreshold().then((t) => setThresholdInput(t.oi_change_threshold_pct));
    void getUpstoxTokenStatus().then(setUpstoxStatus);
    void buildupColorStore.ensureLoaded();
    void moneynessColorStore.ensureLoaded();
    setThresholdSaved(false);
    setUpstoxSaved(false);
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void import("@tauri-apps/api/app").then(({ getVersion }) => getVersion()).then(setAppVersion).catch(() => {});
    }
  }, [open]);

  const saveConnection = async () => {
    await setConnectionSettings({ httpBaseUrl, bearerToken });
    liveConnection.disconnect();
    void liveConnection.connect();
  };

  const resetConnection = async () => {
    setHttpBaseUrl(DEFAULT_BACKEND_URL);
    setBearerToken("");
    await setConnectionSettings({ httpBaseUrl: DEFAULT_BACKEND_URL, bearerToken: "" });
    liveConnection.disconnect();
    void liveConnection.connect();
  };

  const saveThreshold = async () => {
    if (threshold === null) return;
    await setThreshold(threshold);
    thresholdStore.setValue(threshold);
    setThresholdSaved(true);
  };

  const resetThreshold = async () => {
    setThresholdInput(SAFE_FALLBACK_THRESHOLD_PCT);
    await setThreshold(SAFE_FALLBACK_THRESHOLD_PCT);
    thresholdStore.setValue(SAFE_FALLBACK_THRESHOLD_PCT);
    setThresholdSaved(true);
  };

  const saveUpstoxToken = async () => {
    if (!upstoxToken.trim()) return;
    const status = await setUpstoxToken(upstoxToken.trim());
    setUpstoxStatus(status);
    setUpstoxTokenInput("");
    setUpstoxSaved(true);
  };

  return (
    <div className="app-settings">
      <button className="settings-toggle" onClick={() => setOpen((o) => !o)} aria-label="Settings">
        ⚙
      </button>
      {open && (
        <div className="settings-popover">
          <div className="settings-section">
            <div className="settings-section-title">
              Backend connection
              <button className="settings-reset" onClick={() => void resetConnection()}>Reset to default</button>
            </div>
            <label>
              Backend URL
              <input value={httpBaseUrl} onChange={(e) => setHttpBaseUrl(e.target.value)} placeholder={DEFAULT_BACKEND_URL} />
            </label>
            <label>
              Bearer token
              <input value={bearerToken} onChange={(e) => setBearerToken(e.target.value)} type="password" />
            </label>
            <button onClick={() => void saveConnection()}>Save &amp; reconnect</button>
          </div>

          <hr className="settings-divider" />

          <div className="settings-section">
            <div className="settings-section-title">
              Alert threshold (OI Change %)
              <button className="settings-reset" onClick={() => void resetThreshold()}>Reset to default</button>
            </div>
            <label>
              <input
                type="number"
                step={0.5}
                value={threshold ?? ""}
                onChange={(e) => {
                  setThresholdInput(Number(e.target.value));
                  setThresholdSaved(false);
                }}
              />
            </label>
            <button onClick={() => void saveThreshold()}>{thresholdSaved ? "Saved" : "Save"}</button>
          </div>

          <hr className="settings-divider" />

          <div className="settings-section">
            <div className="settings-section-title">
              Buildup colors
              <button className="settings-reset" onClick={() => { void buildupColorStore.reset(); void moneynessColorStore.reset(); setMncEdit(null); }}>Reset to default</button>
            </div>
            <div className="settings-hint">Each cell is a buildup color. Click its "M" to color that buildup by moneyness depth instead (ATM / ITM / OTM bands).</div>
            <div className="settings-color-grid">
              <div className="scg-corner" />
              {COLOR_SIDES.map((s) => (
                <div key={s.key} className="scg-head">{s.label}</div>
              ))}
              {BUILDUP_COLOR_LABELS.map((label) => (
                <div key={label} className="scg-row" style={{ display: "contents" }}>
                  <div className="scg-label">{label}</div>
                  {COLOR_SIDES.map((s) => {
                    const cellOn = !!mnc.cells[s.key]?.[label]?.enabled;
                    const isEditing = mncEdit?.side === s.key && mncEdit?.label === label;
                    return (
                      <div key={s.key} className="scg-cell">
                        <input
                          type="color"
                          className="scg-color"
                          value={buildupColors[s.key][label]}
                          onChange={(e) => void buildupColorStore.setColor(s.key, label, e.target.value)}
                          title={`${s.label} ${label} base color`}
                        />
                        <button
                          type="button"
                          className={`scg-mnc ${cellOn ? "scg-mnc-on" : ""} ${isEditing ? "scg-mnc-editing" : ""}`}
                          title={`Moneyness bands for ${s.label} ${label}`}
                          onClick={() => setMncEdit(isEditing ? null : { side: s.key, label })}
                        >
                          M
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            {mncEdit && mncCell && (
              <div className="settings-mnc-editor">
                <div className="settings-section-title">
                  Moneyness · {COLOR_SIDES.find((s) => s.key === mncEdit.side)?.label} {mncEdit.label}
                  <button className="settings-reset" onClick={() => setMncEdit(null)}>Close</button>
                </div>
                <label className="settings-inline">
                  <input
                    type="checkbox"
                    checked={mncCell.enabled}
                    onChange={(e) => {
                      if (e.target.checked && !mncCell.enabled) {
                        const baseColor = buildupColors[mncEdit.side][mncEdit.label];
                        void moneynessColorStore.setCell(mncEdit.side, mncEdit.label, {
                          enabled: true,
                          atm: baseColor,
                          bands: mncCell.bands.map((b) => ({ ...b, color: baseColor })),
                        });
                      } else {
                        void moneynessColorStore.setCell(mncEdit.side, mncEdit.label, { enabled: e.target.checked });
                      }
                    }}
                  />
                  Color this buildup by moneyness depth
                </label>
                <label className="settings-inline">
                  ATM color
                  <input
                    type="color"
                    className="scg-color"
                    style={{ width: 40 }}
                    value={mncCell.atm}
                    onChange={(e) => void moneynessColorStore.setCell(mncEdit.side, mncEdit.label, { atm: e.target.value })}
                  />
                </label>
                <div className="settings-hint">Each band colors strikes that far from ATM (depth in strikes). "To" blank = that deep and beyond.</div>
                <div className="settings-bands">
                  {mncCell.bands.map((b, i) => (
                    <div key={i} className="settings-band-row">
                      <select value={b.zone} onChange={(e) => updateBand(i, { zone: e.target.value as "ITM" | "OTM" })}>
                        <option value="ITM">ITM</option>
                        <option value="OTM">OTM</option>
                      </select>
                      <input type="number" min={1} value={b.from} onChange={(e) => updateBand(i, { from: Math.max(1, Number(e.target.value)) })} title="From depth" />
                      <span>–</span>
                      <input type="number" min={1} value={b.to ?? ""} placeholder="∞" onChange={(e) => updateBand(i, { to: e.target.value === "" ? null : Number(e.target.value) })} title="To depth (blank = ∞)" />
                      <input type="color" className="scg-color" style={{ width: 36 }} value={b.color} onChange={(e) => updateBand(i, { color: e.target.value })} />
                      <button type="button" className="settings-reset" onClick={() => setBands(mncCell.bands.filter((_, j) => j !== i))}>✕</button>
                    </div>
                  ))}
                  <button type="button" className="settings-reset" onClick={() => setBands([...mncCell.bands, { zone: "OTM", from: 1, to: 3, color: buildupColors[mncEdit.side][mncEdit.label] }])}>+ Add band</button>
                </div>
              </div>
            )}
          </div>

          <hr className="settings-divider" />

          <div className="settings-section">
            <div className="settings-section-title">
              Upstox access token {upstoxStatus?.configured ? <span className="settings-badge-ok">configured</span> : <span className="settings-badge-missing">not set</span>}
            </div>
            {upstoxStatus?.saved_at && <div className="settings-hint">Last saved: {new Date(upstoxStatus.saved_at).toLocaleString()}</div>}
            <label>
              <input
                value={upstoxToken}
                onChange={(e) => {
                  setUpstoxTokenInput(e.target.value);
                  setUpstoxSaved(false);
                }}
                type="password"
                placeholder="Paste new token"
              />
            </label>
            <div className="settings-hint">Saving restarts the backend automatically to apply it - live data will briefly disconnect and reconnect within about 10-15 seconds.</div>
            <button onClick={() => void saveUpstoxToken()} disabled={!upstoxToken.trim()}>
              {upstoxSaved ? "Saved" : "Save"}
            </button>
          </div>

          <hr className="settings-divider" />

          <div className="settings-section">
            <div className="settings-section-title">
              App {appVersion ? `v${appVersion}` : ""}
            </div>
            <button
              disabled={checkingUpdate}
              onClick={() => {
                setCheckingUpdate(true);
                void checkForUpdatesManual().finally(() => setCheckingUpdate(false));
              }}
            >
              {checkingUpdate ? "Checking…" : "Check for Updates"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
