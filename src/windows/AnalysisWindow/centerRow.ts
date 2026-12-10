import type { OptionChainOut, SideDataOut } from "../../lib/api/types";
import { classifyBuildup } from "../../lib/buildup/classify";

export interface LiveOverlayValue {
  ltp: number | null;
  oi: number | null;
}

export interface CenterSideValues {
  instrumentId: number | null;
  moneyness: string | null;
  ltp: number | null;
  oi: number | null;
  oiChange: number | null;
  oiChangePct: number | null;
  buildup: SideDataOut["live"] extends infer L ? (L extends { label: infer X } ? X : never) : never;
}

export interface CenterRow {
  strikePrice: number;
  call: CenterSideValues;
  put: CenterSideValues;
}

/**
 * Builds one center-pane row's call/put values, resolved independently from `row.call`/
 * `row.put` (the backend's own strict per-side separation - see
 * backend/app/services/option_chain.py's `_side_data`) and patched with any live overlay
 * keyed strictly by instrument_id. Never built from a positional/parallel array, so a reorder
 * of the rendered columns cannot swap which side's data appears where - the call/put
 * assignment happens here, once, before any rendering decision.
 */
function sideValues(side: SideDataOut, overlay: Map<number, LiveOverlayValue> | undefined): CenterSideValues {
  const live = side.instrument_id != null ? overlay?.get(side.instrument_id) : undefined;
  const ltp = live?.ltp ?? side.live?.ltp ?? null;
  const oi = live?.oi ?? side.live?.oi ?? null;

  // Without a WS tick to react to, fall back to the REST-computed oi_diff/label as-is (same
  // values the server derived at load time from its own last-completed-boundary comparison).
  let oiChange = side.live?.oi_diff ?? null;
  let oiChangePct = side.live?.oi_change_pct ?? null;
  let buildup = side.live?.label ?? null;

  // With a WS tick, recompute oi_diff/label ourselves against the last completed intraday
  // boundary (the final entry of `slabs` - exactly the `prev_snap` the backend's own
  // `_live_point` compares against), the same way `computeDayMetrics` already does for the
  // futures live box. This is what makes Buildup/OI Chg move on every tick instead of only
  // refreshing on the next 20s full-chain REST poll.
  const prevBoundary = side.slabs.length ? side.slabs[side.slabs.length - 1] : null;
  if (live && prevBoundary && ltp != null && oi != null && prevBoundary.oi != null) {
    const priceChange = prevBoundary.ltp != null ? ltp - prevBoundary.ltp : null;
    const change = oi - prevBoundary.oi;
    const changePct = prevBoundary.oi ? (change / prevBoundary.oi) * 100 : null;
    oiChange = change;
    oiChangePct = changePct;
    buildup = classifyBuildup(priceChange, change, changePct, 0);
  }

  return {
    instrumentId: side.instrument_id,
    moneyness: side.moneyness,
    ltp,
    oi,
    oiChange,
    oiChangePct,
    buildup,
  };
}

export function buildCenterRows(chain: Pick<OptionChainOut, "strikes">, overlay?: Map<number, LiveOverlayValue>): CenterRow[] {
  return chain.strikes.map((row) => ({
    strikePrice: row.strike_price,
    call: sideValues(row.call, overlay),
    put: sideValues(row.put, overlay),
  }));
}
