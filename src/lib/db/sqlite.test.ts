import { beforeEach, describe, expect, it } from "vitest";
import { createSqljsDriver } from "../../test/sqljsDriver";
import type { SqlDriver } from "./driver";
import { getWatermark, initSchema, queryOfflineSnapshots, searchCachedInstruments, setWatermark, upsertBuildupLabels, upsertInstruments, upsertSnapshots } from "./sqlite";

describe("sqlite local cache (real SQLite via sql.js, not a fake)", () => {
  let driver: SqlDriver;

  beforeEach(async () => {
    driver = await createSqljsDriver();
    await initSchema(driver);
  });

  it("upserts instruments and supports offline search", async () => {
    await upsertInstruments(driver, [
      {
        instrument_id: 1,
        exchange_segment: "NSE_FO",
        broker_instrument_key: "NSE_FO|1",
        trading_symbol: "ABCAPITAL",
        underlying_symbol: "ABCAPITAL",
        underlying_key: null,
        instrument_type: "FUT",
        expiry_date: "2026-01-29",
        strike_price: -1,
        option_type: "NA",
        lot_size: 4000,
        is_active: true,
        updated_at: "2026-01-01T00:00:00Z",
      },
    ]);
    const results = await searchCachedInstruments(driver, "abcap");
    expect(results).toHaveLength(1);
    expect(results[0].underlying_symbol).toBe("ABCAPITAL");
  });

  it("upsert is idempotent - re-applying the same row is a no-op, not a duplicate", async () => {
    const row = {
      instrument_id: 1,
      exchange_segment: "NSE_FO",
      broker_instrument_key: "NSE_FO|1",
      trading_symbol: "X",
      underlying_symbol: "X",
      underlying_key: null,
      instrument_type: "FUT",
      expiry_date: null,
      strike_price: -1,
      option_type: "NA",
      lot_size: 1,
      is_active: true,
      updated_at: "2026-01-01T00:00:00Z",
    };
    await upsertInstruments(driver, [row]);
    await upsertInstruments(driver, [row]);
    const all = await driver.select<{ n: number }>("SELECT COUNT(*) as n FROM instruments");
    expect(all[0].n).toBe(1);
  });

  it("upserts snapshots and queries them back by day range - offline historical read", async () => {
    await upsertSnapshots(driver, [
      { instrument_id: 1, snapshot_ts: "2026-01-05T09:15:00Z", ltp: 100.5, oi: 1000, volume: 500, data_quality: "ok" },
      { instrument_id: 1, snapshot_ts: "2026-01-05T09:20:00Z", ltp: 101.0, oi: 1100, volume: 600, data_quality: "ok" },
      { instrument_id: 1, snapshot_ts: "2026-01-06T09:15:00Z", ltp: 200.0, oi: 2000, volume: 700, data_quality: "ok" },
    ]);
    const rows = await queryOfflineSnapshots(driver, 1, "2026-01-05T00:00:00Z", "2026-01-05T23:59:59Z");
    expect(rows).toHaveLength(2);
    expect(rows[0].ltp).toBe(100.5);
    expect(rows[1].ltp).toBe(101.0);
  });

  it("upserts buildup labels with reliable flag and nullable metrics", async () => {
    await upsertBuildupLabels(driver, [
      {
        instrument_id: 1,
        snapshot_ts: "2026-01-05T09:20:00Z",
        interval_minutes: 5,
        label: "LB",
        oi_change_pct: 10.0,
        reliable: true,
        oi_diff: 100,
        traded_contracts: 500,
      },
    ]);
    const rows = await driver.select<{ label: string; reliable: number }>("SELECT label, reliable FROM buildup_labels");
    expect(rows[0].label).toBe("LB");
    expect(rows[0].reliable).toBe(1);
  });

  it("persists and retrieves sync watermarks per scope independently", async () => {
    await setWatermark(driver, "instruments", "2026-01-01T00:00:00Z|100");
    await setWatermark(driver, "snapshots:1", "2026-01-05T09:20:00Z|1");
    expect(await getWatermark(driver, "instruments")).toBe("2026-01-01T00:00:00Z|100");
    expect(await getWatermark(driver, "snapshots:1")).toBe("2026-01-05T09:20:00Z|1");
    expect(await getWatermark(driver, "snapshots:2")).toBeUndefined();
  });

  it("watermark update overwrites, never duplicates", async () => {
    await setWatermark(driver, "instruments", "A");
    await setWatermark(driver, "instruments", "B");
    const rows = await driver.select<{ n: number }>("SELECT COUNT(*) as n FROM sync_state WHERE scope='instruments'");
    expect(rows[0].n).toBe(1);
    expect(await getWatermark(driver, "instruments")).toBe("B");
  });
});
