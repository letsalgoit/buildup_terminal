import { describe, expect, it, vi } from "vitest";
import { QuotesFallbackManager } from "./quotesFallback";
import type { QuoteOut } from "./types";

function makeManager(fetchQuotes: (ids: number[]) => Promise<QuoteOut[]>) {
  const timers: Array<() => void> = [];
  const mgr = new QuotesFallbackManager({
    fetchQuotes,
    intervalMs: 1000,
    setIntervalFn: (cb) => {
      timers.push(cb);
      return timers.length;
    },
    clearIntervalFn: () => {},
  });
  return { mgr, fireInterval: () => timers.forEach((cb) => cb()) };
}

describe("QuotesFallbackManager - REST fallback for WS-rejected/disconnected instruments", () => {
  it("polls only the union of instruments actually needed across windows", async () => {
    const fetchQuotes = vi.fn(async (ids: number[]) => ids.map((id) => ({ instrument_id: id, ltp: 1, oi: 1, volume: 1, connection_state: "connected", source: "live" as const })));
    const { mgr } = makeManager(fetchQuotes);

    mgr.watch("w1", [1, 2], () => {});
    mgr.watch("w2", [2, 3], () => {});
    await mgr.pollOnce();

    expect(fetchQuotes).toHaveBeenCalledTimes(1);
    expect(new Set(fetchQuotes.mock.calls[0][0])).toEqual(new Set([1, 2, 3]));
  });

  it("delivers quotes to every window watching that instrument, not just one", async () => {
    const fetchQuotes = async (ids: number[]) => ids.map((id) => ({ instrument_id: id, ltp: 99, oi: 5, volume: 1, connection_state: "connected", source: "live" as const }));
    const { mgr } = makeManager(fetchQuotes);

    const w1Received: QuoteOut[] = [];
    const w2Received: QuoteOut[] = [];
    mgr.watch("w1", [5], (q) => w1Received.push(q));
    mgr.watch("w2", [5], (q) => w2Received.push(q));
    await mgr.pollOnce();

    expect(w1Received).toHaveLength(1);
    expect(w2Received).toHaveLength(1);
  });

  it("unwatch for one window stops that window's callback but not a co-watching window's", async () => {
    const fetchQuotes = async (ids: number[]) => ids.map((id) => ({ instrument_id: id, ltp: 1, oi: 1, volume: 1, connection_state: "connected", source: "live" as const }));
    const { mgr } = makeManager(fetchQuotes);

    const w1Received: QuoteOut[] = [];
    const w2Received: QuoteOut[] = [];
    mgr.watch("w1", [9], (q) => w1Received.push(q));
    mgr.watch("w2", [9], (q) => w2Received.push(q));
    mgr.unwatch("w1", [9]);
    await mgr.pollOnce();

    expect(w1Received).toHaveLength(0);
    expect(w2Received).toHaveLength(1);
    expect(mgr.allNeededInstrumentIds()).toEqual([9]); // still needed by w2
  });

  it("closeWindow releases everything that window watched", async () => {
    const { mgr } = makeManager(async () => []);
    mgr.watch("w1", [1, 2], () => {});
    mgr.closeWindow("w1");
    expect(mgr.allNeededInstrumentIds()).toEqual([]);
  });

  it("does not poll at all when nothing is needed", async () => {
    const fetchQuotes = vi.fn(async () => []);
    const { mgr } = makeManager(fetchQuotes);
    await mgr.pollOnce();
    expect(fetchQuotes).not.toHaveBeenCalled();
  });
});
