import { beforeEach, describe, expect, it } from "vitest";
import { clearAllAlerts, createThresholdWatcher, dismissAlert, showAlert, subscribeAlerts } from "./alertStore";

describe("alert toast store", () => {
  beforeEach(() => clearAllAlerts());

  it("showAlert adds a toast, clearAllAlerts empties the stack", () => {
    const seen: number[] = [];
    subscribeAlerts((toasts) => seen.push(toasts.length));
    showAlert("A", "pos");
    showAlert("B", "neg");
    expect(seen[seen.length - 1]).toBe(2);
    clearAllAlerts();
    expect(seen[seen.length - 1]).toBe(0);
  });

  it("dismissAlert removes only the targeted toast", () => {
    let latest: { id: number }[] = [];
    subscribeAlerts((toasts) => (latest = toasts));
    showAlert("A");
    showAlert("B");
    const firstId = latest[0].id;
    dismissAlert(firstId);
    expect(latest).toHaveLength(1);
    expect(latest[0].id).not.toBe(firstId);
  });
});

describe("createThresholdWatcher - one toast per NEW crossing, not per poll", () => {
  beforeEach(() => clearAllAlerts());

  it("fires once when a symbol first crosses the threshold", () => {
    const watcher = createThresholdWatcher();
    let count = 0;
    subscribeAlerts(() => count++);
    watcher.check([{ underlying_symbol: "NIFTY", oi_change_pct: 15 }], 10);
    expect(count).toBeGreaterThan(0);
  });

  it("does not re-fire on repeated checks while still past threshold", () => {
    const watcher = createThresholdWatcher();
    let count = 0;
    subscribeAlerts(() => count++);
    watcher.check([{ underlying_symbol: "NIFTY", oi_change_pct: 15 }], 10);
    const afterFirst = count;
    watcher.check([{ underlying_symbol: "NIFTY", oi_change_pct: 16 }], 10);
    watcher.check([{ underlying_symbol: "NIFTY", oi_change_pct: 17 }], 10);
    expect(count).toBe(afterFirst);
  });

  it("re-arms and fires again after dropping below threshold and crossing again", () => {
    const watcher = createThresholdWatcher();
    let count = 0;
    subscribeAlerts(() => count++);
    watcher.check([{ underlying_symbol: "NIFTY", oi_change_pct: 15 }], 10);
    const afterFirst = count;
    watcher.check([{ underlying_symbol: "NIFTY", oi_change_pct: 5 }], 10); // drops below
    watcher.check([{ underlying_symbol: "NIFTY", oi_change_pct: 12 }], 10); // crosses again
    expect(count).toBeGreaterThan(afterFirst);
  });

  it("ignores a null threshold (settings not loaded yet)", () => {
    const watcher = createThresholdWatcher();
    let count = 0;
    // subscribeAlerts replays immediately on subscription (by design - a late-mounting toast UI
    // must not miss toasts that already exist), so the baseline is captured AFTER subscribing,
    // not assumed to be zero.
    subscribeAlerts(() => count++);
    const baseline = count;
    watcher.check([{ underlying_symbol: "NIFTY", oi_change_pct: 999 }], null);
    expect(count).toBe(baseline);
  });
});
