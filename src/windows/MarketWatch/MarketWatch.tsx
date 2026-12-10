import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeDayMetrics } from "../../lib/buildup/classify";
import { getDayReference, getInstrumentsByIds, listWatchlists, searchInstruments, setWatchlistMembers } from "../../lib/api/endpoints";
import type { InstrumentOut } from "../../lib/api/types";
import { searchCachedInstruments } from "../../lib/db/sqlite";
import { PRIORITY_MARKET_WATCH } from "../../lib/live/priorities";
import type { LiveTick } from "../../lib/live/types";
import { useLiveSubscription } from "../../hooks/useLiveSubscription";
import { useWindowLifecycle } from "../../hooks/useWindowLifecycle";
import { BuildupBadge } from "../../components/shared/BuildupBadge";
import { getDb } from "../../state/appSingletons";
import { syncWatchedInstrumentHistory } from "../../state/backgroundSync";
import { filterBySearch, nextSortDirection, sortByOiChangePct, type SortDirection } from "./sorting";
import "./MarketWatch.css";

const DEFAULT_WATCHLIST_ID = 1;
const OI_THRESHOLD_PCT = 10; // TODO(Phase 3): fetch from GET /api/settings/threshold instead of hardcoding

interface Row {
  instrumentId: number;
  underlyingSymbol: string;
  tradingSymbol: string;
  ltp: number | null;
  prevClose: number | null;
  oi: number | null;
  prevOi: number | null;
  oiChangePct: number | null;
  connectionState: string;
}

function toRow(inst: InstrumentOut): Row {
  return {
    instrumentId: inst.instrument_id,
    underlyingSymbol: inst.underlying_symbol,
    tradingSymbol: inst.trading_symbol,
    ltp: null,
    prevClose: null,
    oi: null,
    prevOi: null,
    oiChangePct: null,
    connectionState: "unknown",
  };
}

export function MarketWatch({ windowId }: { windowId: string }) {
  useWindowLifecycle(windowId);

  const [rows, setRows] = useState<Map<number, Row>>(new Map());
  const [query, setQuery] = useState("");
  const [sortDir, setSortDir] = useState<SortDirection | null>(null);
  const [addQuery, setAddQuery] = useState("");
  const [addResults, setAddResults] = useState<InstrumentOut[]>([]);

  const [offline, setOffline] = useState(false);

  // Load the persisted default watchlist on mount, hydrate instrument details, then fetch each
  // row's previous-trading-day close/OI reference (needed for Price Change %/OI Change %/
  // Buildup - the live WS tick only ever carries CURRENT ltp/oi, never a day-level comparison).
  // Falls back to the local SQLite cache (docs/ARCHITECTURE_PLAN.md: "Desktop must be able to
  // use already-synced historical data offline") if the VPS is unreachable - the offline path
  // shows whatever instrument identities were last synced, with no live/day-level data (neither
  // is meaningful offline), clearly flagged via the `offline` banner rather than silently
  // presenting stale numbers as current.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const watchlists = await listWatchlists();
        const mine = watchlists.find((w) => w.watchlist_id === DEFAULT_WATCHLIST_ID);
        if (!mine || mine.instrument_ids.length === 0) return;
        const instruments = await getInstrumentsByIds(mine.instrument_ids);
        if (cancelled) return;
        setOffline(false);
        setRows((prev) => {
          const next = new Map(prev);
          for (const inst of instruments) if (!next.has(inst.instrument_id)) next.set(inst.instrument_id, toRow(inst));
          return next;
        });
        for (const inst of instruments) syncWatchedInstrumentHistory(inst.instrument_id);

        const dayRefs = await getDayReference(instruments.map((i) => i.instrument_id));
        if (cancelled) return;
        setRows((prev) => {
          const next = new Map(prev);
          for (const ref of dayRefs) {
            const row = next.get(ref.instrument_id);
            if (row) next.set(ref.instrument_id, { ...row, prevClose: ref.prev_close, prevOi: ref.prev_oi });
          }
          return next;
        });
      } catch (err) {
        console.warn("Market Watch: backend unreachable, falling back to local SQLite cache:", err);
        if (cancelled) return;
        setOffline(true);
        const db = await getDb();
        const cached = await searchCachedInstruments(db, "", 100);
        if (cancelled) return;
        setRows((prev) => {
          const next = new Map(prev);
          for (const inst of cached) {
            if (!next.has(inst.instrument_id)) {
              next.set(inst.instrument_id, {
                instrumentId: inst.instrument_id,
                underlyingSymbol: inst.underlying_symbol,
                tradingSymbol: inst.trading_symbol,
                ltp: null,
                prevClose: null,
                oi: null,
                prevOi: null,
                oiChangePct: null,
                connectionState: "offline",
              });
            }
          }
          return next;
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const instrumentIds = useMemo(() => [...rows.keys()], [rows]);

  const handleTick = useCallback((tick: LiveTick) => {
    setRows((prev) => {
      const row = prev.get(tick.instrument_id);
      if (!row) return prev;
      const next = new Map(prev);
      next.set(tick.instrument_id, { ...row, ltp: tick.ltp, oi: tick.oi, connectionState: tick.connection_state });
      return next;
    });
  }, []);

  useLiveSubscription(windowId, instrumentIds, PRIORITY_MARKET_WATCH, handleTick);

  // Search-to-add: remote lookup, results offered as "add to Market Watch".
  useEffect(() => {
    if (!addQuery.trim()) {
      setAddResults([]);
      return;
    }
    let cancelled = false;
    const handle = setTimeout(async () => {
      const results = await searchInstruments(addQuery, 10);
      if (!cancelled) setAddResults(results);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [addQuery]);

  const addInstrument = useCallback(async (inst: InstrumentOut) => {
    setRows((prev) => {
      if (prev.has(inst.instrument_id)) return prev;
      const next = new Map(prev);
      next.set(inst.instrument_id, toRow(inst));
      return next;
    });
    const dayRefs = await getDayReference([inst.instrument_id]);
    if (dayRefs[0]) {
      setRows((prev) => {
        const row = prev.get(inst.instrument_id);
        if (!row) return prev;
        const next = new Map(prev);
        next.set(inst.instrument_id, { ...row, prevClose: dayRefs[0].prev_close, prevOi: dayRefs[0].prev_oi });
        return next;
      });
    }
    setAddQuery("");
    setAddResults([]);
    const watchlists = await listWatchlists();
    const mine = watchlists.find((w) => w.watchlist_id === DEFAULT_WATCHLIST_ID);
    const currentIds = mine?.instrument_ids ?? [];
    if (!currentIds.includes(inst.instrument_id)) {
      await setWatchlistMembers(DEFAULT_WATCHLIST_ID, [...currentIds, inst.instrument_id]);
    }
  }, []);

  const displayRows = useMemo(() => {
    const withMetrics = [...rows.values()].map((r) => ({
      ...r,
      ...computeDayMetrics(r.ltp, r.prevClose, r.oi, r.prevOi, OI_THRESHOLD_PCT),
    }));
    const filtered = filterBySearch(withMetrics.map((r) => ({ ...r, underlyingSymbol: r.underlyingSymbol, tradingSymbol: r.tradingSymbol })), query);
    return sortDir ? sortByOiChangePct(filtered, sortDir) : filtered;
  }, [rows, query, sortDir]);

  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: displayRows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 28,
    overscan: 12,
  });

  return (
    <div className="market-watch">
      {offline && <div className="mw-offline-banner">Backend unreachable - showing locally cached symbols (offline mode)</div>}
      <div className="mw-toolbar">
        <input className="mw-search" placeholder="Filter watched symbols..." value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="mw-add">
          <input placeholder="+ add symbol..." value={addQuery} onChange={(e) => setAddQuery(e.target.value)} />
          {addResults.length > 0 && (
            <ul className="mw-add-results">
              {addResults.map((inst) => (
                <li key={inst.instrument_id} onClick={() => void addInstrument(inst)}>
                  {inst.underlying_symbol} <span className="text-muted">{inst.instrument_type}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="mw-table-head">
        <span className="mw-col-symbol">Symbol</span>
        <span className="num">LTP</span>
        <span className="num">Chg %</span>
        <span className="num">OI</span>
        <span className="num sortable" onClick={() => setSortDir((d) => nextSortDirection(d))} data-testid="oi-chng-header">
          OI Chng % {sortDir === "desc" ? "▼" : sortDir === "asc" ? "▲" : ""}
        </span>
        <span>Buildup</span>
      </div>

      <div className="mw-table-body" ref={parentRef}>
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((vRow) => {
            const row = displayRows[vRow.index];
            return (
              <div key={row.instrumentId} className="mw-row" style={{ position: "absolute", top: 0, left: 0, width: "100%", height: vRow.size, transform: `translateY(${vRow.start}px)` }} data-instrument-id={row.instrumentId}>
                <span className="mw-col-symbol">{row.underlyingSymbol}</span>
                <span className="num">{row.ltp ?? "—"}</span>
                <span className={`num ${row.priceChangePct !== null ? (row.priceChangePct >= 0 ? "text-up" : "text-down") : "text-muted"}`}>{row.priceChangePct !== null ? row.priceChangePct.toFixed(2) : "—"}</span>
                <span className="num">{row.oi ?? "—"}</span>
                <span className={`num ${row.oiChangePct !== null ? (row.oiChangePct >= 0 ? "text-up" : "text-down") : "text-muted"}`}>{row.oiChangePct !== null ? row.oiChangePct.toFixed(2) : "—"}</span>
                <span>
                  <BuildupBadge code={row.buildup} />
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
