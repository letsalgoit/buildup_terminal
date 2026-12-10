import { beforeEach, describe, expect, it } from "vitest";
import { createSqljsDriver } from "../../test/sqljsDriver";
import type { SqlDriver } from "../db/driver";
import { getWatermark, initSchema } from "../db/sqlite";
import { syncInstrumentHistory, syncInstrumentMaster, type SyncApi } from "./orchestrator";
import type { SyncPageOut } from "../api/types";

describe("sync orchestrator - watermark-based delta sync against real SQLite", () => {
  let driver: SqlDriver;

  beforeEach(async () => {
    driver = await createSqljsDriver();
    await initSchema(driver);
  });

  it("pages through multiple has_more pages and persists the final watermark", async () => {
    const page1: SyncPageOut = {
      items: [{ instrument_id: 1, exchange_segment: "NSE_FO", broker_instrument_key: "k1", trading_symbol: "A", underlying_symbol: "A", underlying_key: null, instrument_type: "FUT", expiry_date: null, strike_price: -1, option_type: "NA", lot_size: 1, is_active: true, updated_at: "2026-01-01T00:00:00|1" }],
      next_watermark: "2026-01-01T00:00:00|1",
      has_more: true,
    };
    const page2: SyncPageOut = {
      items: [{ instrument_id: 2, exchange_segment: "NSE_FO", broker_instrument_key: "k2", trading_symbol: "B", underlying_symbol: "B", underlying_key: null, instrument_type: "FUT", expiry_date: null, strike_price: -1, option_type: "NA", lot_size: 1, is_active: true, updated_at: "2026-01-01T00:00:01|2" }],
      next_watermark: "2026-01-01T00:00:01|2",
      has_more: false,
    };
    let call = 0;
    const api: SyncApi = {
      syncInstruments: async () => (call++ === 0 ? page1 : page2),
      syncSnapshots: async () => ({ items: [], next_watermark: "", has_more: false }),
      syncBuildupLabels: async () => ({ items: [], next_watermark: "", has_more: false }),
    };

    await syncInstrumentMaster(driver, api);

    const rows = await driver.select<{ n: number }>("SELECT COUNT(*) as n FROM instruments");
    expect(rows[0].n).toBe(2);
    expect(await getWatermark(driver, "instruments")).toBe("2026-01-01T00:00:01|2");
  });

  it("resumes from the persisted watermark on a second sync run, not from scratch", async () => {
    let requestedSince: (string | undefined)[] = [];
    const api: SyncApi = {
      syncInstruments: async (since) => {
        requestedSince.push(since);
        return { items: [], next_watermark: since ?? "0|0", has_more: false };
      },
      syncSnapshots: async () => ({ items: [], next_watermark: "", has_more: false }),
      syncBuildupLabels: async () => ({ items: [], next_watermark: "", has_more: false }),
    };

    await syncInstrumentMaster(driver, api); // first run: since=undefined
    await syncInstrumentMaster(driver, api); // second run: must resume from persisted watermark

    expect(requestedSince[0]).toBeUndefined();
    expect(requestedSince[1]).toBe("0|0");
  });

  it("per-instrument history sync keeps independent watermarks (compound cursor stays valid)", async () => {
    const calls: { snapshots: number[][]; buildup: number[][] } = { snapshots: [], buildup: [] };
    const api: SyncApi = {
      syncInstruments: async () => ({ items: [], next_watermark: "", has_more: false }),
      syncSnapshots: async (ids) => {
        calls.snapshots.push(ids);
        return {
          items: [{ instrument_id: ids[0], snapshot_ts: "2026-01-05T09:15:00", ltp: 100, oi: 10, volume: 5, data_quality: "ok" }],
          next_watermark: "2026-01-05T09:15:00|" + ids[0],
          has_more: false,
        };
      },
      syncBuildupLabels: async (ids, interval) => {
        calls.buildup.push(ids);
        return {
          items: [{ instrument_id: ids[0], snapshot_ts: "2026-01-05T09:15:00", interval_minutes: interval, label: "LB", oi_change_pct: 1, reliable: true, oi_diff: 1, traded_contracts: 1 }],
          next_watermark: "2026-01-05T09:15:00|" + ids[0],
          has_more: false,
        };
      },
    };

    await syncInstrumentHistory(driver, api, 101);
    await syncInstrumentHistory(driver, api, 202);

    // Each instrument's history sync requests exactly its own id, never a mixed set - this is
    // what keeps the (snapshot_ts, instrument_id) compound cursor meaningful per orchestrator.ts's
    // own docstring.
    expect(calls.snapshots).toEqual([[101], [202]]);
    expect(await getWatermark(driver, "snapshots:101")).toBe("2026-01-05T09:15:00|101");
    expect(await getWatermark(driver, "snapshots:202")).toBe("2026-01-05T09:15:00|202");
    expect(await getWatermark(driver, "buildup:101:5")).toBe("2026-01-05T09:15:00|101");

    const snapRows = await driver.select<{ n: number }>("SELECT COUNT(*) as n FROM snapshots");
    expect(snapRows[0].n).toBe(2);
  });
});
