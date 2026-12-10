import { useEffect, useState } from "react";
import "./WhatsNew.css";

const CURRENT_VERSION = "1.1.22";
const SEEN_KEY = `buildup_whats_new_seen_v${CURRENT_VERSION}`;

const CHANGES = [
  {
    section: "Live button & default times (v1.1.22)",
    items: [
      "Buildup OI: default time range is now 9:15 AM → 3:30 PM on first open",
      "Buildup OI: Live button switches back to live data when in Back Results or time-ranged view",
    ],
  },
  {
    section: "Separate time selects (v1.1.21)",
    items: [
      "Buildup OI + Option Chain: time inputs are now separate Hour / Minute / AM-PM dropdowns",
      "Buildup OI: Live button next to the To field (highlighted when active) removes the upper time bound",
    ],
  },
  {
    section: "Time range filter + 12-hour format (v1.1.19)",
    items: [
      "Buildup OI: replaced 'As of' with a From → To time range (shows only OI accumulated within the window)",
      "Buildup OI: 'To' field accepts a time or leave blank for Live (no upper bound)",
      "Buildup OI + Option Chain: time inputs now display in 12-hour AM/PM format",
    ],
  },
  {
    section: "Buildup OI persistence (v1.1.18)",
    items: [
      "Buildup OI: circle on highest value now works correctly for all columns including LU and SC",
      "'As of' time filter persists across restarts (saved to local storage)",
      "Buildup OI windows now register in workspace snapshots — 'As of' time and symbol restored on Apply",
    ],
  },
  {
    section: "Buildup OI improvements (v1.1.17)",
    items: [
      "Back Results: futures data now shows correctly (derived from monthly option expiry)",
      "Workspace Apply: buildup filters now restore correctly when reopening windows",
      "Buildup OI: circle on the highest value in each raw LB / LU / SB / SC column",
      "Buildup OI: 'As of' time input — select a time and see exactly what the data looked like then",
    ],
  },
  {
    section: "Workspace Snapshots full restore (v1.1.16)",
    items: [
      "Applying a workspace snapshot restores strike window, buildup filters and time range per window",
      "Window position and size are saved and restored when applying a snapshot",
      "Back Results: futures data now shows correctly in Buildup OI window",
      "Buildup OI: formula columns (|LB|−|LU|, |SB|−|SC|) are now visually boxed for easy identification",
    ],
  },
  {
    section: "Workspace Snapshots fix (v1.1.15)",
    items: [
      "Workspace Snapshots now correctly save and restore all open pop-out windows",
      "Applying a snapshot reopens each window with its symbol, expiry and mode",
    ],
  },
  {
    section: "Back Results & Colors (v1.1.14)",
    items: [
      "Futures data now shows correctly in Back Results mode",
      "Color changes apply immediately in Back Results mode (not just Live)",
      "Moneyness band colors now default to the base buildup color when first enabled",
      "Workspace Snapshots: save/restore all open windows, symbols and positions",
    ],
  },
  {
    section: "Auto-updater (v1.1.12–1.1.13)",
    items: [
      "Fixed auto-updater — update prompts now work correctly on startup",
      "Added Check for Updates button in Settings with current version display",
    ],
  },
  {
    section: "Buildup Colors (v1.1.11)",
    items: [
      "Colors now sync instantly across all open windows when changed in Settings",
      "Colors load correctly when popout windows first open",
    ],
  },
  {
    section: "Buildup-OI & Input (v1.1.10)",
    items: [
      "Strike selection input is now typeable with + / − buttons",
    ],
  },
  {
    section: "Buildup-OI Window (v1.1.0–1.1.1)",
    items: [
      "All 4 components (LB, LU, SB, SC) now shown simultaneously — no more Buyer/Seller toggle",
      "Highest diff displayed in brackets with darkest font; second-highest also in brackets, slightly lighter",
      "Click any row to highlight that strike (same yellow highlight as Option Chain)",
    ],
  },
  {
    section: "Installer & Updates (v1.1.2–1.1.4)",
    items: [
      "Installer now automatically closes the running app before updating — no more VCRUNTIME140.dll errors",
      "Fixed 'Release not found' popup appearing on every restart",
      "What's New now shows only once after each new install, not on every restart",
    ],
  },
];

export function WhatsNew() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      if (!localStorage.getItem(SEEN_KEY)) setOpen(true);
    } catch {
      /* private browsing / quota */
    }
  }, []);

  const close = () => {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* ignore */
    }
    setOpen(false);
  };

  if (!open) return null;

  return (
    <div className="wn-overlay" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="wn-dialog" role="dialog" aria-modal="true" aria-label="What's New">
        <div className="wn-header">
          <div className="wn-title">
            <span className="wn-version-badge">v{CURRENT_VERSION}</span>
            What's New
          </div>
          <button className="wn-close" onClick={close} aria-label="Close">✕</button>
        </div>
        <div className="wn-body">
          {CHANGES.map((group) => (
            <div key={group.section} className="wn-section">
              <div className="wn-section-title">{group.section}</div>
              <ul className="wn-list">
                {group.items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="wn-footer">
          <button className="wn-btn-primary" onClick={close}>Got it</button>
        </div>
      </div>
    </div>
  );
}
