/** Mirrors backend/app/api/schemas.py exactly - field-for-field, so the JSON the backend
 * actually returns needs no translation layer here. Keep in sync manually on either side. */

export interface InstrumentOut {
  instrument_id: number;
  exchange_segment: string;
  broker_instrument_key: string;
  trading_symbol: string;
  underlying_symbol: string;
  underlying_key: string | null;
  instrument_type: "EQ" | "INDEX" | "FUT" | "CE" | "PE";
  expiry_date: string | null;
  strike_price: number;
  option_type: "CE" | "PE" | "NA";
  lot_size: number | null;
  is_active: boolean;
  updated_at: string;
}

export interface SnapshotOut {
  instrument_id: number;
  snapshot_ts: string;
  ltp: number | null;
  oi: number | null;
  volume: number | null;
  data_quality: "ok" | "stale" | "missing";
}

export interface BuildupOut {
  snapshot_ts: string;
  interval_minutes: number;
  label: BuildupCode;
  oi_change_pct: number | null;
  reliable: boolean;
  oi: number | null;
  previous_oi: number | null;
  oi_diff: number | null;
  traded_contracts: number | null;
}

export type BuildupCode = "SLB" | "LB" | "NB" | "SB" | "SSB" | "LU" | "SC";

export interface SlabPointOut {
  snapshot_ts: string;
  ltp: number | null;
  oi: number | null;
  data_quality: string;
  oi_diff: number | null;
  traded_contracts: number | null;
  oi_change_pct: number | null;
  label: BuildupCode | null;
  reliable: boolean | null;
}

export interface SideDataOut {
  instrument_id: number | null;
  moneyness: "ITM" | "ATM" | "OTM" | null;
  live: SlabPointOut | null;
  slabs: SlabPointOut[];
}

export interface StrikeRowOut {
  strike_price: number;
  call: SideDataOut;
  put: SideDataOut;
}

export interface FuturesDataOut {
  instrument_id: number | null;
  trading_symbol: string | null;
  expiry: string | null;
  live: SlabPointOut | null;
  slabs: SlabPointOut[];
  prev_close: number | null;
  prev_day_oi: number | null;
  day_oi_change: number | null;
  day_oi_change_pct: number | null;
  day_buildup: BuildupCode | null;
}

export interface OptionChainOut {
  underlying_symbol: string;
  expiry: string;
  interval_minutes: number;
  spot: number | null;
  spot_quality: string;
  spot_instrument_id: number | null;
  time_slabs: string[];
  strikes: StrikeRowOut[];
  futures: FuturesDataOut;
}

export interface QuoteOut {
  instrument_id: number;
  ltp: number | null;
  oi: number | null;
  volume: number | null;
  connection_state: string;
  source: "live" | "last_snapshot";
}

export interface DayReferenceOut {
  instrument_id: number;
  prev_close: number | null;
  prev_oi: number | null;
}

export interface SyncPageOut {
  items: Record<string, unknown>[];
  next_watermark: string;
  has_more: boolean;
}

export interface WatchlistOut {
  watchlist_id: number;
  name: string;
  instrument_ids: number[];
}
