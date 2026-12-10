import { describe, expect, it } from "vitest";
import { moneynessBandColor, defaultMoneynessColors, type MoneynessColorConfig } from "./moneynessColors";

// Enable moneyness on the Call-LB and Put-LB cells for these tests (code "LB" -> label LB).
function enabled(): MoneynessColorConfig {
  const cfg = defaultMoneynessColors();
  cfg.cells.call.LB.enabled = true;
  cfg.cells.put.LB.enabled = true;
  return cfg;
}
const cfg = enabled();
const atm = cfg.cells.call.LB.atm;

describe("moneynessBandColor", () => {
  it("returns null when the cell is disabled, for futures, or null offset/code", () => {
    expect(moneynessBandColor(defaultMoneynessColors(), "call", "LB", -2)).toBeNull(); // disabled by default
    expect(moneynessBandColor(cfg, "futures", "LB", -2)).toBeNull();
    expect(moneynessBandColor(cfg, "call", "LB", null)).toBeNull();
    expect(moneynessBandColor(cfg, "call", null, -2)).toBeNull();
    expect(moneynessBandColor(cfg, "call", "SB", -2)).toBeNull(); // SB cell not enabled
  });

  it("offset 0 is ATM on both sides", () => {
    expect(moneynessBandColor(cfg, "call", "LB", 0)?.bg).toBe(atm);
    expect(moneynessBandColor(cfg, "put", "LB", 0)?.bg).toBe(atm);
  });

  it("zone flips by side: below ATM is ITM for calls, OTM for puts", () => {
    expect(moneynessBandColor(cfg, "call", "LB", -2)?.bg).toBe("#1e8e3e");
    expect(moneynessBandColor(cfg, "put", "LB", -2)?.bg).toBe("#2563eb");
    expect(moneynessBandColor(cfg, "call", "LB", 5)?.bg).toBe("#185fa5");
    expect(moneynessBandColor(cfg, "put", "LB", 5)?.bg).toBe("#0f6e56");
  });

  it("depth bands apply by range, including the open-ended deepest band", () => {
    expect(moneynessBandColor(cfg, "call", "LB", -3)?.bg).toBe("#1e8e3e"); // ITM 1-3
    expect(moneynessBandColor(cfg, "call", "LB", -4)?.bg).toBe("#0f6e56"); // ITM 4-6
    expect(moneynessBandColor(cfg, "call", "LB", -12)?.bg).toBe("#04342c"); // ITM 7+
  });

  it("pairs a contrast foreground with every band color", () => {
    const r = moneynessBandColor(cfg, "call", "LB", -2)!;
    expect(r.fg === "#111827" || r.fg === "#ffffff").toBe(true);
  });
});
