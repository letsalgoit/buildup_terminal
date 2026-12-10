export interface AlertToast {
  id: number;
  message: string;
  kind: "pos" | "neg";
}

type Listener = (toasts: AlertToast[]) => void;

let nextId = 1;
let toasts: AlertToast[] = [];
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l([...toasts]);
}

/** Shell-level alert toast stack, ported from Buildup_v1's alerts.js: no auto-dismiss timer - a
 * threshold breach must stay visible until a human dismisses it, never disappear on a fixed
 * clock regardless of whether anyone was looking. */
export function showAlert(message: string, kind: "pos" | "neg" = "pos"): void {
  toasts = [...toasts, { id: nextId++, message, kind }];
  emit();
}

export function dismissAlert(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function clearAllAlerts(): void {
  toasts = [];
  emit();
}

export function subscribeAlerts(cb: Listener): () => void {
  listeners.add(cb);
  cb([...toasts]);
  return () => listeners.delete(cb);
}

/**
 * Watches board/watchlist rows for an OI Change % crossing past `thresholdPct` in either
 * direction and fires one toast per NEW crossing - not on every poll while a symbol stays past
 * threshold (which would spam a toast every refresh for as long as the condition holds). `armed`
 * tracks which symbols are currently "past threshold"; a symbol only re-alerts after it drops
 * back under threshold and crosses again. Ported from alerts.js's createThresholdWatcher.
 */
export function createThresholdWatcher() {
  const armed = new Set<string>();

  function check(rows: { underlying_symbol: string; oi_change_pct: number | null }[], thresholdPct: number | null) {
    if (thresholdPct == null || !Number.isFinite(thresholdPct)) return;
    for (const row of rows) {
      const pct = row.oi_change_pct;
      const symbol = row.underlying_symbol;
      const breached = pct != null && Math.abs(pct) >= Math.abs(thresholdPct);
      if (breached && !armed.has(symbol)) {
        armed.add(symbol);
        const direction = pct! >= 0 ? "up" : "down";
        showAlert(`${symbol}: OI Change ${pct!.toFixed(2)}% (${direction} past ${Math.abs(thresholdPct)}% threshold)`, pct! >= 0 ? "pos" : "neg");
      } else if (!breached && armed.has(symbol)) {
        armed.delete(symbol);
      }
    }
  }

  return { check };
}
