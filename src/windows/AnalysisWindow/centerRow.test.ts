import { describe, expect, it } from "vitest";
import type { SideDataOut, StrikeRowOut } from "../../lib/api/types";
import { buildCenterRows } from "./centerRow";

function side(instrumentId: number, ltp: number, oi: number, moneyness: SideDataOut["moneyness"]): SideDataOut {
  return {
    instrument_id: instrumentId,
    moneyness,
    live: { snapshot_ts: "t", ltp, oi, data_quality: "ok", oi_diff: 1, traded_contracts: 1, oi_change_pct: 1, label: "LB", reliable: true },
    slabs: [],
  };
}

describe("buildCenterRows - call/put can never be transposed, even adversarially", () => {
  it("every call value carries the call instrument_id, every put value the put instrument_id - even with identical LTP/OI on both sides", () => {
    const row: StrikeRowOut = { strike_price: 100, call: side(11, 42, 999, "ITM"), put: side(22, 42, 999, "OTM") };
    const [center] = buildCenterRows({ strikes: [row] });

    expect(center.call.instrumentId).toBe(11);
    expect(center.put.instrumentId).toBe(22);
    expect(center.call.moneyness).toBe("ITM");
    expect(center.put.moneyness).toBe("OTM");
  });

  it("a live overlay entry keyed by the CALL instrument_id never leaks into the put's values", () => {
    const row: StrikeRowOut = { strike_price: 100, call: side(11, 10, 100, "ATM"), put: side(22, 10, 100, "ATM") };
    const overlay = new Map([[11, { ltp: 555, oi: 777 }]]);
    const [center] = buildCenterRows({ strikes: [row] }, overlay);

    expect(center.call.ltp).toBe(555);
    expect(center.put.ltp).toBe(10); // unchanged - put's own instrument_id (22) never matched
  });

  it("a strike with no put instrument reports put.instrumentId null, never a fabricated value", () => {
    const row: StrikeRowOut = { strike_price: 100, call: side(11, 10, 100, "ATM"), put: { instrument_id: null, moneyness: null, live: null, slabs: [] } };
    const [center] = buildCenterRows({ strikes: [row] });
    expect(center.put.instrumentId).toBeNull();
    expect(center.put.ltp).toBeNull();
  });

  it("preserves strike order", () => {
    const rows: StrikeRowOut[] = [
      { strike_price: 200, call: side(1, 1, 1, "OTM"), put: side(2, 1, 1, "ITM") },
      { strike_price: 100, call: side(3, 1, 1, "ITM"), put: side(4, 1, 1, "OTM") },
    ];
    const centers = buildCenterRows({ strikes: rows });
    expect(centers.map((c) => c.strikePrice)).toEqual([200, 100]);
  });
});
