import { syncBuildupLabels, syncInstruments, syncSnapshots } from "../lib/api/endpoints";
import { syncInstrumentHistory, syncInstrumentMaster } from "../lib/sync/orchestrator";
import { getDb } from "./appSingletons";

const syncApi = { syncInstruments, syncSnapshots, syncBuildupLabels };

const INSTRUMENT_MASTER_RESYNC_MS = 5 * 60 * 1000;

let started = false;

/**
 * Kicks off the desktop <-> VPS sync loop described in docs/SYNC_CONTRACT.md's "Suggested
 * desktop sync loop": instrument-master metadata is synced on start and then periodically
 * (cheap, full-universe scope - see orchestrator.ts); per-instrument history is synced
 * on-demand via syncWatchedInstrumentHistory below, called by windows as they load symbols a
 * user actually watches (never eagerly for the whole universe).
 *
 * Best-effort throughout: every call is wrapped so a VPS being temporarily unreachable never
 * throws into a component's render path - the local SQLite cache simply stays at whatever it
 * last successfully synced, and offline reads (see lib/db/sqlite.ts's searchCachedInstruments/
 * queryOfflineSnapshots) keep working from that last-known state.
 */
export function startBackgroundSync(): void {
  if (started) return;
  started = true;

  const runInstrumentMasterSync = async () => {
    try {
      const db = await getDb();
      await syncInstrumentMaster(db, syncApi);
    } catch (err) {
      console.warn("Background instrument-master sync failed (will retry later):", err);
    }
  };

  void runInstrumentMasterSync();
  setInterval(() => void runInstrumentMasterSync(), INSTRUMENT_MASTER_RESYNC_MS);
}

/** Syncs 5-minute snapshot + buildup history for one watched instrument, in the background,
 * without blocking whatever UI triggered it. Called by Market Watch/Futures/Option Chain windows
 * once they know which instrument_ids a user is actually watching. */
export function syncWatchedInstrumentHistory(instrumentId: number): void {
  void (async () => {
    try {
      const db = await getDb();
      await syncInstrumentHistory(db, syncApi, instrumentId);
    } catch (err) {
      console.warn(`Background history sync failed for instrument ${instrumentId} (will retry next trigger):`, err);
    }
  })();
}
