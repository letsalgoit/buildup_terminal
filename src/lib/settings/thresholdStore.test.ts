import { beforeEach, describe, expect, it, vi } from "vitest";

// Mocked per-test via vi.resetModules() + dynamic import below, so each test gets a genuinely
// fresh ThresholdStore singleton instead of leaking state between tests (the module exports one
// shared instance by design - that's the whole point being tested - so tests must reset it).
const getThresholdMock = vi.fn();
vi.mock("../api/endpoints", () => ({
  getThreshold: () => getThresholdMock(),
}));

async function freshStore() {
  vi.resetModules();
  const mod = await import("./thresholdStore");
  return mod;
}

describe("thresholdStore - the single source of truth for the OI Change % threshold", () => {
  beforeEach(() => {
    getThresholdMock.mockReset();
  });

  it("fetches the backend's actual value and never silently substitutes its own - this is the core anti-divergence guarantee", async () => {
    getThresholdMock.mockResolvedValue({ oi_change_threshold_pct: 7.5 });
    const { thresholdStore } = await freshStore();

    expect(thresholdStore.isLoaded()).toBe(false);
    await thresholdStore.ensureLoaded();

    expect(thresholdStore.get()).toBe(7.5);
    expect(thresholdStore.isLoaded()).toBe(true);
  });

  it("starts at the documented safe fallback (matching the backend's own default_threshold_pct) before load completes, never an arbitrary or undefined value", async () => {
    getThresholdMock.mockImplementation(() => new Promise(() => {})); // never resolves
    const { thresholdStore, SAFE_FALLBACK_THRESHOLD_PCT } = await freshStore();

    expect(thresholdStore.get()).toBe(SAFE_FALLBACK_THRESHOLD_PCT);
    expect(thresholdStore.get()).toBe(10);
  });

  it("stays on the safe fallback and remains NOT loaded if the API call fails, so a later retry is still possible", async () => {
    getThresholdMock.mockRejectedValue(new Error("network down"));
    const { thresholdStore, SAFE_FALLBACK_THRESHOLD_PCT } = await freshStore();

    await thresholdStore.ensureLoaded();

    expect(thresholdStore.get()).toBe(SAFE_FALLBACK_THRESHOLD_PCT);
    expect(thresholdStore.isLoaded()).toBe(false);
  });

  it("retries a failed fetch on a later ensureLoaded() call instead of permanently giving up", async () => {
    getThresholdMock.mockRejectedValueOnce(new Error("network down"));
    getThresholdMock.mockResolvedValueOnce({ oi_change_threshold_pct: 12 });
    const { thresholdStore } = await freshStore();

    await thresholdStore.ensureLoaded();
    expect(thresholdStore.isLoaded()).toBe(false);

    await thresholdStore.ensureLoaded();
    expect(thresholdStore.isLoaded()).toBe(true);
    expect(thresholdStore.get()).toBe(12);
  });

  it("does not trigger a second network call when multiple consumers call ensureLoaded() concurrently (Sidebar + several AnalysisWindows mounting at once)", async () => {
    getThresholdMock.mockResolvedValue({ oi_change_threshold_pct: 5 });
    const { thresholdStore } = await freshStore();

    await Promise.all([thresholdStore.ensureLoaded(), thresholdStore.ensureLoaded(), thresholdStore.ensureLoaded()]);

    expect(getThresholdMock).toHaveBeenCalledTimes(1);
    expect(thresholdStore.get()).toBe(5);
  });

  it("notifies every subscriber (every open window) the instant setValue() is called, so a Sidebar save propagates without a re-fetch", async () => {
    getThresholdMock.mockResolvedValue({ oi_change_threshold_pct: 10 });
    const { thresholdStore } = await freshStore();
    await thresholdStore.ensureLoaded();

    const seen: number[] = [];
    const unsubscribe = thresholdStore.subscribe(() => seen.push(thresholdStore.get()));

    thresholdStore.setValue(25);

    expect(seen).toEqual([25]);
    expect(thresholdStore.get()).toBe(25);
    unsubscribe();
  });

  it("unsubscribed listeners no longer receive updates", async () => {
    getThresholdMock.mockResolvedValue({ oi_change_threshold_pct: 10 });
    const { thresholdStore } = await freshStore();
    await thresholdStore.ensureLoaded();

    const seen: number[] = [];
    const unsubscribe = thresholdStore.subscribe(() => seen.push(thresholdStore.get()));
    unsubscribe();
    thresholdStore.setValue(99);

    expect(seen).toEqual([]);
  });
});
