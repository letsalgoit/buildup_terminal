import { beforeEach, describe, expect, it } from "vitest";
import { createSqljsDriver } from "../../test/sqljsDriver";
import type { SqlDriver } from "../db/driver";
import { initSchema, upsertBuildupLabels, upsertInstruments, upsertSnapshots } from "../db/sqlite";
import { buildOfflineOptionChain, OfflineIntervalUnsupported, resolveOfflineExpiries } from "./offlineOptionChain";

// All timestamps in UTC (…Z) exactly as the sync path stores them. 5-minute boundaries anchored
// at the day's first snapshot (04:00Z = market open in this fixture).
const DAY = "2026-09-23";
const LOT = 100;

function inst(over: Record<string, unknown>): Record<string, unknown> {
  return {
    instrument_id: 0,
    exchange_segment: "NSE_FO",
    broker_instrument_key: "NSE_FO|0",
    trading_symbol: "X",
    underlying_symbol: "ACME",
    underlying_key: null,
    instrument_type: "CE",
    expiry_date: "2026-09-29",
    strike_price: 100,
    option_type: "CE",
    lot_size: LOT,
    is_active: true,
    updated_at: "2026-09-01T00:00:00Z",
    ...over,
  };
}

describe("buildOfflineOptionChain (real SQLite, offline reconstruction)", () => {
  let driver: SqlDriver;

  beforeEach(async () => {
    driver = await createSqljsDriver();
    await initSchema(driver);

    await upsertInstruments(driver, [
      inst({ instrument_id: 10, instrument_type: "FUT", option_type: "NA", strike_price: -1, broker_instrument_key: "NSE_FO|10", trading_symbol: "ACME FUT" }),
      inst({ instrument_id: 20, instrument_type: "CE", option_type: "CE", strike_price: 100, broker_instrument_key: "NSE_FO|20", trading_symbol: "ACME 100 CE" }),
      inst({ instrument_id: 21, instrument_type: "PE", option_type: "PE", strike_price: 100, broker_instrument_key: "NSE_FO|21", trading_symbol: "ACME 100 PE" }),
      inst({ instrument_id: 22, instrument_type: "CE", option_type: "CE", strike_price: 110, broker_instrument_key: "NSE_FO|22", trading_symbol: "ACME 110 CE" }),
    ]);

    // Prev-day close/OI reference for the future (a snapshot strictly before the day).
    await upsertSnapshots(driver, [
      { instrument_id: 10, snapshot_ts: "2026-09-22T10:00:00+00:00", ltp: 500, oi: 100000, volume: 0, data_quality: "ok" },
    ]);

    // Two 5-minute boundaries on the day for the future: 04:00 and 04:05.
    await upsertSnapshots(driver, [
      { instrument_id: 10, snapshot_ts: "2026-09-23T04:00:00+00:00", ltp: 510, oi: 110000, volume: 10, data_quality: "ok" },
      { instrument_id: 10, snapshot_ts: "2026-09-23T04:05:00+00:00", ltp: 515, oi: 120000, volume: 20, data_quality: "ok" },
      { instrument_id: 20, snapshot_ts: "2026-09-23T04:00:00+00:00", ltp: 12, oi: 5000, volume: 1, data_quality: "ok" },
      { instrument_id: 20, snapshot_ts: "2026-09-23T04:05:00+00:00", ltp: 14, oi: 5500, volume: 2, data_quality: "ok" },
    ]);
    // A non-boundary interleaved 3-minute row (04:03) that must be excluded at interval=5.
    await upsertSnapshots(driver, [
      { instrument_id: 10, snapshot_ts: "2026-09-23T04:03:00+00:00", ltp: 999, oi: 999999, volume: 99, data_quality: "ok" },
    ]);

    await upsertBuildupLabels(driver, [
      { instrument_id: 10, snapshot_ts: "2026-09-23T04:05:00+00:00", interval_minutes: 5, label: "LB", oi_change_pct: 9.09, reliable: true, oi_diff: 10000, traded_contracts: 10 },
      { instrument_id: 20, snapshot_ts: "2026-09-23T04:05:00+00:00", interval_minutes: 5, label: "LB", oi_change_pct: 10, reliable: true, oi_diff: 500, traded_contracts: 1 },
    ]);
  });

  it("reconstructs the chain from cache, boundary-filtered, OI in lots", async () => {
    const chain = await buildOfflineOptionChain(driver, { symbol: "ACME", optExpiry: "2026-09-29", futExpiry: "2026-09-29", day: DAY, interval: 5 });

    expect(chain.underlying_symbol).toBe("ACME");
    expect(chain.interval_minutes).toBe(5);
    // Two 5-min boundaries only - the 04:03 interleaved row is excluded.
    expect(chain.futures.slabs.map((s) => s.snapshot_ts)).toEqual(["2026-09-23T04:00:00+00:00", "2026-09-23T04:05:00+00:00"]);
    // OI shown in lots: 110000 / 100 = 1100.
    expect(chain.futures.slabs[0].oi).toBe(1100);
    // Label attached from buildup_labels on the 04:05 boundary.
    expect(chain.futures.slabs[1].label).toBe("LB");
    expect(chain.futures.slabs[1].reliable).toBe(true);
    // Day summary: prev_close 500 -> 515 (up), prev_oi 100000 -> 120000 (up) => LB.
    expect(chain.futures.prev_close).toBe(500);
    expect(chain.futures.prev_day_oi).toBe(1000); // 100000/100 lots
    expect(chain.futures.day_buildup).toBe("LB");
    // No live component offline.
    expect(chain.futures.live).toBeNull();

    // Strikes present with call/put, 110 CE has no snapshots so empty slabs but still listed.
    const strike100 = chain.strikes.find((s) => s.strike_price === 100)!;
    expect(strike100.call.slabs).toHaveLength(2);
    expect(strike100.call.slabs[1].oi).toBe(55); // 5500/100
    expect(strike100.put.instrument_id).toBe(21);
  });

  it("rejects unsupported intervals (15/30m) rather than silently returning wrong data", async () => {
    await expect(
      buildOfflineOptionChain(driver, { symbol: "ACME", optExpiry: "2026-09-29", futExpiry: "2026-09-29", day: DAY, interval: 15 }),
    ).rejects.toBeInstanceOf(OfflineIntervalUnsupported);
  });

  it("resolveOfflineExpiries returns the nearest cached option and future expiry", async () => {
    const { optExpiry, futExpiry } = await resolveOfflineExpiries(driver, "ACME");
    expect(optExpiry).toBe("2026-09-29");
    expect(futExpiry).toBe("2026-09-29");
  });
});
