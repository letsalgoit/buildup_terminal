import type { BuildupCode } from "../api/types";

/**
 * Ported logic-for-logic from backend/app/services/buildup.py::classify_buildup - the exact same
 * rules, client-side, so Market Watch (which has no server-computed day-level buildup endpoint -
 * only the Futures top bar and Option Chain get that from the backend) can classify Buildup for
 * an arbitrary row from LTP/OI + their previous-trading-day references. Keep this in sync with
 * the Python version manually if the classification rules ever change - same caveat as
 * lib/live/priorities.ts's constants.
 *
 * No "Strong" (SLB/SSB) variant is ever returned - mirrors the backend's own removal of that
 * category (no real trading platform has such a thing; threshold-crossing is an alerting
 * concern only, handled separately). `thresholdPct` is kept as a parameter for call-site
 * compatibility but no longer affects the result.
 */
export function classifyBuildup(priceChange: number | null, oiChange: number | null, oiChangePct: number | null, _thresholdPct: number): BuildupCode {
  if (priceChange === null || oiChange === null || oiChangePct === null) return "NB";
  if (oiChange > 0 && priceChange > 0) return "LB";
  if (oiChange > 0 && priceChange < 0) return "SB";
  if (oiChange < 0 && priceChange < 0) return "LU";
  if (oiChange < 0 && priceChange > 0) return "SC";
  return "NB";
}

export interface DayMetrics {
  priceChange: number | null;
  priceChangePct: number | null;
  oiChange: number | null;
  oiChangePct: number | null;
  buildup: BuildupCode;
}

export function computeDayMetrics(ltp: number | null, prevClose: number | null, oi: number | null, prevOi: number | null, thresholdPct: number): DayMetrics {
  const priceChange = ltp !== null && prevClose !== null ? ltp - prevClose : null;
  const priceChangePct = priceChange !== null && prevClose ? (priceChange / prevClose) * 100 : null;
  const oiChange = oi !== null && prevOi !== null ? oi - prevOi : null;
  const oiChangePct = oiChange !== null && prevOi ? (oiChange / prevOi) * 100 : null;
  return {
    priceChange,
    priceChangePct,
    oiChange,
    oiChangePct,
    buildup: classifyBuildup(priceChange, oiChange, oiChangePct, thresholdPct),
  };
}
