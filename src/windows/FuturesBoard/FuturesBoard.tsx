import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PRIORITY_MARKET_WATCH } from "../../lib/live/priorities";
import type { LiveTick } from "../../lib/live/types";
import type { BuildupCode } from "../../lib/api/types";
import { useLiveSubscription } from "../../hooks/useLiveSubscription";
import { useOiThreshold } from "../../lib/settings/useOiThreshold";
import { BuildupBadge } from "../../components/shared/BuildupBadge";
import { ConnectionStatusBadge } from "../../components/shared/ConnectionStatusBadge";
import { loadBoardRows, withDayMetrics, type BoardRow } from "../../components/Sidebar/board";
import {
  filterBySearch,
  nextSortDirection,
  sortAlphabetically,
  sortByOiChangePct,
  sortByPriceChangePct,
  type SortDirection,
} from "../MarketWatch/sorting";
import { windowActions } from "../../state/windowActions";
import "./FuturesBoard.css";

const REFRESH_MS = 15000;
const BUILDUP_CODES: BuildupCode[] = ["LB", "SB", "LU", "SC", "NB"];

function fmtPct(v: number | null): string {
  if (v === null) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
}
function pctClass(v: number | null): string {
  return v == null ? "" : v >= 0 ? "fb-pos" : "fb-neg";
}

/** Dedicated live futures board (feature #9): the whole F&O futures universe in one sortable,
 * filterable table, streaming live over the shared WebSocket. Shares the Sidebar's board loaders,
 * live-subscription discipline, and sorting so the two can never diverge. */
export function FuturesBoard({ windowId, minimized }: { windowId: string; minimized: boolean }) {
  const [rows, setRows] = useState<BoardRow[]>([]);
  const [query, setQuery] = useState("");
  const [sortField, setSortField] = useState<"oi" | "price" | "alpha" | null>("oi");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [buildupFilter, setBuildupFilter] = useState<Set<BuildupCode>>(new Set());
  const [liveById, setLiveById] = useState<Map<number, { ltp: number | null; oi: number | null }>>(new Map());
  const threshold = useOiThreshold();

  const loadAll = useCallback(async () => {
    try {
      setRows(await loadBoardRows());
    } catch {
      /* best-effort; keep last rows */
    }
  }, []);
  useEffect(() => {
    void loadAll();
    const t = setInterval(() => void loadAll(), REFRESH_MS);
    return () => clearInterval(t);
  }, [loadAll]);

  const instrumentIds = useMemo(() => rows.map((r) => r.instrumentId), [rows]);

  // Buffer ticks and flush at a bounded rate - a full futures universe is ~200 rows, re-sorting on
  // every individual tick would be needless churn (same reasoning as the Sidebar).
  const pendingRef = useRef<Map<number, { ltp: number | null; oi: number | null }>>(new Map());
  const scheduledRef = useRef(false);
  const handleTick = useCallback((tick: LiveTick) => {
    pendingRef.current.set(tick.instrument_id, { ltp: tick.ltp, oi: tick.oi });
    if (scheduledRef.current) return;
    scheduledRef.current = true;
    setTimeout(() => {
      scheduledRef.current = false;
      const pending = pendingRef.current;
      pendingRef.current = new Map();
      setLiveById((prev) => {
        const next = new Map(prev);
        for (const [id, v] of pending) next.set(id, v);
        return next;
      });
    }, 500);
  }, []);
  useLiveSubscription(windowId, minimized ? [] : instrumentIds, PRIORITY_MARKET_WATCH, handleTick);

  const display = useMemo(() => {
    const withLive = rows.map((r) => {
      const live = liveById.get(r.instrumentId);
      return withDayMetrics({ ...r, ltp: live?.ltp ?? r.ltp, oi: live?.oi ?? r.oi }, threshold);
    });
    let filtered = filterBySearch(withLive, query);
    if (buildupFilter.size > 0) filtered = filtered.filter((r) => r.buildup != null && buildupFilter.has(r.buildup));
    if (sortField === "alpha") return sortAlphabetically(filtered, sortDir);
    if (sortField === "price") return sortByPriceChangePct(filtered, sortDir);
    return sortByOiChangePct(filtered, sortDir);
  }, [rows, liveById, query, sortField, sortDir, threshold, buildupFilter]);

  const toggleSort = (field: "oi" | "price" | "alpha") => {
    if (sortField !== field) {
      setSortField(field);
      setSortDir("desc");
    } else {
      setSortDir((d) => nextSortDirection(d));
    }
  };
  const arrow = (field: string) => (sortField === field ? (sortDir === "desc" ? " ▼" : " ▲") : "");
  const toggleBuildup = (c: BuildupCode) =>
    setBuildupFilter((prev) => {
      const n = new Set(prev);
      n.has(c) ? n.delete(c) : n.add(c);
      return n;
    });

  return (
    <div className="fb-root">
      <div className="fb-toolbar">
        <input className="fb-search" type="text" placeholder="Search symbol…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="fb-filter">
          {BUILDUP_CODES.map((c) => (
            <button key={c} type="button" className={`fb-chip ${buildupFilter.has(c) ? "fb-chip-on" : ""}`} onClick={() => toggleBuildup(c)}>
              {c}
            </button>
          ))}
        </span>
        <span className="fb-spacer" />
        <ConnectionStatusBadge />
      </div>
      <div className="fb-table-wrap">
        <table className="fb-table">
          <thead>
            <tr>
              <th className="fb-click" onClick={() => toggleSort("alpha")}>Symbol{arrow("alpha")}</th>
              <th>Lot</th>
              <th className="fb-num">LTP</th>
              <th className="fb-num fb-click" onClick={() => toggleSort("price")}>Price %{arrow("price")}</th>
              <th className="fb-num">OI</th>
              <th className="fb-num fb-click" onClick={() => toggleSort("oi")}>OI Chg %{arrow("oi")}</th>
              <th>Buildup</th>
            </tr>
          </thead>
          <tbody>
            {display.length === 0 && (
              <tr><td colSpan={7} className="fb-empty">No symbols</td></tr>
            )}
            {display.map((r) => (
              <tr key={r.instrumentId} className="fb-row" onClick={() => windowActions.openSymbol(r.underlyingSymbol, r.instrumentId)}>
                <td className="fb-sym">{r.underlyingSymbol}</td>
                <td className="fb-lot">{r.lotSize ?? "—"}</td>
                <td className="fb-num">{r.ltp ?? "—"}</td>
                <td className={`fb-num ${pctClass(r.priceChangePct)}`}>{fmtPct(r.priceChangePct)}</td>
                <td className="fb-num fb-oi">{r.oi ?? "—"}</td>
                <td className={`fb-num fb-oi ${pctClass(r.oiChangePct)}`}>{fmtPct(r.oiChangePct)}</td>
                <td><BuildupBadge code={r.buildup} side="futures" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
