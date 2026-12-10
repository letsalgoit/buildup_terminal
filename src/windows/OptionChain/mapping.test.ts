import { describe, expect, it } from "vitest";
import type { OptionChainOut, SideDataOut, StrikeRowOut } from "../../lib/api/types";
import { applyLiveTickToRows, toMirroredRow, toMirroredRows } from "./mapping";

function side(instrumentId: number, ltp: number, oi: number, moneyness: SideDataOut["moneyness"]): SideDataOut {
  return {
    instrument_id: instrumentId,
    moneyness,
    live: { snapshot_ts: "2026-01-05T10:00:00", ltp, oi, data_quality: "ok", oi_diff: 1, traded_contracts: 1, oi_change_pct: 5, label: "LB", reliable: true },
    slabs: [],
  };
}

describe("Option chain mirrored mapping - call/put can never be transposed", () => {
  it("produces the exact mirrored column order for each side", () => {
    const row: StrikeRowOut = { strike_price: 100, call: side(1, 10, 100, "ATM"), put: side(2, 5, 200, "ATM") };
    const mirrored = toMirroredRow(row);

    expect(mirrored.callCells.map((c) => c.field)).toEqual(["buildup", "oiChng", "oi", "ltp", "moneyness"]);
    expect(mirrored.putCells.map((c) => c.field)).toEqual(["moneyness", "ltp", "oi", "oiChng", "buildup"]);
  });

  it("every call cell carries the call instrument_id, every put cell the put instrument_id - even with identical LTP/OI values on both sides", () => {
    // Adversarial: call and put happen to have the exact same live values - a positional/
    // parallel-array implementation could silently swap them without any visible test failure
    // unless instrument_id is checked explicitly, which is exactly what this test does.
    const row: StrikeRowOut = { strike_price: 100, call: side(11, 42, 999, "ITM"), put: side(22, 42, 999, "OTM") };
    const mirrored = toMirroredRow(row);

    expect(mirrored.callCells.every((c) => c.instrumentId === 11)).toBe(true);
    expect(mirrored.putCells.every((c) => c.instrumentId === 22)).toBe(true);
    // Moneyness must not have been swapped despite identical LTP/OI on both sides.
    expect(mirrored.callCells.find((c) => c.field === "moneyness")!.value).toBe("ITM");
    expect(mirrored.putCells.find((c) => c.field === "moneyness")!.value).toBe("OTM");
  });

  it("a live tick for the CALL instrument_id never touches the PUT cells, even at the same strike", () => {
    const row: StrikeRowOut = { strike_price: 100, call: side(11, 10, 100, "ATM"), put: side(22, 10, 100, "ATM") };
    let mirrored = [toMirroredRow(row)];

    mirrored = applyLiveTickToRows(mirrored, 11, { ltp: 555, oi: 777 });

    const callLtp = mirrored[0].callCells.find((c) => c.field === "ltp")!.value;
    const putLtp = mirrored[0].putCells.find((c) => c.field === "ltp")!.value;
    expect(callLtp).toBe(555);
    expect(putLtp).toBe(10); // unchanged - the put's own instrument_id (22) never matched
  });

  it("a strike with only a call instrument (no put listed) reports put.instrument_id null, not a fabricated value", () => {
    const row: StrikeRowOut = {
      strike_price: 100,
      call: side(11, 10, 100, "ATM"),
      put: { instrument_id: null, moneyness: null, live: null, slabs: [] },
    };
    const mirrored = toMirroredRow(row);
    expect(mirrored.putCells.every((c) => c.instrumentId === null)).toBe(true);
    expect(mirrored.putCells.find((c) => c.field === "ltp")!.value).toBeNull();
  });

  it("toMirroredRows preserves strike order from the backend response (center column integrity)", () => {
    const chain: OptionChainOut = {
      underlying_symbol: "NIFTY",
      expiry: "2026-01-29",
      interval_minutes: 5,
      spot: 21000,
      spot_quality: "ok",
      spot_instrument_id: 1,
      time_slabs: [],
      strikes: [
        { strike_price: 20900, call: side(1, 1, 1, "ITM"), put: side(2, 1, 1, "OTM") },
        { strike_price: 21000, call: side(3, 1, 1, "ATM"), put: side(4, 1, 1, "ATM") },
        { strike_price: 21100, call: side(5, 1, 1, "OTM"), put: side(6, 1, 1, "ITM") },
      ],
      futures: { instrument_id: null, trading_symbol: null, expiry: null, live: null, slabs: [], prev_close: null, prev_day_oi: null, day_oi_change: null, day_oi_change_pct: null, day_buildup: null },
    };
    const rows = toMirroredRows(chain);
    expect(rows.map((r) => r.strikePrice)).toEqual([20900, 21000, 21100]);
  });
});
