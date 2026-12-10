import { describe, expect, it } from "vitest";
import { filterBySearch, nextSortDirection, sortByOiChangePct } from "./sorting";

interface Row {
  id: number;
  underlyingSymbol: string;
  tradingSymbol: string;
  oiChangePct: number | null;
}

const rows: Row[] = [
  { id: 1, underlyingSymbol: "ABCAPITAL", tradingSymbol: "ABCAPITAL", oiChangePct: 5 },
  { id: 2, underlyingSymbol: "RELIANCE", tradingSymbol: "RELIANCE", oiChangePct: -10 },
  { id: 3, underlyingSymbol: "TCS", tradingSymbol: "TCS", oiChangePct: null },
  { id: 4, underlyingSymbol: "INFY", tradingSymbol: "INFY", oiChangePct: 20 },
  { id: 5, underlyingSymbol: "WIPRO", tradingSymbol: "WIPRO", oiChangePct: null },
];

describe("nextSortDirection - click-once-descending, click-again-ascending toggle", () => {
  it("first click (from unsorted) goes descending", () => {
    expect(nextSortDirection(null)).toBe("desc");
  });
  it("second click goes ascending", () => {
    expect(nextSortDirection("desc")).toBe("asc");
  });
  it("third click goes back to descending", () => {
    expect(nextSortDirection("asc")).toBe("desc");
  });
});

describe("sortByOiChangePct - null values always at the bottom", () => {
  it("descending: highest OI Change % first, nulls last", () => {
    const sorted = sortByOiChangePct(rows, "desc");
    expect(sorted.map((r) => r.id)).toEqual([4, 1, 2, 3, 5]);
  });

  it("ascending: lowest OI Change % first, nulls STILL last (not first)", () => {
    const sorted = sortByOiChangePct(rows, "asc");
    expect(sorted.map((r) => r.id)).toEqual([2, 1, 4, 3, 5]);
  });

  it("re-sorting after a live update changes order (sort reacts to live data, not frozen at read time)", () => {
    const updated = rows.map((r) => (r.id === 2 ? { ...r, oiChangePct: 100 } : r));
    const sorted = sortByOiChangePct(updated, "desc");
    expect(sorted[0].id).toBe(2); // RELIANCE jumped to the top after its live OI Change % update
  });
});

describe("filterBySearch + sortByOiChangePct compose correctly", () => {
  it("search narrows the set, then sort orders exactly that narrowed set", () => {
    const filtered = filterBySearch(rows, "i"); // matches ABCAPITAL, RELIANCE, INFY, WIPRO
    const sorted = sortByOiChangePct(filtered, "desc");
    expect(sorted.map((r) => r.id)).toEqual([4, 1, 2, 5]);
    expect(sorted.some((r) => r.id === 3)).toBe(false); // TCS excluded by search
  });

  it("empty query returns all rows unfiltered", () => {
    expect(filterBySearch(rows, "")).toHaveLength(5);
  });

  it("search is case-insensitive", () => {
    expect(filterBySearch(rows, "reliance")).toHaveLength(1);
  });
});
