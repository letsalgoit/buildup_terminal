import type { SqlDriver } from "../db/driver";
import { getWatermark, setWatermark, upsertBuildupLabels, upsertInstruments, upsertSnapshots } from "../db/sqlite";
import type { SyncPageOut } from "../api/types";
import { syncAllPages } from "./syncClient";

export interface SyncApi {
  syncInstruments: (since?: string, limit?: number) => Promise<SyncPageOut>;
  syncSnapshots: (instrumentIds: number[], since?: string, limit?: number) => Promise<SyncPageOut>;
  syncBuildupLabels: (instrumentIds: number[], intervalMinutes: number, since?: string, limit?: number) => Promise<SyncPageOut>;
}

const INSTRUMENTS_SCOPE = "instruments";

/** Full-universe instrument identity/activation sync - see docs/SYNC_CONTRACT.md: this is the
 * one endpoint that IS a "sync everything routinely" surface (metadata only, cheap at this
 * scale). Safe to call on every app start / periodically. */
export async function syncInstrumentMaster(driver: SqlDriver, api: SyncApi): Promise<void> {
  const since = await getWatermark(driver, INSTRUMENTS_SCOPE);
  const finalWatermark = await syncAllPages(
    (cursor) => api.syncInstruments(cursor),
    since,
    (items) => upsertInstruments(driver, items),
  );
  await setWatermark(driver, INSTRUMENTS_SCOPE, finalWatermark);
}

/**
 * Per-instrument historical sync (snapshots + 5-minute buildup labels), scoped to exactly one
 * instrument_id - "the symbols the user actually watches", never the full universe
 * (docs/ARCHITECTURE_PLAN.md §H/§K). Watermark is tracked per-instrument (scope
 * `snapshots:{id}` / `buildup:{id}:{interval}`) rather than per watched-set, because the sync
 * endpoint's compound (snapshot_ts, instrument_id) cursor is only meaningful for a FIXED
 * instrument_ids request across a whole paging run - tracking one watermark per instrument
 * sidesteps that entirely: each instrument's own sync run always requests instrument_ids=[id].
 */
export async function syncInstrumentHistory(driver: SqlDriver, api: SyncApi, instrumentId: number, intervalMinutes = 5): Promise<void> {
  const snapshotScope = `snapshots:${instrumentId}`;
  const buildupScope = `buildup:${instrumentId}:${intervalMinutes}`;

  const snapshotSince = await getWatermark(driver, snapshotScope);
  const finalSnapshotWatermark = await syncAllPages(
    (cursor) => api.syncSnapshots([instrumentId], cursor),
    snapshotSince,
    (items) => upsertSnapshots(driver, items),
  );
  await setWatermark(driver, snapshotScope, finalSnapshotWatermark);

  const buildupSince = await getWatermark(driver, buildupScope);
  const finalBuildupWatermark = await syncAllPages(
    (cursor) => api.syncBuildupLabels([instrumentId], intervalMinutes, cursor),
    buildupSince,
    (items) => upsertBuildupLabels(driver, items),
  );
  await setWatermark(driver, buildupScope, finalBuildupWatermark);
}
