import { describe, expect, it } from "vitest";
import { filterTimestampsByRange, slabGroupClass, slabRangeLabel, visibleSlabColumns } from "./slabs";

describe("filterTimestampsByRange", () => {
  it("keeps timestamps within the wall-clock range", () => {
    const ts = ["2026-01-05T09:15:00", "2026-01-05T09:35:00", "2026-01-05T15:35:00"];
    const filtered = filterTimestampsByRange(ts, "09:00", "10:00");
    expect(filtered).toEqual(["2026-01-05T09:15:00", "2026-01-05T09:35:00"]);
  });

  it("empty result when nothing falls in range", () => {
    const ts = ["2026-01-05T09:15:00"];
    expect(filterTimestampsByRange(ts, "10:00", "11:00")).toEqual([]);
  });
});

describe("slabRangeLabel - the snapshot ts is the CLOSE of its interval, not the start", () => {
  it("a 5-minute snapshot at 09:35 labels as 09:30-09:35, not 09:35-09:40", () => {
    // Uses local time formatting; construct a Date whose local HH:MM is exactly 09:35 by using
    // a UTC ISO string offset-free (Date parses bare "YYYY-MM-DDTHH:mm:ss" as local time).
    const label = slabRangeLabel("2026-01-05T09:35:00", 5);
    expect(label).toContain("09:30");
    expect(label).toContain("09:35");
  });
});

describe("visibleSlabColumns - hide OI Diff % setting", () => {
  it("includes all 5 columns by default", () => {
    expect(visibleSlabColumns(false).map((c) => c.key)).toEqual(["ltp", "oi", "oi_diff", "oi_change_pct", "label"]);
  });
  it("excludes oi_change_pct when hidden", () => {
    expect(visibleSlabColumns(true).map((c) => c.key)).toEqual(["ltp", "oi", "oi_diff", "label"]);
  });
});

describe("slabGroupClass - boundary divider + current-slab highlight", () => {
  it("the first slab (i=0) never gets the boundary divider, later ones do", () => {
    expect(slabGroupClass(0, 5)).not.toContain("oc-slab-start");
    expect(slabGroupClass(1, 5)).toContain("oc-slab-start");
  });

  it("the LAST slab is flagged current when not reversed (Calls: oldest->newest)", () => {
    expect(slabGroupClass(4, 5, false)).toContain("oc-slab-current");
    expect(slabGroupClass(3, 5, false)).not.toContain("oc-slab-current");
  });

  it("the FIRST slab is flagged current when reversed (Puts: newest->oldest)", () => {
    expect(slabGroupClass(0, 5, true)).toContain("oc-slab-current");
    expect(slabGroupClass(4, 5, true)).not.toContain("oc-slab-current");
  });
});
