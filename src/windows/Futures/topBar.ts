import type { BuildupCode, FuturesDataOut } from "../../lib/api/types";

/**
 * Day-level-only view of FuturesDataOut for the top bar. Deliberately a NARROWER type than
 * FuturesDataOut - it has no `slabs` field at all, so a future edit to the top-bar component
 * cannot accidentally reach for `slabs[-1].label` (the 5-minute buildup) instead of `buildup`
 * (the day-level one) the way a looser type would allow. Per the product requirement: the
 * Futures top bar shows LTP / Price Change / Price Change % / OI / OI Change / OI Change % /
 * Buildup, ALL basis Previous Trading Day Close/OI -> current, and NEVER the 5-minute Buildup.
 */
export interface FuturesTopBarData {
  ltp: number | null;
  priceChange: number | null;
  priceChangePct: number | null;
  oi: number | null;
  oiChange: number | null;
  oiChangePct: number | null;
  /** Previous Trading Day Close/OI vs current - backend/app/services/option_chain.py's
   * `day_buildup`, computed via the same classify_buildup() rules as every other label in the
   * system, but over the day-level basis. Never the 5-minute BuildupLabel. */
  buildup: BuildupCode | null;
}

export function toFuturesTopBarData(futures: FuturesDataOut): FuturesTopBarData {
  const ltp = futures.live?.ltp ?? null;
  const priceChange = ltp !== null && futures.prev_close !== null ? ltp - futures.prev_close : null;
  const priceChangePct = priceChange !== null && futures.prev_close ? (priceChange / futures.prev_close) * 100 : null;

  return {
    ltp,
    priceChange,
    priceChangePct,
    oi: futures.live?.oi ?? null,
    oiChange: futures.day_oi_change,
    oiChangePct: futures.day_oi_change_pct,
    buildup: futures.day_buildup,
  };
}
