import { describe, expect, it } from "vitest";
import { classifyBuildup, computeDayMetrics } from "./classify";

describe("classifyBuildup - ported from backend/app/services/buildup.py, must match exactly", () => {
  it("price up + OI up = LB (or SLB above threshold)", () => {
    expect(classifyBuildup(5, 100, 2, 10)).toBe("LB");
    expect(classifyBuildup(5, 100, 15, 10)).toBe("SLB");
  });

  it("price down + OI up = SB (or SSB above threshold)", () => {
    expect(classifyBuildup(-5, 100, 2, 10)).toBe("SB");
    expect(classifyBuildup(-5, 100, 15, 10)).toBe("SSB");
  });

  it("price down + OI down = LU, no strong variant regardless of magnitude", () => {
    expect(classifyBuildup(-5, -100, -50, 10)).toBe("LU");
  });

  it("price up + OI down = SC, never demoted by threshold - the AB Capital brief case", () => {
    expect(classifyBuildup(0.5, -10, -0.1, 10)).toBe("SC");
  });

  it("missing input is NB", () => {
    expect(classifyBuildup(null, 1, 1, 10)).toBe("NB");
  });
});

describe("computeDayMetrics - Market Watch's day-level Price/OI change basis", () => {
  it("computes % changes from previous trading day references", () => {
    const m = computeDayMetrics(110, 100, 1100, 1000, 10);
    expect(m.priceChangePct).toBe(10);
    expect(m.oiChangePct).toBe(10);
    expect(m.buildup).toBe("SLB");
  });

  it("returns nulls (not zeros) when no previous-day reference exists yet", () => {
    const m = computeDayMetrics(110, null, 1100, null, 10);
    expect(m.priceChange).toBeNull();
    expect(m.oiChange).toBeNull();
    expect(m.buildup).toBe("NB");
  });
});
