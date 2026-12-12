import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getOptionChain, getOptionExpiries, getFutureExpiries, listUnderlyings } from "../../lib/api/endpoints";
import { buildupLabelOf } from "../../lib/settings/buildupColors";
import { registerPopout, unregisterPopout } from "../../lib/settings/popoutRegistry";
import { popOutWindow } from "../../state/popout";
import { SymbolCombo } from "../AnalysisWindow/SymbolCombo";
import { todayIST } from "../AnalysisWindow/slabs";
import { buildOfflineOptionChain, resolveOfflineExpiries, OfflineIntervalUnsupported } from "../../lib/offline/offlineOptionChain";
import { getDb } from "../../state/appSingletons";
import type { OptionChainOut, StrikeRowOut } from "../../lib/api/types";
import "./BuildupOiWindow.css";

type Mode = "live" | "back";

interface AllComponents {
  lb: number; lu: number; buyerDiff: number;
  sb: number; sc: number; sellerDiff: number;
}

interface NotificationEntry {
  time: Date;
  prevBuyerCallStrike: number | null;
  buyerCallStrike: number | null;
  buyerCallValue: number | null;
  prevBuyerPutStrike: number | null;
  buyerPutStrike: number | null;
  buyerPutValue: number | null;
}

function fmt(v: number | null): string {
  if (v == null) return "";
  return v.toLocaleString("en-IN");
}

function fmtTime(d: Date): string {
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

const TIME_HOURS = ["1","2","3","4","5","6","7","8","9","10","11","12"];
const TIME_MINS  = ["00","05","10","15","20","25","30","35","40","45","50","55"];

function split12(time24: string, fallback = "09:15"): [string, string, "AM" | "PM"] {
  const t = time24 || fallback;
  const [hStr, mStr] = t.split(":");
  const hNum = parseInt(hStr, 10);
  if (isNaN(hNum)) { const [fh, fm] = fallback.split(":"); const n = parseInt(fh, 10); return [String(n > 12 ? n - 12 : n || 12), fm, n >= 12 ? "PM" : "AM"]; }
  const period: "AM" | "PM" = hNum >= 12 ? "PM" : "AM";
  const h12 = hNum === 0 ? 12 : hNum > 12 ? hNum - 12 : hNum;
  const mNorm = String(Math.floor(parseInt(mStr || "0", 10) / 5) * 5).padStart(2, "0");
  return [String(h12), mNorm, period];
}

function combine12(h: string, m: string, period: "AM" | "PM"): string {
  let hNum = parseInt(h, 10);
  if (isNaN(hNum)) hNum = 9;
  if (period === "AM" && hNum === 12) hNum = 0;
  if (period === "PM" && hNum !== 12) hNum += 12;
  return `${String(hNum).padStart(2, "0")}:${m}`;
}

function slabTimeIST(ts: string): string {
  if (!ts) return "99:99";
  // Fast path: timestamp already has IST offset (+05:30) — extract HH:MM directly
  const istMatch = ts.match(/T(\d{2}:\d{2}).*[+-]0?5:?30/);
  if (istMatch) return istMatch[1];
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "99:99";
  const istMs = d.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  return `${ist.getUTCHours().toString().padStart(2, "0")}:${ist.getUTCMinutes().toString().padStart(2, "0")}`;
}

function isLastThursdayOfMonth(dateStr: string): boolean {
  const d = new Date(dateStr + "T00:00:00");
  if (d.getDay() !== 4) return false;
  const next = new Date(d);
  next.setDate(d.getDate() + 7);
  return next.getMonth() !== d.getMonth();
}

function computeAllComponents(strike: StrikeRowOut, side: "call" | "put", fromTime?: string, toTime?: string): AllComponents {
  const slabs = side === "call" ? strike.call.slabs : strike.put.slabs;
  let lb = 0, lu = 0, sb = 0, sc = 0;
  for (const slab of slabs) {
    if (slab.snapshot_ts) {
      const t = slabTimeIST(slab.snapshot_ts);
      if (fromTime && t < fromTime) continue;
      if (toTime && t > toTime) continue;
    }
    const label = buildupLabelOf(slab.label);
    if (label == null || slab.oi_diff == null) continue;
    if (label === "LB") lb += slab.oi_diff;
    if (label === "LU") lu += slab.oi_diff;
    if (label === "SB") sb += slab.oi_diff;
    if (label === "SC") sc += slab.oi_diff;
  }
  return { lb, lu, buyerDiff: Math.abs(lb) - Math.abs(lu), sb, sc, sellerDiff: Math.abs(sb) - Math.abs(sc) };
}

export function BuildupOiWindow({ params, popoutRegistrationId }: { params: URLSearchParams; popoutRegistrationId?: string }) {
  const initSymbol = params.get("symbol") || "";

  const [symbol, setSymbol] = useState(initSymbol);
  const [allSymbols, setAllSymbols] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>("live");
  const [date, setDate] = useState(() => todayIST());
  const [strikeWindow, setStrikeWindow] = useState(10);
  const [strikeWindowInput, setStrikeWindowInput] = useState("10");
  const [chain, setChain] = useState<OptionChainOut | null>(null);
  const [offlineNote, setOfflineNote] = useState<string | null>(null);
  const [notifs, setNotifs] = useState<NotificationEntry[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selectedStrike, setSelectedStrike] = useState<number | null>(null);
  const [fontSize, setFontSize] = useState(() => {
    try { return parseFloat(localStorage.getItem("boi_win_font_scale") || "1") || 1; } catch { return 1; }
  });
  const [fromTime, setFromTime] = useState(() => {
    const p = params.get("fromTime");
    if (p != null && p !== "") return p;
    try { return localStorage.getItem("boi_win_from_time") || "09:15"; } catch { return "09:15"; }
  });
  const [toTime, setToTime] = useState(() => {
    const p = params.get("toTime");
    if (p != null && p !== "") return p;
    try { return localStorage.getItem("boi_win_to_time_v2") || "15:30"; } catch { return "15:30"; }
  });
  const [viewMode, setViewMode] = useState<"both" | "buyer" | "seller">(() => {
    try { return (localStorage.getItem("boi_win_view_mode") as "both" | "buyer" | "seller") || "both"; } catch { return "both"; }
  });

  const prevHighestRef = useRef<{ call: number | null; put: number | null; initialized: boolean }>({
    call: null, put: null, initialized: false,
  });

  useEffect(() => { void listUnderlyings().then(setAllSymbols); }, []);

  const loadChain = useCallback(async () => {
    if (!symbol) return;
    const day = mode === "back" ? date : todayIST();
    try {
      const [optExpiries, futExpiries] = await Promise.all([
        getOptionExpiries(symbol, mode === "back" ? day : undefined),
        mode === "live" ? getFutureExpiries(symbol) : Promise.resolve([] as string[]),
      ]);
      const resolvedExpiry = optExpiries[0] ?? null;
      const resolvedFutExpiry = mode === "live"
        ? (futExpiries[0] ?? null)
        : (optExpiries.find(isLastThursdayOfMonth) ?? optExpiries[optExpiries.length - 1] ?? null);
      if (!resolvedExpiry) return;
      const data = await getOptionChain(symbol, resolvedExpiry, day, 5, resolvedFutExpiry ?? undefined, strikeWindow);
      setChain(data);
      setOfflineNote(null);
    } catch (err) {
      try {
        const driver = await getDb();
        const { optExpiry, futExpiry: offFutExpiry } = await resolveOfflineExpiries(driver, symbol);
        if (!optExpiry) throw err;
        const data = await buildOfflineOptionChain(driver, { symbol, optExpiry, futExpiry: offFutExpiry, day, interval: 5 });
        setChain(data);
        setOfflineNote(`Offline — cached data for ${day}.`);
      } catch (offErr) {
        setChain(null);
        setOfflineNote(null);
        if (!(offErr instanceof OfflineIntervalUnsupported)) {
          console.error("BuildupOiWindow load failed:", offErr);
        }
      }
    }
  }, [symbol, strikeWindow, mode, date]);

  useEffect(() => { void loadChain(); }, [loadChain]);
  useEffect(() => {
    if (mode === "back") return;
    const id = setInterval(() => void loadChain(), 20_000);
    return () => clearInterval(id);
  }, [loadChain, mode]);

  useEffect(() => {
    prevHighestRef.current = { call: null, put: null, initialized: false };
  }, [symbol]);

  useEffect(() => {
    try { localStorage.setItem("boi_win_font_scale", String(fontSize)); } catch {}
  }, [fontSize]);

  useEffect(() => {
    try { localStorage.setItem("boi_win_from_time", fromTime); } catch {}
  }, [fromTime]);
  useEffect(() => {
    try { localStorage.setItem("boi_win_to_time_v2", toTime); } catch {}
  }, [toTime]);
  useEffect(() => {
    try { localStorage.setItem("boi_win_view_mode", viewMode); } catch {}
  }, [viewMode]);

  // Register this window in the popout registry so workspace snapshots capture it.
  useEffect(() => {
    if (!popoutRegistrationId) return;
    registerPopout(popoutRegistrationId, {
      kind: "buildup-oi",
      symbol: symbol || null,
      mode,
      date,
      strikeWindow,
      ts: Date.now(),
      expiry: null, futExpiry: null, interval: 5,
      callBuildupFilter: [], putBuildupFilter: [],
      timeFrom: fromTime || "09:15",
      timeTo: toTime || "15:30",
    });
  }, [popoutRegistrationId, symbol, mode, date, strikeWindow, fromTime, toTime]);

  useEffect(() => {
    if (!popoutRegistrationId) return;
    return () => unregisterPopout(popoutRegistrationId);
  }, [popoutRegistrationId]);

  const { callComps, putComps, atmStrike } = useMemo(() => {
    if (!chain) return { callComps: new Map<number, AllComponents>(), putComps: new Map<number, AllComponents>(), atmStrike: null };
    const ft = fromTime || undefined;
    const tt = toTime || undefined;
    const cm = new Map<number, AllComponents>();
    const pm = new Map<number, AllComponents>();
    for (const s of chain.strikes) {
      cm.set(s.strike_price, computeAllComponents(s, "call", ft, tt));
      pm.set(s.strike_price, computeAllComponents(s, "put", ft, tt));
    }
    const atmRow = chain.strikes.find((r) => r.call.moneyness === "ATM" || r.put.moneyness === "ATM");
    return { callComps: cm, putComps: pm, atmStrike: atmRow?.strike_price ?? null };
  }, [chain, fromTime, toTime]);

  const rawHighlights = useMemo(() => {
    let cLBs: number | null = null, cLBv = 0;
    let cLUs: number | null = null, cLUv = 0;
    let cSBs: number | null = null, cSBv = 0;
    let cSCs: number | null = null, cSCv = 0;
    let pLBs: number | null = null, pLBv = 0;
    let pLUs: number | null = null, pLUv = 0;
    let pSBs: number | null = null, pSBv = 0;
    let pSCs: number | null = null, pSCv = 0;
    // LU/SC have negative oi_diff (positions closing), so use Math.abs for all columns
    for (const [sp, cc] of callComps) {
      if (Math.abs(cc.lb) > cLBv) { cLBv = Math.abs(cc.lb); cLBs = sp; }
      if (Math.abs(cc.lu) > cLUv) { cLUv = Math.abs(cc.lu); cLUs = sp; }
      if (Math.abs(cc.sb) > cSBv) { cSBv = Math.abs(cc.sb); cSBs = sp; }
      if (Math.abs(cc.sc) > cSCv) { cSCv = Math.abs(cc.sc); cSCs = sp; }
    }
    for (const [sp, pc] of putComps) {
      if (Math.abs(pc.lb) > pLBv) { pLBv = Math.abs(pc.lb); pLBs = sp; }
      if (Math.abs(pc.lu) > pLUv) { pLUv = Math.abs(pc.lu); pLUs = sp; }
      if (Math.abs(pc.sb) > pSBv) { pSBv = Math.abs(pc.sb); pSBs = sp; }
      if (Math.abs(pc.sc) > pSCv) { pSCv = Math.abs(pc.sc); pSCs = sp; }
    }
    return { cLB: cLBs, cLU: cLUs, cSB: cSBs, cSC: cSCs, pLB: pLBs, pLU: pLUs, pSB: pSBs, pSC: pSCs };
  }, [callComps, putComps]);

  const highlights = useMemo(() => {
    const sortBy = (entries: [number, AllComponents][], key: "buyerDiff" | "sellerDiff") =>
      entries.filter(([, c]) => c[key] > 0).sort((a, b) => b[1][key] - a[1][key]);
    const cb = sortBy([...callComps.entries()], "buyerDiff");
    const cs = sortBy([...callComps.entries()], "sellerDiff");
    const pb = sortBy([...putComps.entries()], "buyerDiff");
    const ps = sortBy([...putComps.entries()], "sellerDiff");
    return {
      callBuyerHigh: cb[0]?.[0] ?? null, callBuyerSec: cb[1]?.[0] ?? null,
      callSellerHigh: cs[0]?.[0] ?? null, callSellerSec: cs[1]?.[0] ?? null,
      putBuyerHigh: pb[0]?.[0] ?? null, putBuyerSec: pb[1]?.[0] ?? null,
      putSellerHigh: ps[0]?.[0] ?? null, putSellerSec: ps[1]?.[0] ?? null,
    };
  }, [callComps, putComps]);

  useEffect(() => {
    const prev = prevHighestRef.current;
    const ch = highlights.callBuyerHigh;
    const ph = highlights.putBuyerHigh;
    if (!prev.initialized) {
      if (ch != null || ph != null) prevHighestRef.current = { call: ch, put: ph, initialized: true };
      return;
    }
    if (prev.call !== ch || prev.put !== ph) {
      setNotifs((p) => [{
        time: new Date(),
        prevBuyerCallStrike: prev.call,
        buyerCallStrike: ch,
        buyerCallValue: ch != null ? (callComps.get(ch)?.buyerDiff ?? null) : null,
        prevBuyerPutStrike: prev.put,
        buyerPutStrike: ph,
        buyerPutValue: ph != null ? (putComps.get(ph)?.buyerDiff ?? null) : null,
      }, ...p].slice(0, 100));
      setUnreadCount((n) => n + 1);
      prevHighestRef.current = { call: ch, put: ph, initialized: true };
    }
  }, [highlights, callComps, putComps]);

  const cycleSymbol = useCallback((dir: 1 | -1) => {
    if (allSymbols.length === 0) return;
    const idx = allSymbols.indexOf(symbol);
    const next = idx < 0 ? allSymbols[0] : allSymbols[(idx + dir + allSymbols.length) % allSymbols.length];
    setSymbol(next);
  }, [allSymbols, symbol]);

  const ZERO: AllComponents = { lb: 0, lu: 0, buyerDiff: 0, sb: 0, sc: 0, sellerDiff: 0 };

  function DiffCell({ val, isHigh, isSec }: { val: number; isHigh: boolean; isSec: boolean }) {
    if (val === 0) return <td className="boi-win-metric-cell" />;
    const text = fmt(val);
    if (isHigh) return <td className="boi-win-metric-cell"><span className="boi-win-val-high">({text})</span></td>;
    if (isSec) return <td className="boi-win-metric-cell"><span className="boi-win-val-sec">({text})</span></td>;
    return <td className="boi-win-metric-cell">{text}</td>;
  }

  const strikes = chain?.strikes ?? [];
  const [fH, fM, fPeriod] = split12(fromTime, "09:15");
  const [tH, tM, tPeriod] = split12(toTime || "15:30", "15:30");
  const showBuyer = viewMode !== "seller";
  const showSeller = viewMode !== "buyer";
  const isBoth = viewMode === "both";

  return (
    <div className="boi-win" style={{ "--boi-fs": fontSize } as React.CSSProperties}>
      <div className="boi-win-toolbar">
        <div className="boi-win-sym-nav">
          <button className="boi-win-btn" onClick={() => cycleSymbol(-1)} disabled={allSymbols.length === 0}>‹</button>
          <SymbolCombo value={symbol} onSelect={setSymbol} />
          <button className="boi-win-btn" onClick={() => cycleSymbol(1)} disabled={allSymbols.length === 0}>›</button>
        </div>

        <span className="boi-win-strike-ctrl">
          <span className="boi-win-strike-label">ATM ±</span>
          <button className="boi-win-btn" onClick={() => { const v = Math.max(1, strikeWindow - 1); setStrikeWindow(v); setStrikeWindowInput(String(v)); }}>−</button>
          <input
            type="number" min={1} max={50}
            className="boi-win-strike-input"
            value={strikeWindowInput}
            onChange={(e) => setStrikeWindowInput(e.target.value)}
            onBlur={() => {
              const v = parseInt(strikeWindowInput, 10);
              const clamped = isNaN(v) ? strikeWindow : Math.min(50, Math.max(1, v));
              setStrikeWindow(clamped);
              setStrikeWindowInput(String(clamped));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
          />
          <button className="boi-win-btn" onClick={() => { const v = Math.min(50, strikeWindow + 1); setStrikeWindow(v); setStrikeWindowInput(String(v)); }}>+</button>
        </span>

        <span className="boi-win-font-ctrl">
          <button className="boi-win-btn" title="Decrease font" onClick={() => setFontSize((f) => Math.max(0.6, Math.round((f - 0.1) * 10) / 10))}>A−</button>
          <button className="boi-win-btn" title="Increase font" onClick={() => setFontSize((f) => Math.min(2.0, Math.round((f + 0.1) * 10) / 10))}>A+</button>
        </span>

        <div className="boi-win-notif-wrap">
          <button
            className={`boi-win-btn boi-win-notif-btn${notifOpen ? " active" : ""}`}
            onClick={() => { setNotifOpen((v) => !v); setUnreadCount(0); }}
          >
            🔔{unreadCount > 0 && <span className="boi-win-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>}
          </button>
          {notifOpen && (
            <div className="boi-win-notif-panel">
              <div className="boi-win-notif-hdr">
                <span>Buyer-diff Highest Strike Changes</span>
                <button className="boi-win-btn" onClick={() => setNotifOpen(false)}>✕</button>
              </div>
              {notifs.length === 0 ? (
                <div className="boi-win-notif-empty">No changes recorded yet</div>
              ) : (
                <div className="boi-win-notif-list">
                  {notifs.map((n, i) => (
                    <div key={i} className="boi-win-notif-item">
                      <span className="boi-win-notif-time">{fmtTime(n.time)}</span>
                      <span className="boi-win-notif-body">
                        Call: {n.prevBuyerCallStrike != null ? n.prevBuyerCallStrike.toLocaleString("en-IN") : "—"}{" "}
                        → <b>{n.buyerCallStrike != null ? n.buyerCallStrike.toLocaleString("en-IN") : "—"}</b>
                        {n.buyerCallValue != null ? ` (OI diff: ${fmt(n.buyerCallValue)})` : ""}
                      </span>
                      <span className="boi-win-notif-body">
                        Put: {n.prevBuyerPutStrike != null ? n.prevBuyerPutStrike.toLocaleString("en-IN") : "—"}{" "}
                        → <b>{n.buyerPutStrike != null ? n.buyerPutStrike.toLocaleString("en-IN") : "—"}</b>
                        {n.buyerPutValue != null ? ` (OI diff: ${fmt(n.buyerPutValue)})` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <span className="boi-win-toggle-group">
          <button className={`boi-win-toggle-btn${mode === "live" ? " active" : ""}`} onClick={() => setMode("live")}>Live</button>
          <button className={`boi-win-toggle-btn${mode === "back" ? " active" : ""}`} onClick={() => setMode("back")}>Back</button>
        </span>

        <select
          className="boi-win-view-sel"
          value={viewMode}
          onChange={(e) => setViewMode(e.target.value as "both" | "buyer" | "seller")}
          title="Show buyer / seller columns"
        >
          <option value="both">Both</option>
          <option value="buyer">Buyers</option>
          <option value="seller">Sellers</option>
        </select>

        {mode === "back" && (
          <>
            <input type="date" className="boi-win-date-input" value={date} onChange={(e) => setDate(e.target.value)} />
            <button className="boi-win-btn" onClick={() => void loadChain()}>Load</button>
          </>
        )}

        <span className="boi-win-range-ctrl" title="Show only data from this time range">
          <span className="boi-win-strike-label">From</span>
          <select className="boi-win-time-sel" value={fH} onChange={e => setFromTime(combine12(e.target.value, fM, fPeriod))}>
            {TIME_HOURS.map(h => <option key={h} value={h}>{h}</option>)}
          </select>
          <select className="boi-win-time-sel" value={fM} onChange={e => setFromTime(combine12(fH, e.target.value, fPeriod))}>
            {TIME_MINS.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <select className="boi-win-time-sel" value={fPeriod} onChange={e => setFromTime(combine12(fH, fM, e.target.value as "AM" | "PM"))}>
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>
          <span className="boi-win-strike-label">To</span>
          <select className="boi-win-time-sel" value={tH} onChange={e => setToTime(combine12(e.target.value, tM, tPeriod))}>
            {TIME_HOURS.map(h => <option key={h} value={h}>{h}</option>)}
          </select>
          <select className="boi-win-time-sel" value={tM} onChange={e => setToTime(combine12(tH, e.target.value, tPeriod))}>
            {TIME_MINS.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <select className="boi-win-time-sel" value={tPeriod} onChange={e => setToTime(combine12(tH, tM, e.target.value as "AM" | "PM"))}>
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>
          <button
            className={`boi-win-toggle-btn${mode === "live" && !toTime ? " active" : ""}`}
            onClick={() => { setMode("live"); setToTime(""); }}
            title="Switch to live data"
          >Live</button>
          {fromTime && (
            <button className="boi-win-btn" onClick={() => { setFromTime(""); setToTime(""); }} title="Clear time range">×</button>
          )}
        </span>

        <button className="boi-win-btn" title="Open another window" onClick={() => void popOutWindow("buildup-oi", { symbol, width: "1000", height: "580" })}>⧉</button>
      </div>

      {offlineNote && <div className="boi-win-offline-note">{offlineNote}</div>}

      <div className="boi-win-table-wrap">
        {!chain ? (
          <div className="boi-win-empty">Loading {symbol || "..."} Buildup OI…</div>
        ) : strikes.length === 0 ? (
          <div className="boi-win-empty">No data</div>
        ) : (
          <table className="boi-win-table">
            <thead>
              <tr>
                {showBuyer && <th colSpan={3} className="boi-win-th-sub boi-win-th-buyer">Buyer Calls</th>}
                {showSeller && <th colSpan={3} className="boi-win-th-sub boi-win-th-seller">Seller Calls</th>}
                <th className="boi-win-th-strike">Strike</th>
                {showSeller && <th colSpan={3} className="boi-win-th-sub boi-win-th-seller">Seller Puts</th>}
                {showBuyer && <th colSpan={3} className="boi-win-th-sub boi-win-th-buyer">Buyer Puts</th>}
              </tr>
              <tr>
                {showBuyer && <><th className="boi-win-th-comp">LB</th><th className="boi-win-th-comp">LU</th><th className="boi-win-th-formula">|LB|−|LU|</th></>}
                {showSeller && <><th className={`boi-win-th-comp${isBoth ? " boi-win-th-sep" : ""}`}>SB</th><th className="boi-win-th-comp">SC</th><th className="boi-win-th-formula">|SB|−|SC|</th></>}
                <th></th>
                {showSeller && <><th className="boi-win-th-comp boi-win-th-sep">SB</th><th className="boi-win-th-comp">SC</th><th className="boi-win-th-formula">|SB|−|SC|</th></>}
                {showBuyer && <><th className="boi-win-th-comp boi-win-th-sep">LB</th><th className="boi-win-th-comp">LU</th><th className="boi-win-th-formula">|LB|−|LU|</th></>}
              </tr>
            </thead>
            <tbody>
              {strikes.map((row) => {
                const isAtm = row.strike_price === atmStrike;
                const cc = callComps.get(row.strike_price) ?? ZERO;
                const pc = putComps.get(row.strike_price) ?? ZERO;
                const sp = row.strike_price;
                const isSelected = sp === selectedStrike;
                return (
                  <tr
                    key={sp}
                    className={`${isAtm ? "boi-win-row-atm" : ""} ${isSelected ? "boi-win-row-selected" : ""}`}
                    onClick={() => setSelectedStrike(isSelected ? null : sp)}
                    style={{ cursor: "pointer" }}
                  >
                    {showBuyer && <td className="boi-win-comp-cell">{cc.lb !== 0 ? (sp === rawHighlights.cLB ? <span className="boi-win-raw-top">{fmt(cc.lb)}</span> : fmt(cc.lb)) : ""}</td>}
                    {showBuyer && <td className="boi-win-comp-cell">{cc.lu !== 0 ? (sp === rawHighlights.cLU ? <span className="boi-win-raw-top">{fmt(cc.lu)}</span> : fmt(cc.lu)) : ""}</td>}
                    {showBuyer && <DiffCell val={cc.buyerDiff} isHigh={sp === highlights.callBuyerHigh} isSec={sp === highlights.callBuyerSec} />}
                    {showSeller && <td className={`boi-win-comp-cell${isBoth ? " boi-win-cell-sep" : ""}`}>{cc.sb !== 0 ? (sp === rawHighlights.cSB ? <span className="boi-win-raw-top">{fmt(cc.sb)}</span> : fmt(cc.sb)) : ""}</td>}
                    {showSeller && <td className="boi-win-comp-cell">{cc.sc !== 0 ? (sp === rawHighlights.cSC ? <span className="boi-win-raw-top">{fmt(cc.sc)}</span> : fmt(cc.sc)) : ""}</td>}
                    {showSeller && <DiffCell val={cc.sellerDiff} isHigh={sp === highlights.callSellerHigh} isSec={sp === highlights.callSellerSec} />}
                    <td className={`boi-win-strike-cell${isAtm ? " boi-win-strike-atm" : ""}`}>
                      {sp.toLocaleString("en-IN")}
                    </td>
                    {showSeller && <td className="boi-win-comp-cell boi-win-cell-sep">{pc.sb !== 0 ? (sp === rawHighlights.pSB ? <span className="boi-win-raw-top">{fmt(pc.sb)}</span> : fmt(pc.sb)) : ""}</td>}
                    {showSeller && <td className="boi-win-comp-cell">{pc.sc !== 0 ? (sp === rawHighlights.pSC ? <span className="boi-win-raw-top">{fmt(pc.sc)}</span> : fmt(pc.sc)) : ""}</td>}
                    {showSeller && <DiffCell val={pc.sellerDiff} isHigh={sp === highlights.putSellerHigh} isSec={sp === highlights.putSellerSec} />}
                    {showBuyer && <td className="boi-win-comp-cell boi-win-cell-sep">{pc.lb !== 0 ? (sp === rawHighlights.pLB ? <span className="boi-win-raw-top">{fmt(pc.lb)}</span> : fmt(pc.lb)) : ""}</td>}
                    {showBuyer && <td className="boi-win-comp-cell">{pc.lu !== 0 ? (sp === rawHighlights.pLU ? <span className="boi-win-raw-top">{fmt(pc.lu)}</span> : fmt(pc.lu)) : ""}</td>}
                    {showBuyer && <DiffCell val={pc.buyerDiff} isHigh={sp === highlights.putBuyerHigh} isSec={sp === highlights.putBuyerSec} />}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {chain && (
        <div className="boi-win-fut-slab">
          <div className="boi-win-fut-head">
            <span className="boi-win-fut-title">
              Futures{chain.futures.trading_symbol ? `: ${chain.futures.trading_symbol}` : ""}
            </span>
            <span className="boi-win-fut-stats">
              LTP: <b>{chain.futures.live?.ltp != null ? fmt(chain.futures.live.ltp) : "—"}</b>
              {" · "}OI: <b>{chain.futures.live?.oi != null ? fmt(chain.futures.live.oi) : "—"}</b>
              {chain.futures.day_oi_change != null && (
                <>{" · "}Day OI Δ: <b>{chain.futures.day_oi_change >= 0 ? "+" : ""}{fmt(chain.futures.day_oi_change)}</b></>
              )}
              {chain.futures.day_buildup && (
                <>{" · "}<span className={`boi-win-fut-badge boi-win-fut-badge-${chain.futures.day_buildup.toLowerCase()}`}>{chain.futures.day_buildup}</span></>
              )}
            </span>
          </div>
          {chain.futures.instrument_id != null && chain.futures.slabs.length > 0 && (
            <div className="boi-win-fut-scroll-wrap">
              <table className="boi-win-fut-table">
                <thead>
                  <tr>
                    <th className="boi-win-fut-metric-label"></th>
                    {chain.futures.slabs.map((s) => (
                      <th key={s.snapshot_ts} className="boi-win-fut-th">{slabTimeIST(s.snapshot_ts)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="boi-win-fut-metric-label">LTP</td>
                    {chain.futures.slabs.map((s) => (
                      <td key={s.snapshot_ts} className="boi-win-fut-cell">{s.ltp != null ? fmt(s.ltp) : ""}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="boi-win-fut-metric-label">OI</td>
                    {chain.futures.slabs.map((s) => (
                      <td key={s.snapshot_ts} className="boi-win-fut-cell">{s.oi != null ? fmt(s.oi) : ""}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="boi-win-fut-metric-label">OI Δ</td>
                    {chain.futures.slabs.map((s) => (
                      <td key={s.snapshot_ts} className="boi-win-fut-cell">{s.oi_diff != null ? (s.oi_diff >= 0 ? "+" : "") + fmt(s.oi_diff) : ""}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="boi-win-fut-metric-label">Label</td>
                    {chain.futures.slabs.map((s) => (
                      <td key={s.snapshot_ts} className={`boi-win-fut-cell boi-win-fut-lbl${s.label ? ` boi-win-fut-lbl-${s.label.toLowerCase()}` : ""}`}>{s.label ?? ""}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
