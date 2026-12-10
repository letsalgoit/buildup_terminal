import { describe, expect, it } from "vitest";
import { buildupDirectionClass } from "./direction";

describe("buildupDirectionClass - LB/SC fixed, SB/LU flip by side", () => {
  it("LB is always blue, on every side", () => {
    expect(buildupDirectionClass("LB", "futures")).toBe("oc-buildup-lb");
    expect(buildupDirectionClass("LB", "call")).toBe("oc-buildup-lb");
    expect(buildupDirectionClass("LB", "put")).toBe("oc-buildup-lb");
  });

  it("SC is always green, on every side", () => {
    expect(buildupDirectionClass("SC", "futures")).toBe("oc-buildup-sc");
    expect(buildupDirectionClass("SC", "call")).toBe("oc-buildup-sc");
    expect(buildupDirectionClass("SC", "put")).toBe("oc-buildup-sc");
  });

  it("SB is red on Call/Futures, green on Put", () => {
    expect(buildupDirectionClass("SB", "futures")).toBe("oc-buildup-sb");
    expect(buildupDirectionClass("SB", "call")).toBe("oc-buildup-sb");
    expect(buildupDirectionClass("SB", "put")).toBe("oc-buildup-sc");
  });

  it("LU is red on Call/Futures, green on Put", () => {
    expect(buildupDirectionClass("LU", "futures")).toBe("oc-buildup-sb");
    expect(buildupDirectionClass("LU", "call")).toBe("oc-buildup-sb");
    expect(buildupDirectionClass("LU", "put")).toBe("oc-buildup-sc");
  });

  it("legacy SLB/SSB fall back to their plain LB/SB color (side-aware for SSB)", () => {
    expect(buildupDirectionClass("SLB", "futures")).toBe("oc-buildup-lb");
    expect(buildupDirectionClass("SSB", "futures")).toBe("oc-buildup-sb");
    expect(buildupDirectionClass("SSB", "put")).toBe("oc-buildup-sc");
  });

  it("NB and null are always neutral regardless of side", () => {
    expect(buildupDirectionClass("NB", "call")).toBe("oc-buildup-neutral");
    expect(buildupDirectionClass(null, "put")).toBe("oc-buildup-neutral");
  });
});
