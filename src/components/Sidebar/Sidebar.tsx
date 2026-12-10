import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listWatchlists, setWatchlistMembers } from "../../lib/api/endpoints";
import { useOiThreshold } from "../../lib/settings/useOiThreshold";
import { PRIORITY_MARKET_WATCH } from "../../lib/live/priorities";
import type { LiveTick } from "../../lib/live/types";
import type { BuildupCode } from "../../lib/api/types";
import { useLiveSubscription } from "../../hooks/useLiveSubscription";
import { BuildupBadge } from "../shared/BuildupBadge";
import { ConnectionStatusBadge } from "../shared/ConnectionStatusBadge";
import { filterBySearch, nextSortDirection, sortAlphabetically, sortByOiChangePct, sortByPriceChangePct, type SortDirection } from "../../windows/MarketWatch/sorting";
import { createThresholdWatcher } from "../AlertToasts/alertStore";
import { loadBoardRows, loadBoardRowsOffline, loadWatchlistRows, loadWatchlistRowsOffline, withDayMetrics, type BoardRow } from "./board";
import "./Sidebar.css";

const SIDEBAR_WINDOW_ID = "sidebar-marketwatch";
const REFRESH_MS = 15000;
const TABS = ["board", "1", "2", "3", "4", "5"] as const;
type Tab = (typeof TABS)[number];

// Buildup codes offered as filter chips (the ones classify_buildup actually emits).
const BUILDUP_FILTER_CODES: BuildupCode[] = ["LB", "SB", "LU", "SC", "NB"];

function fmtPct(v: number | null): string {
  if (v === null) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
}
function pctClass(v: number | null): string {
  if (v === null) return "";
  return v >= 0 ? "oc-oichg-pos" : "oc-oichg-neg";
}

interface SidebarProps {
  onOpenSymbol: (symbol: string, instrumentId?: number) => void;
  onNewWindow: () => void;
}

/**
 * Persistent, shell-level F&O watchlist sidebar - ported from Buildup_v1's desktop/ui/js/
 * sidebar.js. This is Buildup_v1's actual "Market Watch": a permanent panel, never a floating
 * window, showing the full current F&O universe (board tab) plus 5 user watchlists, all sharing
 * the same row shape (LTP/OI/OI Change %/buildup). Clicking a row opens or focuses that symbol's
 * analysis window.
 */
export function Sidebar({ onOpenSymbol, onNewWindow }: SidebarProps) {
  const [activeTab, setActiveTab] = useState<Tab>("board");
  const [boardRows, setBoardRows] = useState<BoardRow[]>([]);
  const [watchlistIds, setWatchlistIds] = useState<Record<string, number[]>>({});
  const [watchlistRowsByTab, setWatchlistRowsByTab] = useState<Record<string, BoardRow[]>>({});
  const [query, setQuery] = useState("");
  const [sortField, setSortField] = useState<"oi" | "price" | "alpha" | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection | null>(null);
  // Shared with every AnalysisWindow via thresholdStore - never a locally-fetched/held value
  // here. The setting UI itself now lives in the single consolidated Settings popover (TopBar);
  // this is purely the confirmed shared value, used for classification/sorting.
  const threshold = useOiThreshold();
  const [addPopoverFor, setAddPopoverFor] = useState<number | null>(null);
  const [offline, setOffline] = useState(false);
  // Multi-select buildup filter: empty set = show all; otherwise show only rows whose day buildup
  // is in the set. "Ticked" chips, per the request.
  const [buildupFilter, setBuildupFilter] = useState<Set<BuildupCode>>(new Set());
  const [liveById, setLiveById] = useState<Map<number, { ltp: number | null; oi: number | null }>>(new Map());

  const thresholdWatcherRef = useRef(createThresholdWatcher());
  // Last-known watchlist membership, mirrored into a ref so the offline fallback in loadAll can
  // read it without adding watchlistIds to loadAll's dependency list (which would reset the
  // refresh interval on every membership change).
  const watchlistIdsRef = useRef(watchlistIds);
  useEffect(() => {
    watchlistIdsRef.current = watchlistIds;
  }, [watchlistIds]);

  const loadAll = useCallback(async () => {
    try {
      const [board, watchlists] = await Promise.all([loadBoardRows(), listWatchlists()]);
      setBoardRows(board);
      const idsByTab: Record<string, number[]> = {};
      for (const wl of watchlists) idsByTab[String(wl.watchlist_id)] = wl.instrument_ids;
      setWatchlistIds(idsByTab);
      const rowsByTab: Record<string, BoardRow[]> = {};
      await Promise.all(
        Object.entries(idsByTab).map(async ([tab, ids]) => {
          rowsByTab[tab] = await loadWatchlistRows(ids);
        }),
      );
      setWatchlistRowsByTab(rowsByTab);
      setOffline(false);

      const boardWithMetrics = board.map((r) => withDayMetrics(r, threshold));
      thresholdWatcherRef.current.check(
        boardWithMetrics.map((r) => ({ underlying_symbol: r.underlyingSymbol, oi_change_pct: r.oiChangePct })),
        threshold,
      );
    } catch {
      // Server unreachable - serve the board and watchlists from the local cache. Watchlist
      // membership (listWatchlists) isn't cached, so reuse the last-known ids from a prior online
      // load; each open changes rarely. Alerts are a live-only concern, so skip the threshold
      // watcher offline.
      try {
        const board = await loadBoardRowsOffline();
        setBoardRows(board);
        const rowsByTab: Record<string, BoardRow[]> = {};
        await Promise.all(
          Object.entries(watchlistIdsRef.current).map(async ([tab, ids]) => {
            rowsByTab[tab] = await loadWatchlistRowsOffline(ids);
          }),
        );
        setWatchlistRowsByTab(rowsByTab);
        setOffline(true);
      } catch (offErr) {
        console.warn("Offline board load failed:", offErr);
      }
    }
  }, [threshold]);

  useEffect(() => {
    void loadAll();
    const timer = setInterval(() => void loadAll(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [loadAll]);

  const currentRows = activeTab === "board" ? boardRows : (watchlistRowsByTab[activeTab] ?? []);
  const instrumentIds = useMemo(() => currentRows.map((r) => r.instrumentId), [currentRows]);

  // With 250+ board rows, applying every single live-tick batch straight to state (up to 4/sec,
  // matching the server's broadcast interval) forces a full filter/sort/metrics recompute and
  // re-render of the entire row list that often - visible as UI jank at full universe size, even
  // though each individual tick is cheap. Buffering incoming ticks in a ref and flushing them as
  // one merged state update at a bounded rate cuts render frequency without any visible loss of
  // "live" feel (sub-second either way) - unlike AnalysisWindow's own tick handling, which stays
  // untouched here since a handful of strikes never had this cost.
  const pendingLiveRef = useRef<Map<number, { ltp: number | null; oi: number | null }>>(new Map());
  const flushScheduledRef = useRef(false);
  const handleTick = useCallback((tick: LiveTick) => {
    pendingLiveRef.current.set(tick.instrument_id, { ltp: tick.ltp, oi: tick.oi });
    if (flushScheduledRef.current) return;
    flushScheduledRef.current = true;
    setTimeout(() => {
      flushScheduledRef.current = false;
      const pending = pendingLiveRef.current;
      pendingLiveRef.current = new Map();
      setLiveById((prev) => {
        const next = new Map(prev);
        for (const [id, v] of pending) next.set(id, v);
        return next;
      });
    }, 500);
  }, []);
  useLiveSubscription(SIDEBAR_WINDOW_ID, instrumentIds, PRIORITY_MARKET_WATCH, handleTick);

  const displayRows = useMemo(() => {
    const withLive = currentRows.map((r) => {
      const live = liveById.get(r.instrumentId);
      return withDayMetrics({ ...r, ltp: live?.ltp ?? r.ltp, oi: live?.oi ?? r.oi }, threshold);
    });
    let filtered = filterBySearch(withLive, query);
    if (buildupFilter.size > 0) filtered = filtered.filter((r) => r.buildup != null && buildupFilter.has(r.buildup));
    if (!sortDir || !sortField) return filtered;
    if (sortField === "alpha") return sortAlphabetically(filtered, sortDir);
    if (sortField === "price") return sortByPriceChangePct(filtered, sortDir);
    return sortByOiChangePct(filtered, sortDir);
  }, [currentRows, liveById, query, sortField, sortDir, threshold, buildupFilter]);

  const toggleBuildupFilter = (code: BuildupCode) => {
    setBuildupFilter((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const toggleSort = (field: "oi" | "price" | "alpha") => {
    if (sortField !== field) {
      setSortField(field);
      setSortDir("desc");
    } else {
      setSortDir((d) => nextSortDirection(d));
    }
  };

  const addToWatchlist = async (watchlistId: number, instrumentId: number) => {
    const current = watchlistIds[String(watchlistId)] ?? [];
    if (!current.includes(instrumentId)) {
      await setWatchlistMembers(watchlistId, [...current, instrumentId]);
      setWatchlistIds((prev) => ({ ...prev, [String(watchlistId)]: [...current, instrumentId] }));
      const rows = await loadWatchlistRows([...current, instrumentId]);
      setWatchlistRowsByTab((prev) => ({ ...prev, [String(watchlistId)]: rows }));
    }
    setAddPopoverFor(null);
  };

  return (
    <aside id="sidebar">
      <div className="sb-toolbar-row">
        <button className="sb-new-window-btn" type="button" onClick={onNewWindow}>
          + New Window
        </button>
        <ConnectionStatusBadge />
      </div>
      {offline &&<div className="sb-offline-note">Offline — cached data</div>}

      <div className="sb-tabs">
        {TABS.map((tab) => (
          <button key={tab} className={`sb-tab ${activeTab === tab ? "sb-tab-active" : ""}`} onClick={() => setActiveTab(tab)}>
            {tab === "board" ? "F&O" : `W${tab}`}
          </button>
        ))}
      </div>

      <input className="sb-search" type="text" placeholder="Search symbol…" value={query} onChange={(e) => setQuery(e.target.value)} />

      <div className="sb-sort-row">
        <button
          type="button"
          className={`sb-sort-btn ${sortField === "oi" ? "sb-sort-active" : ""}`}
          onClick={() => toggleSort("oi")}
          title="Sort by OI Change %"
        >
          OI Chg % <span>{sortField === "oi" ? (sortDir === "desc" ? "▼" : "▲") : "—"}</span>
        </button>
        <button
          type="button"
          className={`sb-sort-btn ${sortField === "price" ? "sb-sort-active" : ""}`}
          onClick={() => toggleSort("price")}
          title="Sort by Price Change %"
        >
          Price % <span>{sortField === "price" ? (sortDir === "desc" ? "▼" : "▲") : "—"}</span>
        </button>
        <button
          type="button"
          className={`sb-sort-btn ${sortField === "alpha" ? "sb-sort-active" : ""}`}
          onClick={() => toggleSort("alpha")}
          title="Sort alphabetically"
        >
          A-Z <span>{sortField === "alpha" ? (sortDir === "desc" ? "▼" : "▲") : "—"}</span>
        </button>
      </div>

      <div className="sb-buildup-filter" title="Show only symbols with these buildups (tick any)">
        {BUILDUP_FILTER_CODES.map((code) => (
          <button
            key={code}
            type="button"
            className={`sb-bf-chip ${buildupFilter.has(code) ? "sb-bf-active" : ""}`}
            onClick={() => toggleBuildupFilter(code)}
          >
            {code}
          </button>
        ))}
        {buildupFilter.size > 0 && (
          <button type="button" className="sb-bf-clear" onClick={() => setBuildupFilter(new Set())} title="Clear buildup filter">
            ✕
          </button>
        )}
      </div>

      <div className="sb-list">
        {displayRows.length === 0 && <div className="sb-empty">No symbols</div>}
        {displayRows.map((row) => (
          <div key={row.instrumentId} className="sb-row" onClick={() => onOpenSymbol(row.underlyingSymbol, row.instrumentId)}>
            <div className="sb-row-top">
              <span className="sb-symbol">{row.underlyingSymbol}</span>
              {row.lotSize != null && <span className="sb-lot" title="Lot size">×{row.lotSize}</span>}
              {activeTab === "board" && (
                <button
                  type="button"
                  className="oc-add-btn sb-add-btn"
                  title="Add to watchlist"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAddPopoverFor(addPopoverFor === row.instrumentId ? null : row.instrumentId);
                  }}
                >
                  +
                </button>
              )}
              <span className="sb-ltp">{row.ltp ?? "—"}</span>
              <span className={`sb-pricechg ${pctClass(row.priceChangePct)}`}>{fmtPct(row.priceChangePct)}</span>
            </div>
            <div className="sb-row-bottom">
              <span className="sb-oi">OI {row.oi ?? "—"}</span>
              <span className={`sb-oichg ${pctClass(row.oiChangePct)}`}>{fmtPct(row.oiChangePct)}</span>
              <BuildupBadge code={row.buildup} />
            </div>
            {addPopoverFor === row.instrumentId && (
              <div className="oc-watchlist-popover" onClick={(e) => e.stopPropagation()}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" onClick={() => void addToWatchlist(n, row.instrumentId)}>
                    W{n}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
