import { useCallback, useEffect, useMemo, useState } from "react";
import { searchInstruments } from "../../lib/api/endpoints";
import type { InstrumentOut } from "../../lib/api/types";
import type { LiveTick } from "../../lib/live/types";
import { PRIORITY_OPTION_CHAIN } from "../../lib/live/priorities";
import { useLiveSubscription } from "../../hooks/useLiveSubscription";
import { ConnectionStatusBadge } from "../../components/shared/ConnectionStatusBadge";
import { SymbolCombo } from "../AnalysisWindow/SymbolCombo";
import { popOutWindow } from "../../state/popout";
import "./MarketCapital.css";

interface Item {
  id: number;
  label: string;
  lotSize: number | null;
}
type Basket = "bullish" | "bearish";

/** Money deployed = OI (lots) x lot size x LTP = open-interest notional. OI from the live tick is
 * already in lots, so multiplying by lot size gives shares, then x LTP the rupee notional. */
function money(ltp: number | null, oiLots: number | null, lotSize: number | null): number | null {
  if (ltp == null || oiLots == null || !lotSize) return null;
  return oiLots * lotSize * ltp;
}
function fmtCr(v: number | null): string {
  if (v == null) return "—";
  return `₹${(v / 1e7).toLocaleString("en-IN", { maximumFractionDigits: 2 })} Cr`;
}

/** Feature #10 - Market Capital. Build a bullish basket and a bearish basket from any call / put /
 * future, and compare how much open-interest money is deployed on each side, live. */
export function MarketCapital({ windowId, minimized }: { windowId: string; minimized: boolean }) {
  const [symbol, setSymbol] = useState("");
  const [instruments, setInstruments] = useState<InstrumentOut[]>([]);
  const [type, setType] = useState<"FUT" | "CE" | "PE">("FUT");
  const [strike, setStrike] = useState<number | null>(null);
  const [bullish, setBullish] = useState<Item[]>([]);
  const [bearish, setBearish] = useState<Item[]>([]);
  const [liveById, setLiveById] = useState<Map<number, { ltp: number | null; oi: number | null }>>(new Map());

  useEffect(() => {
    if (!symbol) {
      setInstruments([]);
      return;
    }
    void searchInstruments(symbol, 2000).then((rows) => setInstruments(rows.filter((r) => r.underlying_symbol === symbol)));
  }, [symbol]);

  // Nearest expiry only, to keep the strike picker simple.
  const nearestOptExpiry = useMemo(() => {
    const exps = instruments.filter((i) => (i.instrument_type === "CE" || i.instrument_type === "PE") && i.expiry_date).map((i) => i.expiry_date!);
    return exps.length ? [...exps].sort()[0] : null;
  }, [instruments]);
  const strikes = useMemo(() => {
    if (type === "FUT") return [];
    return [...new Set(instruments.filter((i) => i.instrument_type === type && i.expiry_date === nearestOptExpiry && i.strike_price >= 0).map((i) => i.strike_price))].sort((a, b) => a - b);
  }, [instruments, type, nearestOptExpiry]);
  useEffect(() => {
    if (type !== "FUT" && strikes.length && (strike == null || !strikes.includes(strike))) setStrike(strikes[Math.floor(strikes.length / 2)]);
  }, [strikes, type, strike]);

  const resolveItem = useCallback((): Item | null => {
    if (type === "FUT") {
      const futs = instruments.filter((i) => i.instrument_type === "FUT" && i.expiry_date).sort((a, b) => (a.expiry_date! < b.expiry_date! ? -1 : 1));
      const f = futs[0];
      return f ? { id: f.instrument_id, label: `${symbol} FUT`, lotSize: f.lot_size } : null;
    }
    const inst = instruments.find((i) => i.instrument_type === type && i.expiry_date === nearestOptExpiry && i.strike_price === strike);
    return inst ? { id: inst.instrument_id, label: `${symbol} ${strike} ${type}`, lotSize: inst.lot_size } : null;
  }, [instruments, type, strike, nearestOptExpiry, symbol]);

  const add = (basket: Basket) => {
    const item = resolveItem();
    if (!item) return;
    const set = basket === "bullish" ? setBullish : setBearish;
    set((prev) => (prev.some((p) => p.id === item.id) ? prev : [...prev, item]));
  };
  const remove = (basket: Basket, id: number) => (basket === "bullish" ? setBullish : setBearish)((prev) => prev.filter((p) => p.id !== id));

  const allIds = useMemo(() => [...new Set([...bullish, ...bearish].map((i) => i.id))], [bullish, bearish]);
  const handleTick = useCallback((tick: LiveTick) => {
    setLiveById((prev) => {
      const next = new Map(prev);
      next.set(tick.instrument_id, { ltp: tick.ltp, oi: tick.oi });
      return next;
    });
  }, []);
  useLiveSubscription(windowId, minimized ? [] : allIds, PRIORITY_OPTION_CHAIN, handleTick);

  const basketTotal = (items: Item[]) =>
    items.reduce((sum, it) => {
      const live = liveById.get(it.id);
      const m = money(live?.ltp ?? null, live?.oi ?? null, it.lotSize);
      return m == null ? sum : sum + m;
    }, 0);
  const bullTotal = basketTotal(bullish);
  const bearTotal = basketTotal(bearish);

  const renderBasket = (name: string, basket: Basket, items: Item[], total: number) => (
    <div className="mc-basket">
      <div className={`mc-basket-head mc-${basket}`}>
        {name} <span className="mc-total">{fmtCr(total)}</span>
      </div>
      <table className="mc-table">
        <thead>
          <tr><th>Instrument</th><th className="mc-num">OI</th><th className="mc-num">LTP</th><th className="mc-num">Lot</th><th className="mc-num">Money</th><th></th></tr>
        </thead>
        <tbody>
          {items.length === 0 && <tr><td colSpan={6} className="mc-empty">Add call / put / future</td></tr>}
          {items.map((it) => {
            const live = liveById.get(it.id);
            return (
              <tr key={it.id}>
                <td className="mc-label">{it.label}</td>
                <td className="mc-num mc-oi">{live?.oi ?? "—"}</td>
                <td className="mc-num">{live?.ltp ?? "—"}</td>
                <td className="mc-num">{it.lotSize ?? "—"}</td>
                <td className="mc-num mc-money">{fmtCr(money(live?.ltp ?? null, live?.oi ?? null, it.lotSize))}</td>
                <td><button type="button" className="mc-x" onClick={() => remove(basket, it.id)}>✕</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const verdict = bullTotal === bearTotal ? "Balanced" : bullTotal > bearTotal ? "Bullish capital leads" : "Bearish capital leads";

  return (
    <div className="mc-root">
      <div className="mc-addbar">
        <SymbolCombo value={symbol} onSelect={setSymbol} />
        <select value={type} onChange={(e) => setType(e.target.value as "FUT" | "CE" | "PE")}>
          <option value="FUT">Future</option>
          <option value="CE">Call</option>
          <option value="PE">Put</option>
        </select>
        {type !== "FUT" && (
          <select value={strike ?? ""} onChange={(e) => setStrike(Number(e.target.value))} disabled={strikes.length === 0}>
            {strikes.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        <button type="button" className="mc-add mc-add-bull" onClick={() => add("bullish")} disabled={!symbol}>+ Bullish</button>
        <button type="button" className="mc-add mc-add-bear" onClick={() => add("bearish")} disabled={!symbol}>+ Bearish</button>
        <span className="mc-spacer" />
        <button type="button" className="mc-add" style={{ background: "var(--panel)", color: "var(--text-secondary)", borderColor: "var(--border)" }} title="Pop out into its own window" onClick={() => void popOutWindow("market-capital", { title: "Market Capital", width: "760", height: "520" })}>⧉</button>
        <ConnectionStatusBadge />
      </div>
      <div className="mc-verdict">
        {verdict} · Bullish {fmtCr(bullTotal)} vs Bearish {fmtCr(bearTotal)}
      </div>
      <div className="mc-baskets">
        {renderBasket("Bullish", "bullish", bullish, bullTotal)}
        {renderBasket("Bearish", "bearish", bearish, bearTotal)}
      </div>
    </div>
  );
}
