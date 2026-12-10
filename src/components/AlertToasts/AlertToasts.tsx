import { useEffect, useState } from "react";
import { clearAllAlerts, dismissAlert, subscribeAlerts, type AlertToast } from "./alertStore";
import "./AlertToasts.css";

export function AlertToasts() {
  const [toasts, setToasts] = useState<AlertToast[]>([]);

  useEffect(() => subscribeAlerts(setToasts), []);

  return (
    <>
      {toasts.length > 0 && (
        <button type="button" id="oc-alert-clear-all" onClick={clearAllAlerts}>
          Clear all alerts
        </button>
      )}
      <div id="oc-alert-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`oc-alert-toast oc-alert-${t.kind}`}>
            {t.message}
            <button type="button" className="oc-alert-close" onClick={() => dismissAlert(t.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
