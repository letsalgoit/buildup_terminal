import { describe, expect, it } from "vitest";
import { contrastText, resolveBuildupColor, DEFAULT_BUILDUP_COLORS } from "./buildupColors";

describe("contrastText", () => {
  it("returns dark text on a light background and white on a dark one", () => {
    expect(contrastText("#ffffff")).toBe("#111827");
    expect(contrastText("#000000")).toBe("#ffffff");
    expect(contrastText("#2563eb")).toBe("#ffffff"); // blue -> white
    expect(contrastText("#f5f5f5")).toBe("#111827");
  });
});

describe("resolveBuildupColor", () => {
  const c = DEFAULT_BUILDUP_COLORS;

  it("uses the per-side color set", () => {
    // SB is red on call/fut, green on put by default.
    expect(resolveBuildupColor(c, "SB", "call")?.bg).toBe("#c62828");
    expect(resolveBuildupColor(c, "SB", "futures")?.bg).toBe("#c62828");
    expect(resolveBuildupColor(c, "SB", "put")?.bg).toBe("#1e8e3e");
  });

  it("LB is blue and SC green on every side", () => {
    for (const side of ["call", "put", "futures"] as const) {
      expect(resolveBuildupColor(c, "LB", side)?.bg).toBe("#2563eb");
      expect(resolveBuildupColor(c, "SC", side)?.bg).toBe("#1e8e3e");
    }
  });

  it("legacy SLB/SSB map to their plain LB/SB colors", () => {
    expect(resolveBuildupColor(c, "SLB", "call")?.bg).toBe(c.call.LB);
    expect(resolveBuildupColor(c, "SSB", "put")?.bg).toBe(c.put.SB);
  });

  it("returns null for null/undefined code (no badge)", () => {
    expect(resolveBuildupColor(c, null, "call")).toBeNull();
    expect(resolveBuildupColor(c, undefined, "put")).toBeNull();
  });

  it("always pairs a contrast-appropriate foreground", () => {
    const r = resolveBuildupColor(c, "LB", "call")!;
    expect(r.fg).toBe(contrastText(r.bg));
  });
});
