import { useCallback, useEffect, useMemo, useState } from "react";
import { getFutureExpiries, getOptionChain, listUnderlyings } from "../../lib/api/endpoints";
import { PRIORITY_FUTURES } from "../../lib/live/priorities";
import type { LiveTick } from "../../lib/live/types";
import { useLiveSubscription } from "../../hooks/useLiveSubscription";
import { useWindowLifecycle } from "../../hooks/useWindowLifecycle";
import { BuildupBadge } from "../../components/shared/BuildupBadge";
import { toFuturesTopBarData } from "./topBar";
import "./FuturesWindow.css";

/**
 * Reuses GET /api/option-chain/{symbol} (Phase 1's existing contract) rather than a dedicated
 * futures-only endpoint - only `.futures` is used here, `.strikes` is discarded. A standalone
 * lightweight futures endpoint would avoid the unused strikes payload; deferred as a Phase 3
 * optimization rather than growing the Phase 1 API surface for this window alone.
 */
export function FuturesWindow({ windowId, underlyingSymbol: initialSymbol }: { windowId: string; underlyingSymbol?: string }) {
  useWindowLifecycle(windowId);

  const [underlyings, setUnderlyings] = useState<string[]>([]);
  const [symbol, setSymbol] = useState(initialSymbol ?? "");
  const [expiries, setExpiries] = useState<string[]>([]);
  const [expiry, setExpiry] = useState<string | null>(null);

  const [futInstrumentId, setFutInstrumentId] = useState<number | null>(null);
  const [tradingSymbol, setTradingSymbol] = useState<string | null>(null);
  const [prevClose, setPrevClose] = useState<number | null>(null);
  const [prevOi, setPrevOi] = useState<number | null>(null);
  const [live, setLive] = useState<{ ltp: number | null; oi: number | null }>({ ltp: null, oi: null });
  const [dayBuildup, setDayBuildup] = useState<string | null>(null);
  const [dayOiChange, setDayOiChange] = useState<number | null>(null);
  const [dayOiChangePct, setDayOiChangePct] = useState<number | null>(null);

  useEffect(() => {
    void listUnderlyings().then(setUnderlyings);
  }, []);

  useEffect(() => {
    if (!symbol) return;
    void getFutureExpiries(symbol).then((list) => {
      setExpiries(list);
      setExpiry(list[0] ?? null);
    });
  }, [symbol]);

  useEffect(() => {
    if (!symbol || !expiry) return;
    const today = new Date().toISOString().slice(0, 10);
    void getOptionChain(symbol, expiry, today, 5, expiry).then((chain) => {
      setFutInstrumentId(chain.futures.instrument_id);
      setTradingSymbol(chain.futures.trading_symbol);
      setPrevClose(chain.futures.prev_close);
      setPrevOi(chain.futures.prev_day_oi);
      setDayBuildup(chain.futures.day_buildup);
      setDayOiChange(chain.futures.day_oi_change);
      setDayOiChangePct(chain.futures.day_oi_change_pct);
      if (chain.futures.live) setLive({ ltp: chain.futures.live.ltp, oi: chain.futures.live.oi });
    });
  }, [symbol, expiry]);

  const handleTick = useCallback((tick: LiveTick) => {
    setLive({ ltp: tick.ltp, oi: tick.oi });
  }, []);

  useLiveSubscription(windowId, futInstrumentId !== null ? [futInstrumentId] : [], PRIORITY_FUTURES, handleTick);

  // day_buildup/day_oi_change(_pct) come straight from the backend (authoritative, Previous
  // Trading Day basis - see backend/app/services/option_chain.py) and are NOT recomputed
  // client-side from the live tick, matching the product requirement precisely: the badge must
  // never silently drift to a client-computed value that could disagree with the backend's.
  // Price Change/% IS computed client-side from the live LTP against prev_close, since that
  // needs to update on every tick without a round-trip.
  const topBar = useMemo(() => {
    return toFuturesTopBarData({
      instrument_id: futInstrumentId,
      trading_symbol: tradingSymbol,
      expiry,
      live: live.ltp !== null ? { snapshot_ts: "", ltp: live.ltp, oi: live.oi, data_quality: "ok", oi_diff: null, traded_contracts: null, oi_change_pct: null, label: null, reliable: null } : null,
      slabs: [],
      prev_close: prevClose,
      prev_day_oi: prevOi,
      day_oi_change: dayOiChange,
      day_oi_change_pct: dayOiChangePct,
      day_buildup: dayBuildup as never,
    });
    // priceChange/% are computed inside toFuturesTopBarData itself, from live.ltp vs prev_close
    // - that recomputes on every live tick without a round-trip, matching the requirement that
    // this stays live tick-by-tick. day_buildup/day_oi_change(_pct) above come straight from the
    // backend (authoritative, Previous Trading Day basis - see
    // backend/app/services/option_chain.py) and are never recomputed client-side.
  }, [live, prevClose, prevOi, dayOiChange, dayOiChangePct, dayBuildup, futInstrumentId, tradingSymbol, expiry]);

  return (
    <div className="futures-window">
      <div className="fw-picker">
        <input list="fw-underlyings" placeholder="Symbol..." value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
        <datalist id="fw-underlyings">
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
      </div>

      {tradingSymbol && (
        <div className="fw-topbar" data-testid="futures-topbar">
          <div className="fw-field">
            <span className="fw-label">LTP</span>
            <span className="num">{topBar.ltp ?? "—"}</span>
          </div>
          <div className="fw-field">
            <span className="fw-label">Price Chg</span>
            <span className={`num ${(topBar.priceChange ?? 0) >= 0 ? "text-up" : "text-down"}`}>{topBar.priceChange?.toFixed(2) ?? "—"}</span>
          </div>
          <div className="fw-field">
            <span className="fw-label">Price Chg %</span>
            <span className={`num ${(topBar.priceChangePct ?? 0) >= 0 ? "text-up" : "text-down"}`}>{topBar.priceChangePct?.toFixed(2) ?? "—"}</span>
          </div>
          <div className="fw-field">
            <span className="fw-label">OI</span>
            <span className="num">{topBar.oi ?? "—"}</span>
          </div>
          <div className="fw-field">
            <span className="fw-label">OI Chg</span>
            <span className="num">{topBar.oiChange ?? "—"}</span>
          </div>
          <div className="fw-field">
            <span className="fw-label">OI Chg %</span>
            <span className="num">{topBar.oiChangePct?.toFixed(2) ?? "—"}</span>
          </div>
          <div className="fw-field">
            <span className="fw-label">Buildup</span>
            <BuildupBadge code={topBar.buildup} />
          </div>
        </div>
      )}
    </div>
  );
}
