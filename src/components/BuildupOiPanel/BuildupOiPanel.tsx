import { useMemo } from "react";
import type { CenterRow } from "../../windows/AnalysisWindow/centerRow";
import type { BuildupColorMap } from "../../lib/settings/buildupColors";
import { buildupLabelOf, contrastText } from "../../lib/settings/buildupColors";
import type { StrikeRowOut } from "../../lib/api/types";
import "./BuildupOiPanel.css";

const BUILDUP_COLS = ["LB", "SC", "SB", "LU", "NB"] as const;

interface Props {
  rows: CenterRow[];
  visibleStrikes: StrikeRowOut[];
  atmStrike: number | null;
  buildupColors: BuildupColorMap;
  selectedStrike?: number | null;
  onSelectStrike?: (strike: number) => void;
}

function fmt(v: number | null): string {
  if (v == null || v === 0) return "";
  return v.toLocaleString("en-IN");
}

export function BuildupOiPanel({ rows, visibleStrikes, atmStrike, buildupColors, selectedStrike = null, onSelectStrike }: Props) {
  const { callData, putData, callSums, putSums, callHighest, putHighest } = useMemo(() => {
    // For each strike × buildup: cumulative sum of oi_diff from all slabs where label matches.
    // This gives "total OI change added under each buildup type since market open" per strike.
    const callData = new Map<number, Record<string, number>>();
    const putData = new Map<number, Record<string, number>>();

    for (const strike of visibleStrikes) {
      const cSums: Record<string, number> = {};
      const pSums: Record<string, number> = {};
      for (const b of BUILDUP_COLS) { cSums[b] = 0; pSums[b] = 0; }

      for (const slab of strike.call.slabs) {
        const label = buildupLabelOf(slab.label);
        if (label && slab.oi_diff != null) cSums[label] += slab.oi_diff;
      }
      for (const slab of strike.put.slabs) {
        const label = buildupLabelOf(slab.label);
        if (label && slab.oi_diff != null) pSums[label] += slab.oi_diff;
      }

      callData.set(strike.strike_price, cSums);
      putData.set(strike.strike_price, pSums);
    }

    // Totals (sum across all strikes) and per-buildup-type maximums (for the "highest" highlight).
    const cs: Record<string, number> = {};
    const ps: Record<string, number> = {};
    const ch: Record<string, number> = {};
    const ph: Record<string, number> = {};
    for (const b of BUILDUP_COLS) { cs[b] = 0; ps[b] = 0; ch[b] = 0; ph[b] = 0; }

    for (const [, cSums] of callData) {
      for (const b of BUILDUP_COLS) {
        cs[b] += cSums[b] ?? 0;
        if ((cSums[b] ?? 0) > ch[b]) ch[b] = cSums[b] ?? 0;
      }
    }
    for (const [, pSums] of putData) {
      for (const b of BUILDUP_COLS) {
        ps[b] += pSums[b] ?? 0;
        if ((pSums[b] ?? 0) > ph[b]) ph[b] = pSums[b] ?? 0;
      }
    }

    return { callData, putData, callSums: cs, putSums: ps, callHighest: ch, putHighest: ph };
  }, [visibleStrikes]);

  if (rows.length === 0) {
    return <div className="boi-panel"><div className="boi-empty">No data available</div></div>;
  }

  return (
    <div className="boi-panel">
      <div className="boi-header">
        <div className="boi-header-side">
          <span className="boi-dot" style={{ background: "#3b82f6" }} />
          Calls
        </div>
        <div className="boi-header-strike-label">Strike</div>
        <div className="boi-header-side">
          <span className="boi-dot" style={{ background: "#ef4444" }} />
          Puts
        </div>
      </div>
      <div className="boi-table-wrap">
        <table className="boi-table">
          <thead>
            <tr>
              {BUILDUP_COLS.map((b) => (
                <th key={`ch-${b}`} style={{ background: buildupColors.call[b], color: contrastText(buildupColors.call[b]) }}>{b}</th>
              ))}
              <th className="boi-sep" />
              <th className="boi-strike-col">Strike</th>
              <th className="boi-sep" />
              {BUILDUP_COLS.map((b) => (
                <th key={`ph-${b}`} style={{ background: buildupColors.put[b], color: contrastText(buildupColors.put[b]) }}>{b}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isAtm = r.strikePrice === atmStrike;
              const isSelected = r.strikePrice === selectedStrike;
              const cSums = callData.get(r.strikePrice) ?? {};
              const pSums = putData.get(r.strikePrice) ?? {};
              return (
                <tr
                  key={r.strikePrice}
                  className={isSelected ? "boi-row-selected" : ""}
                  onClick={() => onSelectStrike?.(r.strikePrice)}
                  style={{ cursor: "pointer" }}
                >
                  {BUILDUP_COLS.map((b) => {
                    const val = cSums[b] ?? 0;
                    const hasData = val !== 0;
                    const isHigh = hasData && val === callHighest[b] && callHighest[b] > 0;
                    return (
                      <td key={`c-${b}`} className="boi-cell">
                        {hasData ? (isHigh ? <span className="boi-highest">{fmt(val)}</span> : fmt(val)) : ""}
                      </td>
                    );
                  })}
                  <td className="boi-sep" />
                  <td className={`boi-strike-col ${isAtm ? "boi-atm" : ""}`}>{r.strikePrice.toLocaleString("en-IN")}</td>
                  <td className="boi-sep" />
                  {BUILDUP_COLS.map((b) => {
                    const val = pSums[b] ?? 0;
                    const hasData = val !== 0;
                    const isHigh = hasData && val === putHighest[b] && putHighest[b] > 0;
                    return (
                      <td key={`p-${b}`} className="boi-cell">
                        {hasData ? (isHigh ? <span className="boi-highest">{fmt(val)}</span> : fmt(val)) : ""}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              {BUILDUP_COLS.map((b) => (
                <td key={`cs-${b}`} className="boi-cell boi-total">{fmt(callSums[b]) || "—"}</td>
              ))}
              <td className="boi-sep" />
              <td className="boi-strike-col">Total</td>
              <td className="boi-sep" />
              {BUILDUP_COLS.map((b) => (
                <td key={`ps-${b}`} className="boi-cell boi-total">{fmt(putSums[b]) || "—"}</td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
