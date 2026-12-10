import { computeDayMetrics } from "../../lib/buildup/classify";
import { getDayReference, getInstrumentsByIds, searchInstruments } from "../../lib/api/endpoints";
import type { InstrumentOut } from "../../lib/api/types";

export interface BoardRow {
  instrumentId: number;
  underlyingSymbol: string;
  tradingSymbol: string;
  ltp: number | null;
  prevClose: number | null;
  oi: number | null;
  prevOi: number | null;
  lotSize: number | null;
}

/**
 * The F&O "board" tab: every currently active FUTURES instrument (Buildup_v1's board.py filtered
 * to InstrumentType.FUT only - see sidebar.js's own comment for why the sidebar's "+" only shows
 * there). Reuses /api/universe/search with an empty query and a server-side instrument_type
 * filter - NOT a client-side filter after fetching, which previously silently truncated the
 * board to whichever ~36 underlyings' options fit inside `limit` before most underlyings' own
 * single FUT row was ever reached (options outnumber futures ~50:1, sharing one alphabetically
 * ordered, capped result set with them starved out most of the real universe).
 */
export async function loadBoardRows(limit = 2000): Promise<BoardRow[]> {
  const futures = await searchInstruments("", limit, "FUT");
  return hydrateDayReference(futures);
}

export async function loadWatchlistRows(instrumentIds: number[]): Promise<BoardRow[]> {
  if (instrumentIds.length === 0) return [];
  const instruments = await getInstrumentsByIds(instrumentIds);
  return hydrateDayReference(instruments);
}

async function hydrateDayReference(instruments: InstrumentOut[]): Promise<BoardRow[]> {
  const rows: BoardRow[] = instruments.map((inst) => ({
    instrumentId: inst.instrument_id,
    underlyingSymbol: inst.underlying_symbol,
    tradingSymbol: inst.trading_symbol,
    ltp: null,
    prevClose: null,
    oi: null,
    prevOi: null,
    lotSize: inst.lot_size ?? null,
  }));
  const refs = await getDayReference(rows.map((r) => r.instrumentId));
  const byId = new Map(refs.map((r) => [r.instrument_id, r]));
  for (const row of rows) {
    const ref = byId.get(row.instrumentId);
    if (ref) {
      row.prevClose = ref.prev_close;
      row.prevOi = ref.prev_oi;
    }
  }
  return rows;
}

export async function loadBoardRowsOffline(): Promise<BoardRow[]> {
  return [];
}

export async function loadWatchlistRowsOffline(_instrumentIds: number[]): Promise<BoardRow[]> {
  return [];
}

export interface BoardRowMetrics extends BoardRow {
  priceChangePct: number | null;
  oiChangePct: number | null;
  buildup: ReturnType<typeof computeDayMetrics>["buildup"];
}

export function withDayMetrics(row: BoardRow, thresholdPct: number): BoardRowMetrics {
  const m = computeDayMetrics(row.ltp, row.prevClose, row.oi, row.prevOi, thresholdPct);
  return { ...row, priceChangePct: m.priceChangePct, oiChangePct: m.oiChangePct, buildup: m.buildup };
}
