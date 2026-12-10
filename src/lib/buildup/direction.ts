import type { BuildupCode } from "../api/types";

/**
 * Buildup coloring, per explicit product spec. LB and SC are the same color on every side; SB and
 * LU flip by side (they mean opposite things for the underlying depending on whether it's a
 * Call/Future or a Put):
 *
 *   Call / Future:  SC=green   LU=red    LB=blue   SB=red
 *   Put:            SC=green   LU=green   LB=blue   SB=green
 *
 * Implemented by reusing the three existing color classes (no dedicated LU/orange color anymore):
 *   oc-buildup-lb = blue, oc-buildup-sc = green, oc-buildup-sb = red.
 * So SB/LU on Puts map to the green (sc) class, and on Calls/Futures to the red (sb) class.
 *
 * "Strong" (SLB/SSB) is no longer assigned by classify_buildup at all (see buildup.py's own
 * comment). The SLB/SSB cases below exist only so a still-persisted historical row from before
 * that change renders as its plain LB/SB color rather than falling through to neutral.
 */
export type BuildupSide = "futures" | "call" | "put";
export type BuildupDirectionClass = "oc-buildup-neutral" | "oc-buildup-lb" | "oc-buildup-sb" | "oc-buildup-sc";

export function buildupDirectionClass(label: BuildupCode | null | undefined, side: BuildupSide = "futures"): BuildupDirectionClass {
  const isPut = side === "put";
  switch (label) {
    case "LB":
    case "SLB":
      return "oc-buildup-lb"; // blue, both sides
    case "SC":
      return "oc-buildup-sc"; // green, both sides
    case "SB":
    case "SSB":
      return isPut ? "oc-buildup-sc" : "oc-buildup-sb"; // put=green, call/fut=red
    case "LU":
      return isPut ? "oc-buildup-sc" : "oc-buildup-sb"; // put=green, call/fut=red
    default:
      return "oc-buildup-neutral";
  }
}
