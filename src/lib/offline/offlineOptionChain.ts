import type { SqlDriver } from "../db/driver";
import {
  queryOfflineBuildupLabels,
  queryOfflineInstrumentsForSymbol,
  queryOfflinePrevDayValue,
  queryOfflineSnapshots,
  type CachedBuildupRow,
  type CachedInstrumentFullRow,
  type CachedSnapshotRow,
} from "../db/sqlite";
import { classifyBuildup } from "../buildup/classify";
import type { BuildupCode, FuturesDataOut, OptionChainOut, SideDataOut, SlabPointOut } from "../api/types";

/**
 * Scoped offline reconstruction of the option chain from the local SQLite cache, for when the VPS
 * is unreachable (Back Result on a past day, or Live's last-synced state). Mirrors the server's
 * services/option_chain.py assembly but ONLY for the natively-persisted base intervals (3m/5m):
 * those slabs are a direct read of already-synced snapshots + precomputed buildup_labels, needing
 * no re-derivation. 15m/30m (server-side aggregation of 5m rows) is intentionally NOT supported
 * offline yet - callers should surface that and fall back to the base interval or a clear notice.
 *
 * There is no live component offline (no engine/WS): every `.live` is null and `spot` comes from
 * the last cached snapshot of the day. This matches how Back Result already renders on the server
 * for a completed past day.
 */

export const OFFLINE_SUPPORTED_INTERVALS = [3, 5];

export class OfflineIntervalUnsupported extends Error {}
export class OfflineNoData extends Error {}

function toLots(qty: number | null, lotSize: number | null): number | null {
  if (qty === null || !lotSize) return qty;
  return Math.trunc(qty / lotSize);
}

function classifyMoneyness(strike: number, atm: number | null, optionType: string): "ITM" | "ATM" | "OTM" | null {
  if (atm === null) return null;
  if (strike === atm) return "ATM";
  if (optionType === "CE") return strike < atm ? "ITM" : "OTM";
  return strike > atm ? "ITM" : "OTM";
}

/** nearest_strike port (atm_window.py): closest strike to spot, ties to the lower strike. */
function nearestStrike(sortedStrikes: number[], spot: number): number | null {
  if (sortedStrikes.length === 0) return null;
  let best = sortedStrikes[0];
  let bestDist = Math.abs(spot - best);
  for (const s of sortedStrikes) {
    const d = Math.abs(spot - s);
    if (d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}

function isBoundary(tsMs: number, dayStartMs: number, interval: number): boolean {
  const elapsedMin = Math.round((tsMs - dayStartMs) / 60000);
  return elapsedMin >= 0 && elapsedMin % interval === 0;
}

function buildSlabs(
  snaps: CachedSnapshotRow[],
  labelsByTs: Map<string, CachedBuildupRow>,
  dayStartMs: number,
  interval: number,
  lotSize: number | null,
): SlabPointOut[] {
  const points: SlabPointOut[] = [];
  for (const snap of snaps) {
    const tsMs = Date.parse(snap.snapshot_ts);
    if (!isBoundary(tsMs, dayStartMs, interval)) continue;
    const lbl = labelsByTs.get(snap.snapshot_ts);
    points.push({
      snapshot_ts: snap.snapshot_ts,
      ltp: snap.ltp,
      oi: toLots(snap.oi, lotSize),
      data_quality: snap.data_quality,
      oi_diff: lbl ? toLots(lbl.oi_diff, lotSize) : null,
      traded_contracts: lbl ? toLots(lbl.traded_contracts, lotSize) : null,
      oi_change_pct: lbl?.oi_change_pct ?? null,
      label: (lbl?.label as BuildupCode | undefined) ?? null,
      reliable: lbl ? lbl.reliable === 1 : null,
    });
  }
  return points;
}

interface OfflineChainParams {
  symbol: string;
  optExpiry: string; // YYYY-MM-DD
  futExpiry: string | null; // YYYY-MM-DD
  day: string; // YYYY-MM-DD (IST calendar day the user selected)
  interval: number;
}

export async function resolveOfflineExpiries(driver: SqlDriver, symbol: string): Promise<{ optExpiry: string | null; futExpiry: string | null }> {
  const instruments = await queryOfflineInstrumentsForSymbol(driver, symbol);
  const optSet = new Set<string>();
  const futSet = new Set<string>();
  for (const inst of instruments) {
    if (!inst.expiry_date) continue;
    if (inst.instrument_type === "CE" || inst.instrument_type === "PE") optSet.add(inst.expiry_date);
    else if (inst.instrument_type === "FUT") futSet.add(inst.expiry_date);
  }
  const opts = [...optSet].sort();
  const futs = [...futSet].sort();
  return { optExpiry: opts[0] ?? null, futExpiry: futs[0] ?? null };
}

export async function buildOfflineOptionChain(driver: SqlDriver, params: OfflineChainParams): Promise<OptionChainOut> {
  const { symbol, optExpiry, futExpiry, day, interval } = params;
  if (!OFFLINE_SUPPORTED_INTERVALS.includes(interval)) {
    throw new OfflineIntervalUnsupported(`Offline view supports only ${OFFLINE_SUPPORTED_INTERVALS.join("/")}m intervals`);
  }

  // Snapshots are stored as UTC ISO strings (…+00:00). NSE/most F&O trading hours for an IST day
  // fall on the same UTC calendar date, so a UTC-date bracket cleanly selects the day's rows via
  // lexicographic comparison. (Late-night MCX sessions that cross UTC midnight are a known scoped
  // limitation of this first offline cut.)
  const dayStartIso = `${day}T00:00:00+00:00`;
  const dayEndIso = `${day}T23:59:59.999999+00:00`;

  const instruments = await queryOfflineInstrumentsForSymbol(driver, symbol);
  if (instruments.length === 0) throw new OfflineNoData(`No cached instruments for ${symbol}`);

  const options = instruments.filter((i) => (i.instrument_type === "CE" || i.instrument_type === "PE") && i.expiry_date === optExpiry);
  const futs = instruments.filter((i) => i.instrument_type === "FUT");
  const fut = futExpiry ? futs.find((f) => f.expiry_date === futExpiry) ?? null : futs.sort((a, b) => (a.expiry_date ?? "").localeCompare(b.expiry_date ?? ""))[0] ?? null;
  const spotInst = instruments.find((i) => i.instrument_type === "EQ" || i.instrument_type === "INDEX") ?? null;

  if (options.length === 0 && fut === null) throw new OfflineNoData(`No cached option/future rows for ${symbol} ${optExpiry}`);

  const relevant: CachedInstrumentFullRow[] = [...options];
  if (fut) relevant.push(fut);
  if (spotInst) relevant.push(spotInst);

  // Fetch snapshots + labels for every relevant instrument up front.
  const snapsById = new Map<number, CachedSnapshotRow[]>();
  const labelsById = new Map<number, Map<string, CachedBuildupRow>>();
  let dayStartMs = Number.POSITIVE_INFINITY;
  await Promise.all(
    relevant.map(async (inst) => {
      const [snaps, labels] = await Promise.all([
        queryOfflineSnapshots(driver, inst.instrument_id, dayStartIso, dayEndIso),
        queryOfflineBuildupLabels(driver, inst.instrument_id, interval, dayStartIso, dayEndIso),
      ]);
      snapsById.set(inst.instrument_id, snaps);
      const byTs = new Map<string, CachedBuildupRow>();
      for (const l of labels) byTs.set(l.snapshot_ts, l);
      labelsById.set(inst.instrument_id, byTs);
      for (const s of snaps) {
        const ms = Date.parse(s.snapshot_ts);
        if (ms < dayStartMs) dayStartMs = ms;
      }
    }),
  );
  if (!Number.isFinite(dayStartMs)) throw new OfflineNoData(`No cached snapshots for ${symbol} on ${day}`);

  // Spot = last snapshot LTP of the day for the cash/index instrument (or the future if none).
  let spot: number | null = null;
  let spotQuality = "missing";
  const spotSource = spotInst ?? fut;
  if (spotSource) {
    const snaps = snapsById.get(spotSource.instrument_id) ?? [];
    for (let i = snaps.length - 1; i >= 0; i--) {
      if (snaps[i].ltp !== null) {
        spot = snaps[i].ltp;
        spotQuality = snaps[i].data_quality;
        break;
      }
    }
  }

  const strikesSorted = [...new Set(options.filter((o) => o.strike_price >= 0).map((o) => o.strike_price))].sort((a, b) => a - b);
  const atm = spot !== null ? nearestStrike(strikesSorted, spot) : null;

  const timeSlabs: string[] = [];
  const sideData = (inst: CachedInstrumentFullRow | undefined): SideDataOut => {
    if (!inst) return { instrument_id: null, moneyness: null, live: null, slabs: [] };
    const slabs = buildSlabs(snapsById.get(inst.instrument_id) ?? [], labelsById.get(inst.instrument_id) ?? new Map(), dayStartMs, interval, inst.lot_size);
    if (slabs.length > timeSlabs.length) timeSlabs.splice(0, timeSlabs.length, ...slabs.map((p) => p.snapshot_ts));
    return {
      instrument_id: inst.instrument_id,
      moneyness: classifyMoneyness(inst.strike_price, atm, inst.option_type),
      live: null,
      slabs,
    };
  };

  const byStrikeType = new Map<string, CachedInstrumentFullRow>();
  for (const o of options) byStrikeType.set(`${o.strike_price}|${o.option_type}`, o);
  const strikes = strikesSorted.map((strike) => ({
    strike_price: strike,
    call: sideData(byStrikeType.get(`${strike}|CE`)),
    put: sideData(byStrikeType.get(`${strike}|PE`)),
  }));

  let futures: FuturesDataOut;
  if (fut) {
    const futSlabs = buildSlabs(snapsById.get(fut.instrument_id) ?? [], labelsById.get(fut.instrument_id) ?? new Map(), dayStartMs, interval, fut.lot_size);
    if (futSlabs.length > timeSlabs.length) timeSlabs.splice(0, timeSlabs.length, ...futSlabs.map((p) => p.snapshot_ts));

    const prevClose = await queryOfflinePrevDayValue(driver, fut.instrument_id, "ltp", dayStartIso);
    const prevDayOiRaw = await queryOfflinePrevDayValue(driver, fut.instrument_id, "oi", dayStartIso);

    // Offline day-current = last boundary snapshot (no live tick). Use raw (non-lot) OI for the
    // day change math, exactly like the server, to avoid compounding integer-division rounding.
    const futSnaps = snapsById.get(fut.instrument_id) ?? [];
    const lastSnap = futSnaps.length ? futSnaps[futSnaps.length - 1] : null;
    const dayCurrLtp = lastSnap?.ltp ?? null;
    const dayCurrOiRaw = lastSnap?.oi ?? null;
    const dayPriceChange = dayCurrLtp !== null && prevClose !== null ? dayCurrLtp - prevClose : null;
    const dayOiChange = dayCurrOiRaw !== null && prevDayOiRaw !== null ? dayCurrOiRaw - prevDayOiRaw : null;
    const dayOiChangePct = dayOiChange !== null && prevDayOiRaw ? (dayOiChange / prevDayOiRaw) * 100 : null;

    futures = {
      instrument_id: fut.instrument_id,
      trading_symbol: fut.trading_symbol,
      expiry: fut.expiry_date,
      live: null,
      slabs: futSlabs,
      prev_close: prevClose,
      prev_day_oi: toLots(prevDayOiRaw, fut.lot_size),
      day_oi_change: dayOiChange !== null ? toLots(dayOiChange, fut.lot_size) : null,
      day_oi_change_pct: dayOiChangePct,
      day_buildup: classifyBuildup(dayPriceChange, dayOiChange, dayOiChangePct, 0),
    };
  } else {
    futures = { instrument_id: null, trading_symbol: null, expiry: null, live: null, slabs: [], prev_close: null, prev_day_oi: null, day_oi_change: null, day_oi_change_pct: null, day_buildup: null };
  }

  return {
    underlying_symbol: symbol,
    expiry: optExpiry,
    interval_minutes: interval,
    spot,
    spot_quality: spotQuality,
    spot_instrument_id: spotInst?.instrument_id ?? null,
    time_slabs: timeSlabs,
    strikes,
    futures,
  };
}
