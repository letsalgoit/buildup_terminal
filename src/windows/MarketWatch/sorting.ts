export type SortDirection = "desc" | "asc";

/**
 * OI Change % sort toggle: first click on the column header -> descending, second click ->
 * ascending, further clicks keep alternating. There is no third "unsorted" state once a column
 * has been clicked - matches the product requirement literally ("click once -> descending,
 * click again -> ascending").
 */
export function nextSortDirection(current: SortDirection | null): SortDirection {
  return current === "desc" ? "asc" : "desc";
}

export interface OiSortable {
  oiChangePct: number | null;
}

/**
 * Sorts by OI Change %, nulls always last regardless of direction - a row with no computable
 * OI Change % (missing prior snapshot, MISSING data quality, etc.) is not "the smallest value",
 * it is "not a value at all", so it must not be sorted to the top of a descending view. Stable
 * relative order is preserved within the null group and within equal-value groups (Array.sort is
 * stable per the ES2019+ spec, so no explicit tiebreaker is needed).
 */
export function sortByOiChangePct<T extends OiSortable>(rows: readonly T[], direction: SortDirection): T[] {
  const withValue: T[] = [];
  const withoutValue: T[] = [];
  for (const row of rows) {
    (row.oiChangePct === null || row.oiChangePct === undefined ? withoutValue : withValue).push(row);
  }
  withValue.sort((a, b) => (direction === "desc" ? b.oiChangePct! - a.oiChangePct! : a.oiChangePct! - b.oiChangePct!));
  return [...withValue, ...withoutValue];
}

export interface PriceSortable {
  priceChangePct: number | null;
}

export function sortByPriceChangePct<T extends PriceSortable>(rows: readonly T[], direction: SortDirection): T[] {
  const withValue: T[] = [];
  const withoutValue: T[] = [];
  for (const row of rows) {
    (row.priceChangePct === null || row.priceChangePct === undefined ? withoutValue : withValue).push(row);
  }
  withValue.sort((a, b) => (direction === "desc" ? b.priceChangePct! - a.priceChangePct! : a.priceChangePct! - b.priceChangePct!));
  return [...withValue, ...withoutValue];
}

export interface SearchableRow {
  underlyingSymbol: string;
  tradingSymbol: string;
}

/** Alphabetical by underlying symbol (locale-aware compare, not plain code-point order) - "asc"
 * is A-Z, "desc" is Z-A. Unlike sortByOiChangePct there is no null case: every row always has an
 * underlyingSymbol. */
export function sortAlphabetically<T extends SearchableRow>(rows: readonly T[], direction: SortDirection): T[] {
  const sorted = [...rows].sort((a, b) => a.underlyingSymbol.localeCompare(b.underlyingSymbol));
  return direction === "desc" ? sorted.reverse() : sorted;
}

/** Case-insensitive substring match against either symbol field - search and sort compose by
 * simply running this filter before sortByOiChangePct on the same row array. */
export function filterBySearch<T extends SearchableRow>(rows: readonly T[], query: string): T[] {
  const q = query.trim().toUpperCase();
  if (!q) return [...rows];
  return rows.filter((r) => r.underlyingSymbol.toUpperCase().includes(q) || r.tradingSymbol.toUpperCase().includes(q));
}
