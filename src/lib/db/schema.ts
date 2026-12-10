/**
 * Local SQLite cache schema - deliberately a SUBSET of the VPS's PostgreSQL schema, scoped to
 * "the symbols the user actually watches" (docs/SYNC_CONTRACT.md), never a full-universe mirror.
 * Column shapes mirror backend/app/api/schemas.py's sync item shapes field-for-field so upserts
 * are a direct passthrough, no translation layer.
 */
export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS instruments (
    instrument_id INTEGER PRIMARY KEY,
    exchange_segment TEXT NOT NULL,
    broker_instrument_key TEXT NOT NULL,
    trading_symbol TEXT NOT NULL,
    underlying_symbol TEXT NOT NULL,
    underlying_key TEXT,
    instrument_type TEXT NOT NULL,
    expiry_date TEXT,
    strike_price REAL NOT NULL,
    option_type TEXT NOT NULL,
    lot_size INTEGER,
    is_active INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ix_instruments_underlying ON instruments(underlying_symbol)`,

  `CREATE TABLE IF NOT EXISTS snapshots (
    instrument_id INTEGER NOT NULL,
    snapshot_ts TEXT NOT NULL,
    ltp REAL,
    oi INTEGER,
    volume INTEGER,
    data_quality TEXT NOT NULL,
    PRIMARY KEY (instrument_id, snapshot_ts)
  )`,

  `CREATE TABLE IF NOT EXISTS buildup_labels (
    instrument_id INTEGER NOT NULL,
    snapshot_ts TEXT NOT NULL,
    interval_minutes INTEGER NOT NULL,
    label TEXT NOT NULL,
    oi_change_pct REAL,
    reliable INTEGER NOT NULL,
    oi_diff INTEGER,
    traded_contracts INTEGER,
    PRIMARY KEY (instrument_id, snapshot_ts, interval_minutes)
  )`,

  // scope: 'instruments' (global) | 'snapshots:{instrument_id}' | 'buildup:{instrument_id}:{interval_minutes}'
  // - see lib/sync/orchestrator.ts for why per-instrument scoping was chosen over a single
  // growing-set watermark (the compound (snapshot_ts, instrument_id) sync cursor only stays
  // consistent when the SAME instrument_id set is requested on every page of one sync run).
  `CREATE TABLE IF NOT EXISTS sync_state (
    scope TEXT PRIMARY KEY,
    watermark TEXT NOT NULL
  )`,
];
