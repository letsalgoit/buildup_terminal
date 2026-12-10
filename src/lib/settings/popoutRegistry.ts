/**
 * Each pop-out AnalysisWindow registers its current selection in localStorage so the workspace
 * snapshot can capture and restore all open windows. localStorage is shared across all Tauri
 * webviews that load the same origin, making it a lightweight cross-window state bus.
 */

const PREFIX = "buildup_popout_reg_";
const POS_PREFIX = "buildup_popout_pos_";

export interface PopoutEntry {
  kind: "chain" | "buildup-oi";
  symbol: string | null;
  expiry: string | null;
  futExpiry: string | null;
  date: string | null;
  interval: number;
  mode: "live" | "back";
  ts: number;
  // Per-window UI settings saved for workspace snapshot restore
  strikeWindow: number | null;
  callBuildupFilter: string[];
  putBuildupFilter: string[];
  timeFrom: string;
  timeTo: string;
}

export interface PopoutPosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function registerPopout(id: string, entry: PopoutEntry): void {
  try { localStorage.setItem(PREFIX + id, JSON.stringify(entry)); } catch {}
}

export function unregisterPopout(id: string): void {
  try { localStorage.removeItem(PREFIX + id); } catch {}
}

export function setPopoutPosition(id: string, pos: PopoutPosition): void {
  try { localStorage.setItem(POS_PREFIX + id, JSON.stringify(pos)); } catch {}
}

export function unregisterPopoutPosition(id: string): void {
  try { localStorage.removeItem(POS_PREFIX + id); } catch {}
}

export function getAllPopouts(): Array<PopoutEntry & { id: string } & Partial<PopoutPosition>> {
  const result: Array<PopoutEntry & { id: string }> = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      try {
        const val = JSON.parse(localStorage.getItem(key) ?? "null") as PopoutEntry | null;
        if (val) result.push({ ...val, id: key.slice(PREFIX.length) });
      } catch {}
    }
  } catch {}
  // Sort by open time; drop stale entries older than 2 hours (missed cleanup on crash).
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  const fresh = result.filter((e) => e.ts > cutoff).sort((a, b) => a.ts - b.ts);

  // Merge position data stored separately (to avoid race with AnalysisWindow's own registrations).
  return fresh.map((e) => {
    try {
      const posStr = localStorage.getItem(POS_PREFIX + e.id);
      if (posStr) {
        const pos = JSON.parse(posStr) as PopoutPosition;
        return { ...e, ...pos };
      }
    } catch {}
    return e;
  });
}
