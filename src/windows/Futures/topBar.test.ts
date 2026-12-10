import { describe, expect, it } from "vitest";
import type { FuturesDataOut } from "../../lib/api/types";
import { toFuturesTopBarData } from "./topBar";

function futures(overrides: Partial<FuturesDataOut> = {}): FuturesDataOut {
  return {
    instrument_id: 1,
    trading_symbol: "ABCAPITAL26JANFUT",
    expiry: "2026-01-29",
    live: { snapshot_ts: "t", ltp: 110, oi: 1100, data_quality: "ok", oi_diff: 10, traded_contracts: 5, oi_change_pct: 1, label: "LB", reliable: true },
    slabs: [{ snapshot_ts: "t2", ltp: 108, oi: 1050, data_quality: "ok", oi_diff: 5, traded_contracts: 2, oi_change_pct: 0.5, label: "SC", reliable: true }],
    prev_close: 100,
    prev_day_oi: 1000,
    day_oi_change: 100,
    day_oi_change_pct: 10,
    day_buildup: "LB",
    ...overrides,
  };
}

describe("Futures top bar - day-level only, never the 5-minute buildup", () => {
  it("computes price change and % from prev_close vs live LTP", () => {
    const bar = toFuturesTopBarData(futures());
    expect(bar.ltp).toBe(110);
    expect(bar.priceChange).toBe(10);
    expect(bar.priceChangePct).toBe(10);
  });

  it("uses day_buildup (Previous Trading Day basis), never the 5-minute slab's label", () => {
    const data = futures({ day_buildup: "SC", slabs: [{ snapshot_ts: "t", ltp: 1, oi: 1, data_quality: "ok", oi_diff: 1, traded_contracts: 1, oi_change_pct: 1, label: "LB", reliable: true }] });
    const bar = toFuturesTopBarData(data);
    expect(bar.buildup).toBe("SC"); // day-level, not the slab's "LB"
    expect("slabs" in bar).toBe(false); // structurally impossible to reach the 5-min data from this type
  });

  it("nulls out price change when prev_close is unknown (no previous trading day data yet)", () => {
    const bar = toFuturesTopBarData(futures({ prev_close: null }));
    expect(bar.priceChange).toBeNull();
    expect(bar.priceChangePct).toBeNull();
  });

  it("nulls out LTP-dependent fields when there is no live tick yet", () => {
    const bar = toFuturesTopBarData(futures({ live: null }));
    expect(bar.ltp).toBeNull();
    expect(bar.oi).toBeNull();
    expect(bar.priceChange).toBeNull();
  });

  it("day OI change/pct pass through directly from the backend's own day-level computation", () => {
    const bar = toFuturesTopBarData(futures({ day_oi_change: -50, day_oi_change_pct: -5 }));
    expect(bar.oiChange).toBe(-50);
    expect(bar.oiChangePct).toBe(-5);
  });
});
