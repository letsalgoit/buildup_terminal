import type { OptionChainOut, SideDataOut, StrikeRowOut } from "../../lib/api/types";

/**
 * Exact mirrored column order per docs/API_CONTRACT.md / product requirement:
 *
 *   Buildup | OI Chng | OI | LTP | Moneyness | STRIKE | Moneyness | LTP | OI | OI Chng | Buildup
 *
 * `role` on every cell is what guarantees CALL and PUT data can never be transposed by a future
 * column-order change: cells are generated FROM `row.call`/`row.put` (the backend's own strict,
 * instrument-id-keyed separation - see backend/app/services/option_chain.py's `_side_data`,
 * resolved independently by (strike, option_type)), tagged with both `role` and
 * `instrumentId` - never built from a positional/parallel array that a reorder could desync.
 */
export type OptionSide = "call" | "put";

export interface MirroredCell {
  role: OptionSide;
  instrumentId: number | null;
  field: "buildup" | "oiChng" | "oi" | "ltp" | "moneyness";
  value: string | number | null;
}

export interface MirroredRow {
  strikePrice: number;
  /** Ordered left-to-right exactly as the product spec lists them for the CALL side:
   * Buildup, OI Chng, OI, LTP, Moneyness. */
  callCells: MirroredCell[];
  /** Ordered left-to-right exactly as the product spec lists them for the PUT side (the mirror
   * of the call side): Moneyness, LTP, OI, OI Chng, Buildup. */
  putCells: MirroredCell[];
}

function sideCells(role: OptionSide, side: SideDataOut, order: MirroredCell["field"][]): MirroredCell[] {
  const live = side.live;
  const values: Record<MirroredCell["field"], string | number | null> = {
    buildup: live?.label ?? null,
    oiChng: live?.oi_change_pct ?? null,
    oi: live?.oi ?? null,
    ltp: live?.ltp ?? null,
    moneyness: side.moneyness,
  };
  return order.map((field) => ({ role, instrumentId: side.instrument_id, field, value: values[field] }));
}

const CALL_ORDER: MirroredCell["field"][] = ["buildup", "oiChng", "oi", "ltp", "moneyness"];
const PUT_ORDER: MirroredCell["field"][] = ["moneyness", "ltp", "oi", "oiChng", "buildup"];

export function toMirroredRow(row: StrikeRowOut): MirroredRow {
  return {
    strikePrice: row.strike_price,
    callCells: sideCells("call", row.call, CALL_ORDER),
    putCells: sideCells("put", row.put, PUT_ORDER),
  };
}

export function toMirroredRows(chain: OptionChainOut): MirroredRow[] {
  return chain.strikes.map(toMirroredRow);
}

/** Applies a live tick to whichever side(s) of whichever row(s) reference this instrument_id -
 * used to keep the mirrored table's call/put cells live without re-fetching the whole chain on
 * every tick. Only ever matches by instrument_id, so a call and a put can never cross-update
 * even though they may momentarily carry similar LTP/OI values. */
export function applyLiveTickToRows(rows: MirroredRow[], instrumentId: number, patch: { ltp?: number | null; oi?: number | null }): MirroredRow[] {
  return rows.map((row) => ({
    ...row,
    callCells: patchCellsForInstrument(row.callCells, instrumentId, patch),
    putCells: patchCellsForInstrument(row.putCells, instrumentId, patch),
  }));
}

function patchCellsForInstrument(cells: MirroredCell[], instrumentId: number, patch: { ltp?: number | null; oi?: number | null }): MirroredCell[] {
  if (cells.length === 0 || cells[0].instrumentId !== instrumentId) return cells;
  return cells.map((cell) => {
    if (cell.field === "ltp" && patch.ltp !== undefined) return { ...cell, value: patch.ltp };
    if (cell.field === "oi" && patch.oi !== undefined) return { ...cell, value: patch.oi };
    return cell;
  });
}
