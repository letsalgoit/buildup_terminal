import { useCallback, useEffect, useMemo, useState } from "react";
import { getOptionChain, getOptionExpiries, listUnderlyings } from "../../lib/api/endpoints";
import { PRIORITY_OPTION_CHAIN } from "../../lib/live/priorities";
import type { LiveTick } from "../../lib/live/types";
import { useLiveSubscription } from "../../hooks/useLiveSubscription";
import { useWindowLifecycle } from "../../hooks/useWindowLifecycle";
import { BuildupBadge } from "../../components/shared/BuildupBadge";
import type { BuildupCode } from "../../lib/api/types";
import { applyLiveTickToRows, toMirroredRows, type MirroredRow } from "./mapping";
import "./OptionChainWindow.css";

function cellValue(field: string, value: string | number | null): string {
  if (value === null) return "—";
  if (field === "oiChng") return typeof value === "number" ? `${value.toFixed(2)}%` : String(value);
  return String(value);
}

export function OptionChainWindow({ windowId, underlyingSymbol: initialSymbol }: { windowId: string; underlyingSymbol?: string }) {
  useWindowLifecycle(windowId);

  const [underlyings, setUnderlyings] = useState<string[]>([]);
  const [symbol, setSymbol] = useState(initialSymbol ?? "");
  const [expiries, setExpiries] = useState<string[]>([]);
  const [expiry, setExpiry] = useState<string | null>(null);
  const [spot, setSpot] = useState<number | null>(null);
  const [rows, setRows] = useState<MirroredRow[]>([]);

  useEffect(() => {
    void listUnderlyings().then(setUnderlyings);
  }, []);

  useEffect(() => {
    if (!symbol) return;
    void getOptionExpiries(symbol).then((list) => {
      setExpiries(list);
      setExpiry(list[0] ?? null);
    });
  }, [symbol]);

  useEffect(() => {
    if (!symbol || !expiry) return;
    const today = new Date().toISOString().slice(0, 10);
    void getOptionChain(symbol, expiry, today, 5).then((chain) => {
      setSpot(chain.spot);
      setRows(toMirroredRows(chain));
    });
  }, [symbol, expiry]);

  // Every call/put instrument_id currently visible in the chain - this IS the "visible strikes"
  // scope the product requirement means by "visible strikes should receive live WS updates
  // whenever capacity permits": the whole loaded chain, not a further viewport-based subset (no
  // virtualization narrowing here, since option chains are bounded to ~2*(strikes_each_side)+2
  // instruments - see docs/ARCHITECTURE_PLAN.md §M - never thousands of rows).
  const instrumentIds = useMemo(() => {
    const ids = new Set<number>();
    for (const row of rows) {
      if (row.callCells[0]?.instrumentId !== null && row.callCells[0]) ids.add(row.callCells[0].instrumentId as number);
      if (row.putCells[0]?.instrumentId !== null && row.putCells[0]) ids.add(row.putCells[0].instrumentId as number);
    }
    return [...ids];
  }, [rows]);

  const handleTick = useCallback((tick: LiveTick) => {
    setRows((prev) => applyLiveTickToRows(prev, tick.instrument_id, { ltp: tick.ltp, oi: tick.oi }));
  }, []);

  useLiveSubscription(windowId, instrumentIds, PRIORITY_OPTION_CHAIN, handleTick);

  return (
    <div className="option-chain">
      <div className="oc-picker">
        <input list="oc-underlyings" placeholder="Symbol..." value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
        <datalist id="oc-underlyings">
          {underlyings.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        <select value={expiry ?? ""} onChange={(e) => setExpiry(e.target.value)} disabled={expiries.length === 0}>
          {expiries.map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
        {spot !== null && (
          <span className="oc-spot">
            Spot: <span className="num">{spot}</span>
          </span>
        )}
      </div>

      <div className="oc-table-wrap">
        <table className="oc-table">
          <thead>
            <tr>
              <th colSpan={5}>CALL</th>
              <th>STRIKE</th>
              <th colSpan={5}>PUT</th>
            </tr>
            <tr>
              <th>Buildup</th>
              <th>OI Chng</th>
              <th>OI</th>
              <th>LTP</th>
              <th>Moneyness</th>
              <th className="oc-strike-head">STRIKE</th>
              <th>Moneyness</th>
              <th>LTP</th>
              <th>OI</th>
              <th>OI Chng</th>
              <th>Buildup</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.strikePrice} className={row.callCells.find((c) => c.field === "moneyness")?.value === "ATM" ? "oc-atm-row" : ""}>
                {row.callCells.map((cell) => (
                  <td key={`call-${cell.field}`} data-role="call" data-instrument-id={cell.instrumentId ?? undefined} className={cell.field === "moneyness" ? "" : "num"}>
                    {cell.field === "buildup" ? <BuildupBadge code={cell.value as BuildupCode | null} /> : cellValue(cell.field, cell.value)}
                  </td>
                ))}
                <td className="num oc-strike-cell">{row.strikePrice}</td>
                {row.putCells.map((cell) => (
                  <td key={`put-${cell.field}`} data-role="put" data-instrument-id={cell.instrumentId ?? undefined} className={cell.field === "moneyness" ? "" : "num"}>
                    {cell.field === "buildup" ? <BuildupBadge code={cell.value as BuildupCode | null} /> : cellValue(cell.field, cell.value)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
