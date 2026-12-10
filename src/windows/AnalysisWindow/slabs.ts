import type { BuildupCode } from "../../lib/api/types";

/** Mirrors optionChainContent.js's own SLAB_COLUMNS - Traded Contracts is intentionally never a
 * displayed column (it still drives OI Diff % internally on the backend), and OI Diff % itself
 * is hideable via the "Hide OI Diff % in option chain" setting. */
export type SlabField = "ltp" | "oi" | "oi_diff" | "oi_change_pct" | "label";

export const SLAB_COLUMNS: { key: SlabField; label: string }[] = [
  { key: "ltp", label: "LTP" },
  { key: "oi", label: "OI" },
  { key: "oi_diff", label: "OI Change" },
  { key: "oi_change_pct", label: "OI Change %" },
  { key: "label", label: "Buildup" },
];

export function visibleSlabColumns(hideOiDiffPct: boolean) {
  return hideOiDiffPct ? SLAB_COLUMNS.filter((c) => c.key !== "oi_change_pct") : SLAB_COLUMNS;
}

export interface SlabLike {
  snapshot_ts: string;
  ltp: number | null;
  oi: number | null;
  oi_diff: number | null;
  oi_change_pct: number | null;
  label: BuildupCode | null;
  reliable: boolean | null;
  data_quality: string;
}

function hhmm(iso: string): number {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
}

/** Filters a slab timestamp list to a [from, to] "HH:MM" wall-clock range - ported from
 * optionChainContent.js's timeRangeFilter. */
export function filterTimestampsByRange(timestamps: string[], from: string, to: string): string[] {
  const [fh, fm] = from.split(":").map(Number);
  const [th, tm] = to.split(":").map(Number);
  const fromMin = fh * 60 + fm;
  const toMin = th * 60 + tm;
  return timestamps.filter((ts) => {
    const t = hhmm(ts);
    return t >= fromMin && t <= toMin;
  });
}

export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** The snapshot's own timestamp is the CLOSE of its interval - a row timestamped 09:35 is the
 * value as of the close of the 09:30-09:35 window (aggregation.py's flush_interval stamps every
 * row with the boundary_ts it flushed AT). Ported from optionChainContent.js's slabRangeLabel. */
export function slabRangeLabel(iso: string, intervalMinutes: number): string {
  const end = new Date(iso);
  const start = new Date(end.getTime() - intervalMinutes * 60000);
  return `${timeLabel(start.toISOString())}–${timeLabel(end.toISOString())}`;
}

export function todayIST(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** Class(es) for one column-group's cells at slab index i (of `total`): a thick left border on
 * every slab after the first, plus a highlight on the LAST one (the most recently collected slab
 * - as close to "now" as historical data gets), or the FIRST when `reversed` (Puts render
 * newest-to-oldest left-to-right, the mirror of Calls). Ported from optionChainContent.js's
 * slabGroupClass. */
export function slabGroupClass(i: number, total: number, reversed = false): string {
  const classes: string[] = [];
  if (i > 0) classes.push("oc-slab-start");
  const isCurrent = reversed ? i === 0 : i === total - 1;
  if (isCurrent) classes.push("oc-slab-current");
  return classes.join(" ");
}
