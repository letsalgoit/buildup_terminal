import { useEffect, useState } from "react";
import { getConnectionSettings, setConnectionSettings } from "../lib/settings/config";
import { liveConnection } from "../state/appSingletons";
import "./ConnectionSettings.css";

/** Minimal settings popover: backend URL + bearer token (docs/API_CONTRACT.md's auth contract).
 * Saving reconnects the shared LiveConnection against the new URL/token. */
export function ConnectionSettings() {
  const [open, setOpen] = useState(false);
  const [httpBaseUrl, setHttpBaseUrl] = useState("");
  const [bearerToken, setBearerToken] = useState("");

  useEffect(() => {
    if (!open) return;
    void getConnectionSettings().then((s) => {
      setHttpBaseUrl(s.httpBaseUrl);
      setBearerToken(s.bearerToken);
    });
  }, [open]);

  const save = async () => {
    await setConnectionSettings({ httpBaseUrl, bearerToken });
    liveConnection.disconnect();
    void liveConnection.connect();
    setOpen(false);
  };

  return (
    <div className="connection-settings">
      <button className="settings-toggle" onClick={() => setOpen((o) => !o)} aria-label="Connection settings">
        ⚙
      </button>
      {open && (
        <div className="settings-popover">
          <label>
            Backend URL
            <input value={httpBaseUrl} onChange={(e) => setHttpBaseUrl(e.target.value)} placeholder="http://127.0.0.1:8000" />
          </label>
          <label>
            Bearer token
            <input value={bearerToken} onChange={(e) => setBearerToken(e.target.value)} type="password" />
          </label>
          <button onClick={() => void save()}>Save &amp; reconnect</button>
        </div>
      )}
    </div>
  );
}
