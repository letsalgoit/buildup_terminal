import type { SqlDriver } from "./driver";
import { SCHEMA_STATEMENTS } from "./schema";

export async function initSchema(driver: SqlDriver): Promise<void> {
  for (const stmt of SCHEMA_STATEMENTS) {
    await driver.execute(stmt);
  }
}

export async function getWatermark(driver: SqlDriver, scope: string): Promise<string | undefined> {
  const rows = await driver.select<{ watermark: string }>("SELECT watermark FROM sync_state WHERE scope = ?", [scope]);
  return rows[0]?.watermark;
}

export async function setWatermark(driver: SqlDriver, scope: string, watermark: string): Promise<void> {
  await driver.execute("INSERT OR REPLACE INTO sync_state (scope, watermark) VALUES (?, ?)", [scope, watermark]);
}

/** Upserts by instrument_id (the same durable identity Postgres uses) - idempotent, safe to
 * re-apply a re-requested sync page after a dropped connection (docs/SYNC_CONTRACT.md). */
export async function upsertInstruments(driver: SqlDriver, items: Record<string, unknown>[]): Promise<void> {
  for (const it of items) {
    await driver.execute(
      `INSERT OR REPLACE INTO instruments
        (instrument_id, exchange_segment, broker_instrument_key, trading_symbol, underlying_symbol,
         underlying_key, instrument_type, expiry_date, strike_price, option_type, lot_size, is_active, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        it.instrument_id,
        it.exchange_segment,
        it.broker_instrument_key,
        it.trading_symbol,
        it.underlying_symbol,
        it.underlying_key ?? null,
        it.instrument_type,
        it.expiry_date ?? null,
        it.strike_price,
        it.option_type,
        it.lot_size ?? null,
        it.is_active ? 1 : 0,
        it.updated_at,
      ],
    );
  }
}

/** Upserts by (instrument_id, snapshot_ts) - the same primary key PostgreSQL uses. */
export async function upsertSnapshots(driver: SqlDriver, items: Record<string, unknown>[]): Promise<void> {
  for (const it of items) {
    await driver.execute(
      `INSERT OR REPLACE INTO snapshots (instrument_id, snapshot_ts, ltp, oi, volume, data_quality)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [it.instrument_id, it.snapshot_ts, it.ltp ?? null, it.oi ?? null, it.volume ?? null, it.data_quality],
    );
  }
}

/** Upserts by (instrument_id, snapshot_ts, interval_minutes). */
export async function upsertBuildupLabels(driver: SqlDriver, items: Record<string, unknown>[]): Promise<void> {
  for (const it of items) {
    await driver.execute(
      `INSERT OR REPLACE INTO buildup_labels
        (instrument_id, snapshot_ts, interval_minutes, label, oi_change_pct, reliable, oi_diff, traded_contracts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        it.instrument_id,
        it.snapshot_ts,
        it.interval_minutes,
        it.label,
        it.oi_change_pct ?? null,
        it.reliable ? 1 : 0,
        it.oi_diff ?? null,
        it.traded_contracts ?? null,
      ],
    );
  }
}

export interface CachedSnapshotRow {
  instrument_id: number;
  snapshot_ts: string;
  ltp: number | null;
  oi: number | null;
  volume: number | null;
  data_quality: string;
}

/** Offline historical read - exactly what a desktop client uses when the VPS/WS is unreachable
 * (docs/ARCHITECTURE_PLAN.md: "Desktop must be able to use already-synced historical data
 * offline"). Reads only from the local cache; never touches the network. */
export async function queryOfflineSnapshots(driver: SqlDriver, instrumentId: number, dayStartIso: string, dayEndIso: string): Promise<CachedSnapshotRow[]> {
  return driver.select<CachedSnapshotRow>(
    `SELECT instrument_id, snapshot_ts, ltp, oi, volume, data_quality FROM snapshots
     WHERE instrument_id = ? AND snapshot_ts >= ? AND snapshot_ts <= ?
     ORDER BY snapshot_ts`,
    [instrumentId, dayStartIso, dayEndIso],
  );
}

export interface CachedInstrumentRow {
  instrument_id: number;
  underlying_symbol: string;
  trading_symbol: string;
  instrument_type: string;
  is_active: number;
}

export interface CachedInstrumentFullRow {
  instrument_id: number;
  underlying_symbol: string;
  trading_symbol: string;
  instrument_type: string;
  expiry_date: string | null;
  strike_price: number;
  option_type: string;
  lot_size: number | null;
  is_active: number;
}

export async function queryOfflineInstrumentsForSymbol(driver: SqlDriver, symbol: string): Promise<CachedInstrumentFullRow[]> {
  return driver.select<CachedInstrumentFullRow>(
    `SELECT instrument_id, underlying_symbol, trading_symbol, instrument_type, expiry_date, strike_price, option_type, lot_size, is_active
     FROM instruments WHERE underlying_symbol = ? AND is_active = 1`,
    [symbol],
  );
}

export interface CachedBuildupRow {
  instrument_id: number;
  snapshot_ts: string;
  interval_minutes: number;
  label: string;
  oi_change_pct: number | null;
  reliable: number;
  oi_diff: number | null;
  traded_contracts: number | null;
}

export async function queryOfflineBuildupLabels(
  driver: SqlDriver, instrumentId: number, interval: number, dayStartIso: string, dayEndIso: string,
): Promise<CachedBuildupRow[]> {
  return driver.select<CachedBuildupRow>(
    `SELECT instrument_id, snapshot_ts, interval_minutes, label, oi_change_pct, reliable, oi_diff, traded_contracts
     FROM buildup_labels
     WHERE instrument_id = ? AND interval_minutes = ? AND snapshot_ts >= ? AND snapshot_ts <= ?
     ORDER BY snapshot_ts`,
    [instrumentId, interval, dayStartIso, dayEndIso],
  );
}

export async function queryOfflinePrevDayValue(
  driver: SqlDriver, instrumentId: number, field: "ltp" | "oi", beforeIso: string,
): Promise<number | null> {
  const rows = await driver.select<Record<string, number | null>>(
    `SELECT ${field} FROM snapshots WHERE instrument_id = ? AND snapshot_ts < ? ORDER BY snapshot_ts DESC LIMIT 1`,
    [instrumentId, beforeIso],
  );
  return rows[0]?.[field] ?? null;
}

export async function searchCachedInstruments(driver: SqlDriver, query: string, limit = 25): Promise<CachedInstrumentRow[]> {
  const like = `%${query.toUpperCase()}%`;
  return driver.select<CachedInstrumentRow>(
    `SELECT instrument_id, underlying_symbol, trading_symbol, instrument_type, is_active FROM instruments
     WHERE is_active = 1 AND (UPPER(underlying_symbol) LIKE ? OR UPPER(trading_symbol) LIKE ?)
     ORDER BY underlying_symbol LIMIT ?`,
    [like, like, limit],
  );
}
