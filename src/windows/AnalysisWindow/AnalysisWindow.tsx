import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getFutureExpiries, getOptionChain, getOptionExpiries, listUnderlyings } from "../../lib/api/endpoints";
import { classifyBuildup } from "../../lib/buildup/classify";
import { useBuildupColors } from "../../lib/settings/useBuildupColors";
import { resolveBuildupColor, BUILDUP_COLOR_LABELS, buildupColorStore, type BuildupColorSide, type BuildupColorLabel } from "../../lib/settings/buildupColors";
import { useMoneynessColors } from "../../lib/settings/useMoneynessColors";
import { moneynessBandColor, moneynessColorStore, type MoneynessBand } from "../../lib/settings/moneynessColors";
import type { BuildupCode, OptionChainOut } from "../../lib/api/types";

const BUILDUP_FILTER_CODES: BuildupCode[] = ["LB", "SB", "LU", "SC", "NB"];
const COLOR_SIDES: { key: BuildupColorSide; label: string }[] = [
  { key: "call", label: "Call" },
  { key: "put", label: "Put" },
  { key: "fut", label: "Fut" },
];
import { PRIORITY_FUTURES, PRIORITY_OPTION_CHAIN } from "../../lib/live/priorities";
import type { LiveTick } from "../../lib/live/types";
import { useLiveSubscription } from "../../hooks/useLiveSubscription";
import type { WindowRecord } from "../../lib/windowManager/WindowManager";
import { BuildupBadge } from "../../components/shared/BuildupBadge";
import { CapitalPanel, fmtCr, makeCapitalFilter } from "../../components/CapitalPanel/CapitalPanel";
import type { CapitalFilterRow } from "../../components/CapitalPanel/CapitalPanel";
import type { FilteredCapitalOut } from "../../lib/api/endpoints";
import { SymbolCombo } from "./SymbolCombo";
import { buildCenterRows } from "./centerRow";
import { filterTimestampsByRange, SLAB_COLUMNS, slabGroupClass, slabRangeLabel, todayIST, type SlabLike } from "./slabs";
import { useOiThreshold } from "../../lib/settings/useOiThreshold";
import { layoutPresetStore } from "../../lib/settings/layoutPresets";
import { useLayoutPresets } from "../../lib/settings/useLayoutPresets";
import { workspaceSnapshotStore } from "../../lib/settings/workspaceSnapshots";
import { useWorkspaceSnapshots } from "../../lib/settings/useWorkspaceSnapshots";
import { registerPopout, unregisterPopout, getAllPopouts } from "../../lib/settings/popoutRegistry";
import { getDb, liveConnection } from "../../state/appSingletons";
import { popOutWindow } from "../../state/popout";
import { buildOfflineOptionChain, resolveOfflineExpiries, OfflineIntervalUnsupported, OFFLINE_SUPPORTED_INTERVALS } from "../../lib/offline/offlineOptionChain";
import "./AnalysisWindow.css";

function fmt(v: number | string | null | undefined, decimals?: number): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "number" && decimals !== undefined) return v.toFixed(decimals);
  return String(v);
}

function isLastThursdayOfMonth(dateStr: string): boolean {
  const d = new Date(dateStr + "T00:00:00");
  if (d.getDay() !== 4) return false;
  const next = new Date(d);
  next.setDate(d.getDate() + 7);
  return next.getMonth() !== d.getMonth();
}


function moneynessClass(m: string | null): string {
  return m ? `oc-moneyness-badge oc-moneyness-${m}` : "";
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

// Stable empty id list so passing "no subscriptions" (Back Result mode) doesn't create a new array
// each render and churn useLiveSubscription.
const EMPTY_IDS: number[] = [];

interface LiveFuturesPatch {
  ltp: number | null;
  oi: number | null;
}

export interface AnalysisWindowProps {
  windowId: string;
  record: WindowRecord;
  onTitleChange: (symbol: string) => void;
  minimized: boolean;
  /** Stable ID for this pop-out session, used to register its state for workspace snapshots. */
  popoutRegistrationId?: string;
  /** Initial UI state to restore from a workspace snapshot. */
  initialStrikeWindow?: number | null;
  initialCallFilter?: string[];
  initialPutFilter?: string[];
  initialTimeFrom?: string;
  initialTimeTo?: string;
}

// Continuous toolbar/table scale (--oc-scale in AnalysisWindow.css) - REFERENCE_WIDTH/HEIGHT are
// the window's own default open size (WindowManager's DEFAULT_WIDTH/DEFAULT_HEIGHT), so a
// freshly-opened window renders at scale 1 and scales proportionally from there in EITHER
// direction as it's resized - smaller down to MIN_SCALE (a legibility floor), larger up to
// MAX_SCALE (so a hugely stretched window doesn't render absurdly large text). Ported directly
// from Buildup_v1's optionChainContent.js - same constants, same clamped-ratio formula.
const REFERENCE_WIDTH = 920;
const REFERENCE_HEIGHT = 560;
const MIN_SCALE = 0.55;
const MAX_SCALE = 1.8;
// Natural (unforced) per-column width at scale 1 - comfortably fits this pane's widest content
// (a 6-digit OI figure, "-2.87%", a 2-letter Buildup badge) without ellipsis-clipping. Slab
// columns scale with --oc-scale from this baseline instead of being squeezed to an arbitrary
// forced width - see the sizing effect below.
const BASE_COL_W = 58;

/**
 * The single unified per-symbol analysis window, ported from Buildup_v1's
 * desktop/ui/js/optionChainContent.js: Futures day-summary + 5-minute Buildup slab history,
 * plus a three-pane Option Chain (Calls history | live center mirrored row | Puts history).
 *
 * Scroll-position anchor preservation across a background refresh (see scrollAnchorRef/
 * captureScrollAnchor below) restores exactly where the user had scrolled to, only re-snapping to
 * ATM/latest if they were already there - this was a disclosed gap in the initial build,
 * confirmed as a real user-facing bug and fixed to match v1's own hard-won fix for the same
 * issue. Continuous ResizeObserver-driven font/table scaling (the --oc-scale mechanism) IS
 * implemented, matching v1 exactly - see the sizeObserver effect below.
 */
export function AnalysisWindow({ windowId, record, onTitleChange, minimized, popoutRegistrationId, initialStrikeWindow, initialCallFilter, initialPutFilter, initialTimeFrom, initialTimeTo }: AnalysisWindowProps) {
  const [symbol, setSymbol] = useState(record.selection.symbol ?? "");
  const [expiry, setExpiry] = useState<string | null>(record.selection.expiry);
  const [futExpiry, setFutExpiry] = useState<string | null>(record.selection.futExpiry);
  const [interval, setIntervalMinutes] = useState(record.selection.interval || 5);
  // ATM ± N strikes to show/subscribe (null = all strikes). Narrowing this cuts the number of live
  // subscriptions and rendered rows, which is the lever for reducing per-window load/latency.
  // Default to ATM ± 10 so every window opens light out of the box (the backend only builds those).
  const [strikeWindow, setStrikeWindow] = useState<number | null>(initialStrikeWindow !== undefined ? initialStrikeWindow : 10);
  const [timeFrom, setTimeFrom] = useState(initialTimeFrom ?? "00:00");
  const [timeTo, setTimeTo] = useState(initialTimeTo ?? "23:59");
  const [mode, setMode] = useState<"live" | "back">(record.selection.mode || "live");
  const [date, setDate] = useState(record.selection.date || todayIST());
  // Single shared source of truth (thresholdStore) - never a locally-hardcoded value, so this
  // window's own live buildup classification can never silently diverge from the backend's or
  // from any other open window's. See lib/settings/thresholdStore.ts's own comment for why this
  // matters (a real, confusing Buildup mismatch class of bug in Buildup_v1).
  const oiThresholdPct = useOiThreshold();
  const buildupColors = useBuildupColors(symbol || undefined);
  const mncColors = useMoneynessColors();
  const [callBuildupFilter, setCallBuildupFilter] = useState<Set<BuildupCode>>(() => new Set((initialCallFilter ?? []) as BuildupCode[]));
  const [putBuildupFilter, setPutBuildupFilter] = useState<Set<BuildupCode>>(() => new Set((initialPutFilter ?? []) as BuildupCode[]));
  const [colorsOpen, setColorsOpen] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");
  const presetsData = useLayoutPresets();
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const workspaceData = useWorkspaceSnapshots();
  const [mncEdit, setMncEdit] = useState<{ side: BuildupColorSide; label: BuildupColorLabel } | null>(null);
  const mncCell = mncEdit ? mncColors.cells[mncEdit.side]?.[mncEdit.label] : null;
  const setMncBands = (bands: MoneynessBand[]) => mncEdit && void moneynessColorStore.setCell(mncEdit.side, mncEdit.label, { bands });
  const updateMncBand = (i: number, patch: Partial<MoneynessBand>) =>
    mncCell && setMncBands(mncCell.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  // Slab colors are frozen at load time, but we keep them in sync when the user explicitly edits
  // colors so changes take effect immediately in both live and back-results modes.
  const frozenSlabColorsRef = useRef<typeof buildupColors>(buildupColors);

  const [chain, setChain] = useState<OptionChainOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offlineNote, setOfflineNote] = useState<string | null>(null);
  const [selectedStrike, setSelectedStrike] = useState<string | null>(null);

  const [userScaleMult, setUserScaleMult] = useState(() => {
    try { return parseFloat(localStorage.getItem("buildup_oc_font_scale") || "1.1") || 1.1; } catch { return 1.1; }
  });
  const userScaleMultRef = useRef(userScaleMult);
  const applyScaleRef = useRef<() => void>(() => {});
  // Sync ref and re-apply scale whenever user changes the font size multiplier
  useEffect(() => {
    userScaleMultRef.current = userScaleMult;
    try { localStorage.setItem("buildup_oc_font_scale", String(userScaleMult)); } catch {}
    applyScaleRef.current();
  }, [userScaleMult]);

  const [capitalOpen, setCapitalOpen] = useState(false);
  const [capitalResult, setCapitalResult] = useState<FilteredCapitalOut | null>(null);
  const [capitalFilters, setCapitalFilters] = useState<CapitalFilterRow[]>([makeCapitalFilter()]);
  // Keep frozen slab colors in sync so color edits apply immediately without a chain reload.
  useEffect(() => {
    frozenSlabColorsRef.current = buildupColors;
  }, [buildupColors]);

  // Skip the first mount so initial filters from workspace snapshot props are not wiped.
  const isInitialSymbolMount = useRef(true);
  // Clear any tagged strikes and buildup filter when the symbol changes.
  useEffect(() => {
    if (isInitialSymbolMount.current) { isInitialSymbolMount.current = false; return; }
    setCallBuildupFilter(new Set());
    setPutBuildupFilter(new Set());
    setColorsOpen(false);
    setMncEdit(null);
  }, [symbol]);

  // Live-patched overlays, keyed by instrument_id - kept SEPARATE from `chain` (rather than
  // mutating chain.strikes in place) so a tick never has to rebuild the whole chain object.
  const [liveOverlay, setLiveOverlay] = useState<Map<number, LiveFuturesPatch>>(new Map());

  const columns = SLAB_COLUMNS;

  // Persist selection onto the window-manager record (matches v1: `record.selection.x = value`)
  // so WindowManager.serialize()'s layout snapshot reflects the current selection.
  useEffect(() => {
    record.selection.symbol = symbol || null;
    record.selection.expiry = expiry;
    record.selection.futExpiry = futExpiry;
    record.selection.interval = interval;
    record.selection.mode = mode;
    record.selection.date = date;
    // If this is a pop-out, keep the registry entry current so workspace snapshots see live state.
    if (popoutRegistrationId) {
      registerPopout(popoutRegistrationId, {
        kind: "chain",
        symbol: symbol || null,
        expiry,
        futExpiry,
        date,
        interval,
        mode,
        strikeWindow,
        callBuildupFilter: [...callBuildupFilter],
        putBuildupFilter: [...putBuildupFilter],
        timeFrom,
        timeTo,
        ts: Date.now(),
      });
    }
  }, [record, symbol, expiry, futExpiry, interval, mode, date, popoutRegistrationId, strikeWindow, callBuildupFilter, putBuildupFilter, timeFrom, timeTo]);

  // Unregister from the popout registry when this window unmounts.
  useEffect(() => {
    if (!popoutRegistrationId) return;
    return () => unregisterPopout(popoutRegistrationId);
  }, [popoutRegistrationId]);

  const loadChain = useCallback(async () => {
    if (!symbol) return;
    const day = mode === "back" ? date : todayIST();
    try {
      // In back mode, derive futures expiry from option expiries — the monthly option expiry
      // (last Thursday of its month) is always the futures expiry in Indian markets.
      const [optExpiries, futExpiries] = await Promise.all([
        getOptionExpiries(symbol, mode === "back" ? day : undefined),
        mode === "live" ? getFutureExpiries(symbol) : Promise.resolve([] as string[]),
      ]);
      const resolvedExpiry = optExpiries[0] ?? null;
      const resolvedFutExpiry = mode === "live"
        ? (futExpiries[0] ?? null)
        : (optExpiries.find(isLastThursdayOfMonth) ?? optExpiries[optExpiries.length - 1] ?? null);
      setExpiry(resolvedExpiry);
      setFutExpiry(resolvedFutExpiry);
      if (!resolvedExpiry) {
        setChain(null);
        setError(`No option-chain instruments configured for ${symbol}.`);
        return;
      }
      const data = await getOptionChain(symbol, resolvedExpiry, day, interval, resolvedFutExpiry ?? undefined, strikeWindow);
      captureScrollAnchor();
      frozenSlabColorsRef.current = buildupColors;
      setChain(data);
      setLiveOverlay(new Map());
      setError(null);
      setOfflineNote(null);
      // NOTE: background history sync is intentionally DISABLED. In the always-on + live-from-VPS
      // model the desktop reads live and Back Result data straight from the server, so caching
      // every chain's 15-day history locally is unnecessary - and doing it on every load flooded
      // the backend with thousands of /api/sync requests/min, starving the live data path. Re-enable
      // only if a true offline mode is reintroduced.
    } catch (err) {
      // Server unreachable (off/network down) - fall back to the already-synced local SQLite
      // cache. Scoped to the base intervals (3m/5m); 15m/30m aggregation isn't reconstructed
      // offline yet, so those surface a clear notice instead of a silent blank.
      try {
        const driver = await getDb();
        const { optExpiry, futExpiry: offFutExpiry } = await resolveOfflineExpiries(driver, symbol);
        if (!optExpiry) throw err; // nothing cached for this symbol - report the original failure
        setExpiry(optExpiry);
        setFutExpiry(offFutExpiry);
        const data = await buildOfflineOptionChain(driver, { symbol, optExpiry, futExpiry: offFutExpiry, day, interval });
        captureScrollAnchor();
        frozenSlabColorsRef.current = buildupColors;
        setChain(data);
        setLiveOverlay(new Map());
        setError(null);
        setOfflineNote(`Offline — showing last-synced cached data for ${day}.`);
      } catch (offErr) {
        setChain(null);
        setOfflineNote(null);
        if (offErr instanceof OfflineIntervalUnsupported) {
          setError(`Server unreachable. Offline view supports only ${OFFLINE_SUPPORTED_INTERVALS.join("/")}m intervals — switch to 3m or 5m to view cached data.`);
        } else {
          setError(`Failed to load option chain: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }, [symbol, interval, mode, date, strikeWindow]);

  useEffect(() => {
    void loadChain();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, interval, mode, date, strikeWindow]);

  // Live/back-result auto-refresh - live mode only, paused while minimized (a minimized window
  // costs nothing, matching windowManager.js's own "minimized windows cost nothing" principle).
  useEffect(() => {
    if (mode !== "live" || minimized) return;
    // 20s so a just-completed slab (and the auto-shift to latest) shows within ~20s instead of a
    // minute. Cheap now that the chain is ATM-windowed server-side.
    const id = setInterval(() => void loadChain(), 20_000);
    return () => clearInterval(id);
  }, [mode, minimized, loadChain]);

  useEffect(() => {
    onTitleChange(symbol || "New Window");
  }, [symbol, onTitleChange]);

  const atmStrike = useMemo(() => {
    const row = chain?.strikes.find((r) => r.call.moneyness === "ATM" || r.put.moneyness === "ATM");
    return row?.strike_price ?? null;
  }, [chain]);

  // The strikes actually shown and subscribed: all of them, or ATM ± strikeWindow when narrowed.
  // chain.strikes is sorted ascending by the backend, so a slice around the ATM index is the window.
  const visibleStrikes = useMemo(() => {
    const all = chain?.strikes ?? [];
    if (strikeWindow == null || atmStrike == null) return all;
    const idx = all.findIndex((r) => r.strike_price === atmStrike);
    if (idx < 0) return all;
    return all.slice(Math.max(0, idx - strikeWindow), idx + strikeWindow + 1);
  }, [chain, strikeWindow, atmStrike]);

  const instrumentIds = useMemo(() => {
    if (!chain || minimized) return [];
    const ids = new Set<number>();
    if (chain.futures.instrument_id != null) ids.add(chain.futures.instrument_id);
    if (chain.spot_instrument_id != null) ids.add(chain.spot_instrument_id);
    for (const row of visibleStrikes) {
      if (row.call.instrument_id != null) ids.add(row.call.instrument_id);
      if (row.put.instrument_id != null) ids.add(row.put.instrument_id);
    }
    return [...ids];
  }, [chain, minimized, visibleStrikes]);

  const futuresPriority = chain?.futures.instrument_id != null || chain?.spot_instrument_id != null;
  const handleTick = useCallback((tick: LiveTick) => {
    setLiveOverlay((prev) => {
      const next = new Map(prev);
      next.set(tick.instrument_id, { ltp: tick.ltp, oi: tick.oi });
      return next;
    });
  }, []);

  // Futures/spot at PRIORITY_FUTURES, option strikes at PRIORITY_OPTION_CHAIN - two separate
  // calls (matching optionChainContent.js) so the server's WindowSubscriptionManager can rank
  // them correctly if the WS ceiling is ever contended (Futures must outlive option strikes).
  const futuresSpotIds = useMemo(() => {
    if (!chain || minimized) return [];
    const ids: number[] = [];
    if (chain.futures.instrument_id != null) ids.push(chain.futures.instrument_id);
    if (chain.spot_instrument_id != null) ids.push(chain.spot_instrument_id);
    return ids;
  }, [chain, minimized]);
  const strikeIds = useMemo(() => instrumentIds.filter((id) => !futuresSpotIds.includes(id)), [instrumentIds, futuresSpotIds]);

  // Back Result is a frozen past day - no live WS subscription at all, so nothing streams in and
  // overwrites the historical values. Live mode subscribes as usual.
  const isLive = mode === "live";
  useLiveSubscription(windowId, isLive ? futuresSpotIds : EMPTY_IDS, PRIORITY_FUTURES, handleTick);
  useLiveSubscription(`${windowId}-strikes`, isLive ? strikeIds : EMPTY_IDS, PRIORITY_OPTION_CHAIN, handleTick);
  void futuresPriority;

  // ---- Futures day-level top bar (Previous Trading Day basis, recomputed live) ----
  // Source of truth is the ONE shared liveConnection tick cache (getLastTick) - the exact same
  // value the Market Watch sidebar reads for this instrument - so the window's futures LTP/OI can
  // never diverge from the sidebar's. liveOverlay (this window's own subscription) is preferred when
  // present (identical value, just already in local state); getLastTick is the shared fallback; the
  // server's chain snapshot is only a last resort before any tick exists.
  // In Back Result mode never read any live cache (liveOverlay/getLastTick are today's data) - use
  // only the server's frozen historical chain values.
  const futId = chain?.futures.instrument_id ?? null;
  const spotId = chain?.spot_instrument_id ?? null;
  const futuresLive = isLive && futId != null ? liveOverlay.get(futId) : undefined;
  const spotLive = isLive && spotId != null ? liveOverlay.get(spotId) : undefined;
  const futShared = isLive && futId != null ? liveConnection.getLastTick(futId) : undefined;
  const spotShared = isLive && spotId != null ? liveConnection.getLastTick(spotId) : undefined;
  const futuresLtp = futuresLive?.ltp ?? futShared?.ltp ?? chain?.futures.live?.ltp ?? null;
  const futuresOi = futuresLive?.oi ?? futShared?.oi ?? chain?.futures.live?.oi ?? null;
  const spot = spotLive?.ltp ?? spotShared?.ltp ?? chain?.spot ?? null;

  const dayMetrics = useMemo(() => {
    const prevClose = chain?.futures.prev_close ?? null;
    const prevOi = chain?.futures.prev_day_oi ?? null;
    const priceChange = futuresLtp != null && prevClose != null ? futuresLtp - prevClose : null;
    const priceChangePct = priceChange != null && prevClose ? (priceChange / prevClose) * 100 : null;
    const oiChange = futuresOi != null && prevOi != null ? futuresOi - prevOi : null;
    const oiChangePct = oiChange != null && prevOi ? (oiChange / prevOi) * 100 : null;
    const hasLive = priceChange != null || oiChange != null;
    const buildup: BuildupCode = hasLive
      ? classifyBuildup(priceChange, oiChange, oiChangePct, oiThresholdPct)
      : (chain?.futures.day_buildup ?? classifyBuildup(priceChange, oiChange, oiChangePct, oiThresholdPct));
    return {
      priceChange,
      priceChangePct,
      oiChange: oiChange ?? chain?.futures.day_oi_change ?? null,
      oiChangePct: oiChangePct ?? chain?.futures.day_oi_change_pct ?? null,
      buildup,
    };
  }, [futuresLtp, futuresOi, chain, oiThresholdPct]);

  // Live box metrics compare current tick to the last completed slab (same reference as the
  // option chain live column) so the pinned box shows "since last interval", not "since prev day".
  const liveMetrics = useMemo(() => {
    const slabs = chain?.futures.slabs ?? [];
    const lastSlab = slabs.length ? slabs[slabs.length - 1] : null;
    const prevLtp = lastSlab?.ltp ?? null;
    const prevOi = lastSlab?.oi ?? null;
    const priceChange = futuresLtp != null && prevLtp != null ? futuresLtp - prevLtp : null;
    const priceChangePct = priceChange != null && prevLtp ? (priceChange / prevLtp) * 100 : null;
    const oiChange = futuresOi != null && prevOi != null ? futuresOi - prevOi : null;
    const oiChangePct = oiChange != null && prevOi ? (oiChange / prevOi) * 100 : null;
    const buildup: BuildupCode = classifyBuildup(priceChange, oiChange, oiChangePct, oiThresholdPct);
    return { priceChange, priceChangePct, oiChange, oiChangePct, buildup };
  }, [futuresLtp, futuresOi, chain, oiThresholdPct]);

  // ---- Time-range-filtered slab timestamps ----
  const filteredFuturesTs = useMemo(() => (chain ? filterTimestampsByRange(chain.time_slabs, timeFrom, timeTo) : []), [chain, timeFrom, timeTo]);
  const futuresSlabsBySts = useMemo(() => new Map((chain?.futures.slabs ?? []).map((s) => [s.snapshot_ts, s])), [chain]);

  const putsTs = useMemo(() => [...filteredFuturesTs].reverse(), [filteredFuturesTs]);

  const centerRows = useMemo(() => buildCenterRows({ strikes: visibleStrikes }, isLive ? liveOverlay : undefined), [visibleStrikes, liveOverlay, isLive]);

  // Per-row live blanking — no rows are ever removed, only cell content is wiped.
  // Slab-period blanking is handled inline in the rendering (per-period label check).
  const filteredCenterRows = useMemo(() =>
    centerRows.map((row) => ({
      row,
      callBlank: callBuildupFilter.size > 0 && (row.call.buildup == null || !callBuildupFilter.has(row.call.buildup)),
      putBlank:  putBuildupFilter.size > 0  && (row.put.buildup  == null || !putBuildupFilter.has(row.put.buildup)),
    })),
  [centerRows, callBuildupFilter, putBuildupFilter]);

  const filteredSlabStrikes = visibleStrikes;


  // #5 Per-side highest/lowest OI in the LIVE column — call side gets its own circle, put side
  // gets its own, so both sides always show a high and a low marker regardless of which side
  // dominates absolute OI.
  const { callMaxOi, putMaxOi } = useMemo(() => {
    let cMax = -Infinity, pMax = -Infinity;
    for (const { row: r } of filteredCenterRows) {
      if (r.call.oi != null) { const a = Math.abs(r.call.oi); if (a > cMax) cMax = a; }
      if (r.put.oi != null)  { const a = Math.abs(r.put.oi);  if (a > pMax) pMax = a; }
    }
    return {
      callMaxOi: Number.isFinite(cMax) ? cMax : null,
      putMaxOi:  Number.isFinite(pMax) ? pMax : null,
    };
  }, [filteredCenterRows]);
  const callOiMarkClass = (v: number | null): string =>
    v == null ? "" : Math.abs(v) === callMaxOi ? "oc-oi-high" : "";
  const putOiMarkClass = (v: number | null): string =>
    v == null ? "" : Math.abs(v) === putMaxOi ? "oc-oi-high" : "";

  // Per-side highest/lowest OI *change* circles — same idea as OI, but for the diff column.
  const { callMaxDiff, putMaxDiff } = useMemo(() => {
    let cMax = -Infinity, pMax = -Infinity;
    for (const { row: r } of filteredCenterRows) {
      if (r.call.oiChange != null) { const a = Math.abs(r.call.oiChange); if (a > cMax) cMax = a; }
      if (r.put.oiChange != null)  { const a = Math.abs(r.put.oiChange);  if (a > pMax) pMax = a; }
    }
    return {
      callMaxDiff: Number.isFinite(cMax) ? cMax : null,
      putMaxDiff:  Number.isFinite(pMax) ? pMax : null,
    };
  }, [filteredCenterRows]);
  const callDiffMarkClass = (v: number | null): string =>
    v == null ? "" : Math.abs(v) === callMaxDiff ? "oc-oi-high" : "";
  const putDiffMarkClass = (v: number | null): string =>
    v == null ? "" : Math.abs(v) === putMaxDiff ? "oc-oi-high" : "";

  // Per-side slab OI extremes — call slab pane and put slab pane each get their own circle.
  const { callSlabOiExtremes, putSlabOiExtremes } = useMemo(() => {
    const call = new Map<string, { max: number; min: number; diffMax: number }>();
    const put  = new Map<string, { max: number; min: number; diffMax: number }>();
    const update = (m: typeof call, ts: string, oi: number | null, diff: number | null) => {
      const aOi   = oi   != null ? Math.abs(oi)   : null;
      const aDiff = diff != null ? Math.abs(diff) : null;
      const e = m.get(ts);
      if (!e) {
        m.set(ts, { max: aOi ?? 0, min: aOi ?? 0, diffMax: aDiff ?? 0 });
      } else {
        if (aOi   != null) { if (aOi   > e.max) e.max = aOi; if (aOi < e.min) e.min = aOi; }
        if (aDiff != null && aDiff > e.diffMax) e.diffMax = aDiff;
      }
    };
    for (const row of filteredSlabStrikes) {
      for (const p of row.call.slabs) update(call, p.snapshot_ts, p.oi, p.oi_diff);
      for (const p of row.put.slabs)  update(put,  p.snapshot_ts, p.oi, p.oi_diff);
    }
    return { callSlabOiExtremes: call, putSlabOiExtremes: put };
  }, [filteredSlabStrikes]);

  // #2/#4 Per-slab moneyness coloring. The ATM for each slab is derived from the FUTURES LTP at that
  // slab's own time (already in the response), so a slab's color is frozen to the moneyness it had
  // when it formed - changing the current ATM never recolors older slabs.
  // Ranked moneyness options for capital panel — ITM3, ITM2, ITM1, ATM, OTM1, OTM2, OTM3 etc.
  const moneynessOptions = useMemo(() => {
    if (atmStrike == null || visibleStrikes.length === 0) return [];
    const atmIdx = visibleStrikes.findIndex((r) => r.strike_price === atmStrike);
    if (atmIdx < 0) return [];
    const labels: string[] = [];
    const itmCount = atmIdx;
    for (let i = itmCount; i >= 1; i--) labels.push(`ITM${i}`);
    labels.push("ATM");
    const otmCount = visibleStrikes.length - atmIdx - 1;
    for (let i = 1; i <= otmCount; i++) labels.push(`OTM${i}`);
    return labels;
  }, [visibleStrikes, atmStrike]);

  const sortedStrikes = useMemo(() => (chain?.strikes ?? []).map((s) => s.strike_price).sort((a, b) => a - b), [chain]);
  const strikeStep = useMemo(() => {
    if (sortedStrikes.length < 2) return 0;
    const diffs = sortedStrikes.slice(1).map((s, i) => s - sortedStrikes[i]).filter((d) => d > 0).sort((a, b) => a - b);
    return diffs.length ? diffs[Math.floor(diffs.length / 2)] : 0; // median gap
  }, [sortedStrikes]);
  const nearestStrike = useCallback(
    (price: number | null): number | null => {
      if (price == null || sortedStrikes.length === 0) return null;
      let best = sortedStrikes[0];
      let bestD = Math.abs(price - best);
      for (const s of sortedStrikes) {
        const d = Math.abs(price - s);
        if (d < bestD) {
          best = s;
          bestD = d;
        }
      }
      return best;
    },
    [sortedStrikes],
  );
  const atmByTs = useMemo(() => {
    const m = new Map<string, number | null>();
    for (const p of chain?.futures.slabs ?? []) m.set(p.snapshot_ts, nearestStrike(p.ltp));
    return m;
  }, [chain, nearestStrike]);
  // Band {bg,fg} for a strike's buildup badge given the ATM to measure against (per-slab or live).
  const mncBand = useCallback(
    (side: "futures" | "call" | "put", code: BuildupCode | null | undefined, strike: number, atm: number | null) => {
      if (atm == null || strikeStep <= 0) return null;
      const offset = Math.round((strike - atm) / strikeStep);
      return moneynessBandColor(mncColors, side, code, offset);
    },
    [mncColors, strikeStep],
  );

  // #7 All F&O underlyings, for the prev/next symbol arrows to cycle through.
  const [allSymbols, setAllSymbols] = useState<string[]>([]);
  useEffect(() => {
    void listUnderlyings().then(setAllSymbols);
  }, []);
  const cycleSymbol = useCallback(
    (dir: 1 | -1) => {
      if (allSymbols.length === 0) return;
      const idx = allSymbols.indexOf(symbol);
      const next = idx < 0 ? allSymbols[0] : allSymbols[(idx + dir + allSymbols.length) % allSymbols.length];
      setSymbol(next);
    },
    [allSymbols, symbol],
  );

  const callsPaneRef = useRef<HTMLDivElement>(null);
  const centerPaneRef = useRef<HTMLDivElement>(null);
  const putsPaneRef = useRef<HTMLDivElement>(null);
  const futuresScrollRef = useRef<HTMLDivElement>(null);


  const scrollToLatest = useCallback(() => {
    requestAnimationFrame(() => {
      if (callsPaneRef.current) callsPaneRef.current.scrollLeft = callsPaneRef.current.scrollWidth;
      if (putsPaneRef.current) putsPaneRef.current.scrollLeft = 0;
      if (futuresScrollRef.current) futuresScrollRef.current.scrollLeft = futuresScrollRef.current.scrollWidth;
    });
  }, []);
  const workspaceRef = useRef<HTMLDivElement>(null);

  // Ported from Buildup_v1's optionChainContent.js after this exact bug was reported and fixed
  // there previously: a background refresh (the 60s auto-refresh, or any re-fetch) must not yank
  // the user back to ATM/latest if they deliberately scrolled away to look at an older slab or a
  // different strike - it should only ever re-snap if they were ALREADY at latest/ATM. Captured
  // synchronously right before setChain() replaces the data (see loadChain below), i.e. while the
  // DOM still shows the OLD render - reading scroll position from a `useEffect` that runs AFTER
  // the new data is already committed would be too late (the browser may already have reset
  // scrollLeft/scrollTop on the mutated table, and even if not, the old scroll fraction would be
  // meaningless against the new content).
  const scrollAnchorRef = useRef<{
    wasAtLatest: boolean;
    anchorTs: string | null;
    centeredStrike: string | null;
  }>({ wasAtLatest: true, anchorTs: null, centeredStrike: null });

  // The newest slab timestamp seen so far. Horizontal auto-snap to latest happens ONLY when this
  // changes (a genuinely new time slab was appended because an interval completed) - never on an
  // ordinary 60s refresh that returns the same slabs, so the view is not nudged "before" new data.
  const prevLatestTsRef = useRef<string | null>(null);

  // Always safe to call unconditionally right before setChain() replaces the data - a genuinely
  // first-ever load has an empty table (no rows, no horizontal overflow), which naturally
  // computes wasAtLatest=true/centeredStrike=null here, correctly falling through to the
  // "snap to latest/ATM" path below with no separate first-render flag needed.
  function captureScrollAnchor(): void {
    const calls = callsPaneRef.current;
    const center = centerPaneRef.current;
    if (!calls || !center) return;
    const hadHorizontalScroll = calls.scrollWidth > calls.clientWidth;
    const prevScrollFraction = hadHorizontalScroll ? calls.scrollLeft / (calls.scrollWidth - calls.clientWidth) : 1;
    const wasAtLatest = prevScrollFraction >= 0.98;
    let anchorTs: string | null = null;
    if (!wasAtLatest) {
      const headers = calls.querySelectorAll<HTMLElement>("thead tr:first-child th[data-ts]");
      for (const th of headers) {
        if (th.offsetLeft + th.offsetWidth > calls.scrollLeft) {
          anchorTs = th.dataset.ts ?? null;
          break;
        }
      }
    }
    const mid = center.scrollTop + center.clientHeight / 2;
    let centeredStrike: string | null = null;
    let closestDist = Infinity;
    for (const row of center.querySelectorAll<HTMLElement>("tr[data-strike]")) {
      const rowMid = row.offsetTop + row.offsetHeight / 2;
      const dist = Math.abs(rowMid - mid);
      if (dist < closestDist) {
        closestDist = dist;
        centeredStrike = row.dataset.strike ?? null;
      }
    }
    scrollAnchorRef.current = { wasAtLatest, anchorTs, centeredStrike };
  }

  // Continuous font/table scaling as THIS window resizes - every element stays the same
  // proportion of the window at every width/height, not just at a couple of discrete
  // breakpoints. A ResizeObserver (not CSS container queries) matches v1's own reasoning: the
  // packaged app's embedded webview build cannot be assumed to support container queries (a
  // relatively recent CSS feature), while ResizeObserver has had universal support for years.
  //
  // #1 Slab column width is derived from the SAME scale (one ResizeObserver callback sets both
  // CSS vars together, so they can never disagree) rather than being forced to independently
  // squeeze exactly 2 slabs into whatever width is available - that older approach could shrink
  // columns below the size their (separately-scaled) font actually needed, which is what showed
  // up as a slab rendering truncated/cut-off instead of either 1 or 2 clean whole slabs. Now:
  // grow the column width (and therefore the font riding on --oc-scale) with the window, and only
  // widen from showing 1 whole slab to showing 2 once there's genuinely enough room for 2 at that
  // natural width - never by shrinking below it.
  useEffect(() => {
    const el = workspaceRef.current;
    const pane = callsPaneRef.current;
    if (!el) return;
    let raf = 0;
    let rafRetries = 0;
    const MAX_RAF_RETRIES = 10;
    let pending = false;

    const applyNow = () => {
      pending = false;
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width === 0 || height === 0) return;
      const widthRatio = width / REFERENCE_WIDTH;
      const heightRatio = height / REFERENCE_HEIGHT;
      const autoScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min(widthRatio, heightRatio)));
      const scale = autoScale * userScaleMultRef.current;
      el.style.setProperty("--oc-scale", scale.toFixed(3));

      const paneW = pane?.clientWidth ?? 0;
      if (paneW > 0) {
        rafRetries = 0;
        const naturalSlabW = BASE_COL_W * scale * columns.length;
        const slabsToFill = paneW >= naturalSlabW * 2 ? 2 : 1;
        const colW = Math.max(46, paneW / (slabsToFill * columns.length));
        el.style.setProperty("--oc-col-w", `${colW}px`);
      } else if (pane && rafRetries < MAX_RAF_RETRIES) {
        rafRetries++;
        raf = requestAnimationFrame(applyNow);
      }
    };

    const apply = () => {
      if (pending) return;
      pending = true;
      raf = requestAnimationFrame(applyNow);
    };

    applyScaleRef.current = applyNow;
    applyNow();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    if (pane) observer.observe(pane);
    return () => {
      observer.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [chain, columns.length]);

  // Vertical scroll syncs across all three panes (rows must line up by strike everywhere).
  // Horizontal scroll only syncs calls<->puts, MIRRORED (not identical) - Calls render
  // oldest->newest left-to-right so "now" sits at its RIGHT edge, next to center; Puts render
  // newest->oldest left-to-right (the reverse) so "now" sits at ITS left edge, also next to
  // center - a plain scrollLeft=scrollLeft copy only keeps them in sync when both scroll the
  // same direction toward "now", which is why the mirrored offset (not the identical one) is
  // what actually shows the same real time range on both sides. Ported from
  // optionChainContent.js's wireScrollSync.
  useEffect(() => {
    const calls = callsPaneRef.current;
    const center = centerPaneRef.current;
    const puts = putsPaneRef.current;
    if (!calls || !center || !puts) return;
    const panes = [calls, center, puts];
    let syncingV = false;
    let syncingH = false;

    const onScroll = (pane: HTMLDivElement) => () => {
      if (!syncingV) {
        syncingV = true;
        for (const other of panes) if (other !== pane) other.scrollTop = pane.scrollTop;
        syncingV = false;
      }
      if (!syncingH) {
        if (pane === calls) {
          syncingH = true;
          const fromNow = calls.scrollWidth - calls.clientWidth - calls.scrollLeft;
          puts.scrollLeft = fromNow;
          syncingH = false;
        } else if (pane === puts) {
          syncingH = true;
          const fromNow = puts.scrollLeft;
          calls.scrollLeft = calls.scrollWidth - calls.clientWidth - fromNow;
          syncingH = false;
        }
      }
    };
    const handlers = panes.map((pane) => onScroll(pane));
    panes.forEach((pane, i) => pane.addEventListener("scroll", handlers[i]));
    return () => panes.forEach((pane, i) => pane.removeEventListener("scroll", handlers[i]));
  }, [chain]);

  // Restores exactly where the user was, per the anchor captured in captureScrollAnchor() right
  // before this render's data replaced the old - only snaps to ATM/latest if they were ALREADY
  // there (or this is the first-ever load, per captureScrollAnchor's own comment). This is the
  // fix for the previously-disclosed gap: a background refresh (60s auto-refresh, or any
  // re-fetch) must never yank the user back to latest/ATM while they're deliberately looking at
  // an older slab or a different strike.
  useEffect(() => {
    if (!chain) return;
    const calls = callsPaneRef.current;
    const center = centerPaneRef.current;
    const { wasAtLatest, anchorTs, centeredStrike } = scrollAnchorRef.current;

    // Did a genuinely new slab appear this update (interval completed), vs. just a same-slabs
    // refresh? Only a new slab is allowed to move the horizontal scroll to latest.
    const latestTs = chain.time_slabs.length ? chain.time_slabs[chain.time_slabs.length - 1] : null;
    const hasNewSlab = latestTs !== prevLatestTsRef.current;
    prevLatestTsRef.current = latestTs;

    if (center) {
      const targetRow =
        (centeredStrike && center.querySelector<HTMLElement>(`tr[data-strike="${centeredStrike}"]`)) ||
        center.querySelector<HTMLElement>("tr.oc-row-atm");
      if (targetRow) center.scrollTop = targetRow.offsetTop - center.clientHeight / 2 + targetRow.offsetHeight / 2;
    }

    if (hasNewSlab) {
      // A new record (time slab) was just added -> push to latest. Done in a rAF so the new
      // columns are fully laid out before we read scrollWidth and jump. Calls render oldest->newest
      // (latest at the right edge); Puts render the mirror (latest at the left edge, scrollLeft 0).
      requestAnimationFrame(() => {
        if (callsPaneRef.current) callsPaneRef.current.scrollLeft = callsPaneRef.current.scrollWidth;
        if (putsPaneRef.current) putsPaneRef.current.scrollLeft = 0;
        // Futures slab history is its own independent scroll pane (oldest->newest, latest at right).
        if (futuresScrollRef.current) futuresScrollRef.current.scrollLeft = futuresScrollRef.current.scrollWidth;
      });
    } else if (!wasAtLatest && calls) {
      // No new data this refresh: keep the user exactly where they were (restore their anchored
      // slab) instead of moving the view. Setting calls.scrollLeft fires the persistent scroll-sync
      // listener which mirrors the equivalent position onto `puts` automatically.
      const anchorHeader = anchorTs && calls.querySelector<HTMLElement>(`thead tr:first-child th[data-ts="${anchorTs}"]`);
      calls.scrollLeft = anchorHeader ? anchorHeader.offsetLeft : calls.scrollLeft;
    }
  }, [chain]);

  function slabCell(point: SlabLike | null | undefined, key: (typeof columns)[number]["key"], side: "futures" | "call" | "put", extraClass = "", bandColor?: { bg: string; fg: string } | null, oiExtreme?: { max: number; min: number; diffMax: number }) {
    if (!point) return <td className={`oc-quality-missing ${extraClass}`}>—</td>;
    const unreliableClass = key !== "ltp" && key !== "oi" && point.reliable === false ? "oc-unreliable" : "";
    const qualityClass = point.data_quality === "stale" ? "oc-quality-stale" : point.data_quality === "missing" ? "oc-quality-missing" : "";
    // Orange TEXT on OI Change and OI Change % only (OI itself stays default/black, LTP untouched).
    const oiClass = key === "oi_diff" || key === "oi_change_pct" ? "oc-oi-text" : "";
    if (key === "label") {
      if (!point.label) return <td className={`${qualityClass} ${extraClass}`}>—</td>;
      // Moneyness-range color (if enabled) overrides the per-label color for the badge.
      const bc = bandColor ?? resolveBuildupColor(frozenSlabColorsRef.current, point.label, side);
      return (
        <td className={extraClass}>
          <span className={`oc-label-badge ${unreliableClass}`} style={bc ? { background: bc.bg, color: bc.fg } : undefined}>{point.label}</span>
        </td>
      );
    }
    const raw = point[key as "ltp" | "oi" | "oi_diff" | "oi_change_pct"];
    const text = key === "oi_change_pct" ? fmt(raw, 2) : fmt(raw);
    if (key === "oi" && oiExtreme && raw != null) {
      const a = Math.abs(raw as number);
      const circle = a === oiExtreme.max ? "oc-oi-high" : "";
      return <td className={`num ${qualityClass} ${unreliableClass} ${extraClass}`}><span className={circle}>{text}</span></td>;
    }
    if (key === "oi_diff" && oiExtreme && raw != null) {
      const a = Math.abs(raw as number);
      const circle = a === oiExtreme.diffMax ? "oc-oi-high" : "";
      return <td className={`num ${qualityClass} ${unreliableClass} ${oiClass} ${extraClass}`}><span className={circle}>{text}</span></td>;
    }
    return <td className={`num ${qualityClass} ${unreliableClass} ${oiClass} ${extraClass}`}>{text}</td>;
  }

  const [fH, fM, fPeriod] = split12(timeFrom, "00:00");
  const [tH, tM, tPeriod] = split12(timeTo, "23:55");

  return (
    <div className="oc-workspace" ref={workspaceRef}>
      <div className="oc-toolbar">
        <div className="oc-field" data-role="symbol-field">
          <label>Symbol</label>
          <span className="oc-symbol-nav">
            <button type="button" className="oc-nav-btn" title="Previous symbol" onClick={() => cycleSymbol(-1)} disabled={allSymbols.length === 0}>‹</button>
            <SymbolCombo value={symbol} onSelect={(s) => setSymbol(s)} />
            <button type="button" className="oc-nav-btn" title="Next symbol" onClick={() => cycleSymbol(1)} disabled={allSymbols.length === 0}>›</button>
          </span>
        </div>
        <div className="oc-field">
          <label>Time Range</label>
          <span className="oc-time-range">
            <select className="oc-time-sel" value={fH} onChange={e => setTimeFrom(combine12(e.target.value, fM, fPeriod))}>
              {TIME_HOURS.map(h => <option key={h} value={h}>{h}</option>)}
            </select>
            <select className="oc-time-sel" value={fM} onChange={e => setTimeFrom(combine12(fH, e.target.value, fPeriod))}>
              {TIME_MINS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            <select className="oc-time-sel" value={fPeriod} onChange={e => setTimeFrom(combine12(fH, fM, e.target.value as "AM" | "PM"))}>
              <option value="AM">AM</option>
              <option value="PM">PM</option>
            </select>
            {" "}–{" "}
            <select className="oc-time-sel" value={tH} onChange={e => setTimeTo(combine12(e.target.value, tM, tPeriod))}>
              {TIME_HOURS.map(h => <option key={h} value={h}>{h}</option>)}
            </select>
            <select className="oc-time-sel" value={tM} onChange={e => setTimeTo(combine12(tH, e.target.value, tPeriod))}>
              {TIME_MINS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            <select className="oc-time-sel" value={tPeriod} onChange={e => setTimeTo(combine12(tH, tM, e.target.value as "AM" | "PM"))}>
              <option value="AM">AM</option>
              <option value="PM">PM</option>
            </select>
          </span>
        </div>
        <div className="oc-field">
          <label>Interval</label>
          <select value={interval} onChange={(e) => setIntervalMinutes(Number(e.target.value))}>
            <option value={3}>3m</option>
            <option value={5}>5m</option>
            <option value={15}>15m</option>
            <option value={30}>30m</option>
            <option value={1440}>1d</option>
          </select>
        </div>
        <div className="oc-field">
          <label>Strikes</label>
          <input
            type="number"
            min={1}
            max={50}
            placeholder="ATM ±"
            value={strikeWindow ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "") setStrikeWindow(null);
              else { const n = parseInt(v, 10); if (!isNaN(n) && n > 0) setStrikeWindow(n); }
            }}
            className="oc-strike-input"
            title="ATM ± N strikes (leave blank for all)"
          />
        </div>
        <button className="oc-apply-btn" onClick={() => void loadChain()}>
          Apply Filters
        </button>
        <span className="oc-mode-toggle">
          <button className={`oc-mode-btn ${mode === "live" ? "oc-mode-active" : ""}`} onClick={() => { setMode("live"); setTimeFrom("00:00"); setTimeTo("23:59"); setDate(todayIST()); scrollToLatest(); }}>
            Live
          </button>
          <button className={`oc-mode-btn ${mode === "back" ? "oc-mode-active" : ""}`} onClick={() => setMode("back")}>
            Back Result
          </button>
        </span>
        <div className="oc-field">
          <label>Date</label>
          <input type="date" value={date} disabled={mode !== "back"} onChange={(e) => setDate(e.target.value)} />
        </div>
        {mode === "back" && (
          <button className="oc-apply-btn" onClick={() => void loadChain()}>
            Load Result
          </button>
        )}
        <button
          className={`oc-mode-btn oc-cap-toggle ${capitalOpen ? "oc-mode-active" : ""}`}
          title="Market Capital"
          onClick={() => setCapitalOpen((v) => !v)}
        >
          ₹ Capital
        </button>
        <span className="oc-font-ctrl">
          <button className="oc-nav-btn" title="Decrease font size" onClick={() => setUserScaleMult((m) => Math.max(0.6, Math.round((m - 0.1) * 10) / 10))}>A−</button>
          <button className="oc-nav-btn" title="Increase font size" onClick={() => setUserScaleMult((m) => Math.min(2.0, Math.round((m + 0.1) * 10) / 10))}>A+</button>
        </span>
        <button
          className="oc-mode-btn"
          title="Open Buildup OI in a new window"
          onClick={() => void popOutWindow("buildup-oi", { symbol, mode, width: "650", height: "560" })}
        >
          Buildup-OI
        </button>
        {/* Workspace snapshot panel — saves/restores the full set of open windows */}
        <div className="oc-colors-wrap">
          <button
            className={`oc-mode-btn ${workspaceOpen ? "oc-mode-active" : ""}`}
            title="Save/restore workspace: all open windows, symbols and positions"
            onClick={() => { setWorkspaceOpen((v) => !v); setPresetOpen(false); setColorsOpen(false); setMncEdit(null); }}
          >
            ⊞ Workspace
          </button>
          {workspaceOpen && (
            <div className="oc-colors-panel" style={{ minWidth: 240 }}>
              <div className="oc-colors-panel-title">Workspace Snapshots</div>
              <div style={{ fontSize: 11, color: "var(--text-muted,#94a3b8)", padding: "2px 0 4px" }}>Saves all open windows, symbols, positions &amp; sizes.</div>
              <div style={{ display: "flex", gap: 4, padding: "4px 0" }}>
                <input
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  placeholder="Snapshot name"
                  style={{ flex: 1, fontSize: 12, padding: "2px 6px", border: "1px solid var(--border,#cbd5e1)", borderRadius: 4 }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newWorkspaceName.trim()) {
                      void workspaceSnapshotStore.saveSnapshot(newWorkspaceName.trim(), getAllPopouts());
                      setNewWorkspaceName("");
                    }
                  }}
                />
                <button
                  className="oc-apply-btn"
                  disabled={!newWorkspaceName.trim()}
                  onClick={() => {
                    void workspaceSnapshotStore.saveSnapshot(newWorkspaceName.trim(), getAllPopouts());
                    setNewWorkspaceName("");
                  }}
                >
                  Save
                </button>
              </div>
              {workspaceData.snapshots.map((s) => (
                <div key={s.name} style={{ display: "flex", alignItems: "center", gap: 4, padding: "2px 0" }}>
                  <span style={{ flex: 1, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={`${s.windows.length} window(s)`}>{s.name}</span>
                  <button
                    className="oc-apply-btn"
                    title={`Open ${s.windows.length} window(s)`}
                    onClick={() => {
                      const snap = workspaceSnapshotStore.getSnapshot(s.name);
                      if (!snap) return;
                      for (const w of snap.windows) {
                        const posParams = {
                          ...(w.width != null ? { width: String(w.width) } : {}),
                          ...(w.height != null ? { height: String(w.height) } : {}),
                          ...(w.x != null && w.y != null ? { x: String(w.x), y: String(w.y) } : {}),
                        };
                        if (w.kind === "buildup-oi") {
                          void popOutWindow("buildup-oi", {
                            symbol: w.symbol ?? "",
                            mode: w.mode,
                            date: w.date ?? "",
                            strikeWindow: String(w.strikeWindow ?? 10),
                            ...(w.timeFrom && w.timeFrom !== "00:00" ? { fromTime: w.timeFrom } : {}),
                            ...(w.timeTo && w.timeTo !== "23:59" ? { toTime: w.timeTo } : {}),
                            ...posParams,
                          });
                        } else {
                          void popOutWindow("chain", {
                            title: w.symbol ?? "Chain",
                            symbol: w.symbol ?? "",
                            expiry: w.expiry ?? "",
                            futExpiry: w.futExpiry ?? "",
                            date: w.date ?? "",
                            interval: String(w.interval),
                            mode: w.mode,
                            strikeWindow: w.strikeWindow === null ? "null" : String(w.strikeWindow ?? 10),
                            ...(w.callBuildupFilter?.length ? { callFilter: w.callBuildupFilter.join(",") } : {}),
                            ...(w.putBuildupFilter?.length ? { putFilter: w.putBuildupFilter.join(",") } : {}),
                            ...(w.timeFrom && w.timeFrom !== "00:00" ? { timeFrom: w.timeFrom } : {}),
                            ...(w.timeTo && w.timeTo !== "23:59" ? { timeTo: w.timeTo } : {}),
                            ...posParams,
                          });
                        }
                      }
                    }}
                  >
                    Apply
                  </button>
                  <button
                    className="oc-color-reset"
                    title="Delete snapshot"
                    onClick={() => void workspaceSnapshotStore.deleteSnapshot(s.name)}
                  >
                    ✕
                  </button>
                </div>
              ))}
              {workspaceData.snapshots.length === 0 && (
                <div style={{ fontSize: 11, color: "var(--text-muted,#94a3b8)", padding: "4px 0" }}>No snapshots saved yet</div>
              )}
            </div>
          )}
        </div>

        {/* Per-window layout preset panel */}
        <div className="oc-colors-wrap">
          <button
            className={`oc-mode-btn ${presetOpen ? "oc-mode-active" : ""}`}
            title="Save/apply layout presets (colors, filters, font size)"
            onClick={() => { setPresetOpen((v) => !v); setWorkspaceOpen(false); setColorsOpen(false); setMncEdit(null); }}
          >
            ☰ Presets
          </button>
          {presetOpen && (
            <div className="oc-colors-panel" style={{ minWidth: 240 }}>
              <div className="oc-colors-panel-title">Layout Presets</div>
              <div style={{ display: "flex", gap: 4, padding: "4px 0" }}>
                <input
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Preset name"
                  style={{ flex: 1, fontSize: 12, padding: "2px 6px", border: "1px solid var(--border,#cbd5e1)", borderRadius: 4 }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newPresetName.trim()) {
                      void layoutPresetStore.savePreset(newPresetName.trim(), {
                        fontScaleMult: userScaleMult,
                        callBuildupFilter: [...callBuildupFilter],
                        putBuildupFilter: [...putBuildupFilter],
                      });
                      setNewPresetName("");
                    }
                  }}
                />
                <button
                  className="oc-apply-btn"
                  disabled={!newPresetName.trim()}
                  onClick={() => {
                    void layoutPresetStore.savePreset(newPresetName.trim(), {
                      fontScaleMult: userScaleMult,
                      callBuildupFilter: [...callBuildupFilter],
                      putBuildupFilter: [...putBuildupFilter],
                    });
                    setNewPresetName("");
                  }}
                >
                  Save
                </button>
              </div>
              {presetsData.presets.map((p) => (
                <div key={p.name} style={{ display: "flex", alignItems: "center", gap: 4, padding: "2px 0" }}>
                  <span style={{ flex: 1, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                  <button
                    className="oc-apply-btn"
                    onClick={() => void layoutPresetStore.applyPreset(p.name).then((ws) => {
                      if (!ws) return;
                      if (ws.fontScaleMult != null) setUserScaleMult(ws.fontScaleMult);
                      if (ws.callBuildupFilter != null) setCallBuildupFilter(new Set(ws.callBuildupFilter));
                      if (ws.putBuildupFilter != null) setPutBuildupFilter(new Set(ws.putBuildupFilter));
                    })}
                  >
                    Apply
                  </button>
                  <button
                    className="oc-color-reset"
                    title="Delete preset"
                    onClick={() => void layoutPresetStore.deletePreset(p.name)}
                  >
                    ✕
                  </button>
                </div>
              ))}
              {presetsData.presets.length === 0 && (
                <div style={{ fontSize: 11, color: "var(--text-muted,#94a3b8)", padding: "4px 0" }}>No presets saved yet</div>
              )}
            </div>
          )}
        </div>

        {/* Per-symbol color settings panel */}
        <div className="oc-colors-wrap">
          <button
            className={`oc-mode-btn ${colorsOpen ? "oc-mode-active" : ""}`}
            title="Buildup colors for this symbol"
            onClick={() => { setColorsOpen((v) => !v); setPresetOpen(false); setWorkspaceOpen(false); setMncEdit(null); }}
          >
            ⚙ Colors
          </button>
        </div>

        <button
          className="oc-nav-btn"
          title="Maximize window"
          onClick={() => {
            import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
              void getCurrentWindow().maximize();
            }).catch(() => {
              // Fallback for browser/dev mode: expand the panel to fill the desktop div
              const windowEl = workspaceRef.current?.closest('.dw-window') as HTMLElement | null;
              const desktopEl = document.getElementById('desktop');
              if (!windowEl || !desktopEl) return;
              windowEl.style.left   = '0px';
              windowEl.style.top    = '0px';
              windowEl.style.width  = `${desktopEl.clientWidth}px`;
              windowEl.style.height = `${desktopEl.clientHeight}px`;
            });
          }}
        >
          ⤢
        </button>
        <button
          className="oc-nav-btn"
          title="Pop out into its own window"
          onClick={() =>
            void popOutWindow("chain", {
              title: symbol || "Chain",
              symbol: symbol ?? "",
              expiry: expiry ?? "",
              futExpiry: futExpiry ?? "",
              date: date ?? "",
              interval: String(interval),
              mode,
            })
          }
        >
          ⧉
        </button>
      </div>

      {error && <div className="oc-market-note">{error}</div>}
      {offlineNote && <div className="oc-market-note oc-offline-note">{offlineNote}</div>}

      {/* Per-side buildup filter chips + capital totals inline */}
      <div className="oc-buildup-filters">
        <div className="oc-buildup-filter">
          <span className="oc-bf-label">Call</span>
          {BUILDUP_FILTER_CODES.map((code) => (
            <button key={code} type="button"
              className={`oc-bf-chip ${callBuildupFilter.has(code) ? "oc-bf-active" : ""}`}
              onClick={() => setCallBuildupFilter((prev) => { const n = new Set(prev); n.has(code) ? n.delete(code) : n.add(code); return n; })}
            >{code}</button>
          ))}
          {callBuildupFilter.size > 0 && (
            <button type="button" className="oc-bf-clear" onClick={() => setCallBuildupFilter(new Set())} title="Clear call filter">✕</button>
          )}
        </div>
        <div className="oc-buildup-filter">
          <span className="oc-bf-label">Put</span>
          {BUILDUP_FILTER_CODES.map((code) => (
            <button key={code} type="button"
              className={`oc-bf-chip ${putBuildupFilter.has(code) ? "oc-bf-active" : ""}`}
              onClick={() => setPutBuildupFilter((prev) => { const n = new Set(prev); n.has(code) ? n.delete(code) : n.add(code); return n; })}
            >{code}</button>
          ))}
          {putBuildupFilter.size > 0 && (
            <button type="button" className="oc-bf-clear" onClick={() => setPutBuildupFilter(new Set())} title="Clear put filter">✕</button>
          )}
        </div>
        {capitalResult && (
          <div className="oc-cap-inline">
            <span className="oc-cap-bar-bull">▲ Bull <b>{fmtCr(capitalResult.total_bullish)}</b></span>
            <span className="oc-cap-bar-bear">▼ Bear <b>{fmtCr(capitalResult.total_bearish)}</b></span>
          </div>
        )}
      </div>

      {chain?.futures.instrument_id != null ? (
        <div className="oc-futures">
          <div className="oc-futures-head">
            <span className="oc-futures-title">Futures: {chain.futures.trading_symbol}</span>
            <span className="oc-futures-live">
              LTP <b>{fmt(futuresLtp)}</b> · OI <b>{fmt(futuresOi)}</b> · OI Chg <b className="oc-oi-text">{dayMetrics.oiChange != null ? (dayMetrics.oiChange >= 0 ? "+" : "") + dayMetrics.oiChange : "—"}</b> · OI Chg %{" "}
              <b className="oc-oi-text">{dayMetrics.oiChangePct != null ? dayMetrics.oiChangePct.toFixed(2) + "%" : "—"}</b> · Price Chg %{" "}
              <b className={dayMetrics.priceChangePct != null ? (dayMetrics.priceChangePct >= 0 ? "oc-buildup-bullish" : "oc-buildup-bearish") : ""}>
                {dayMetrics.priceChangePct != null ? (dayMetrics.priceChangePct >= 0 ? "+" : "") + dayMetrics.priceChangePct.toFixed(2) + "%" : "—"}
              </b>{" "}
              · Buildup <BuildupBadge code={dayMetrics.buildup} colors={buildupColors} />
              &nbsp;|&nbsp; Spot <b>{fmt(spot)}</b>
            </span>
          </div>
          <div className="oc-futures-body">
            <div className="oc-futures-scroll" ref={futuresScrollRef}>
              <table className="oc-table">
                <thead>
                  <tr>
                    {filteredFuturesTs.map((ts, i) => (
                      <th key={ts} colSpan={columns.length} className={slabGroupClass(i, filteredFuturesTs.length)}>
                        {slabRangeLabel(ts, interval)}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {filteredFuturesTs.map((ts, i) => columns.map((c, j) => <th key={`${ts}-${c.key}`} className={j === 0 ? slabGroupClass(i, filteredFuturesTs.length) : ""}>{c.label}</th>))}
                  </tr>
                </thead>
                <tbody>
                  <tr>{filteredFuturesTs.map((ts, i) => columns.map((c, j) => <Fragment key={`${ts}-${c.key}-cell`}>{slabCell(futuresSlabsBySts.get(ts), c.key, "futures", j === 0 ? slabGroupClass(i, filteredFuturesTs.length) : "")}</Fragment>))}</tr>
                </tbody>
              </table>
            </div>
            {/* #6 Pinned live-futures box at the end of the slab row - always visible, updates on
                every tick, so the current future price/OI is there even while scrolling history. */}
            <div className="oc-futures-livebox">
              <div className="oc-flb-title">Live</div>
              <div className="oc-flb-row"><span>LTP</span><b>{fmt(futuresLtp)}</b></div>
              <div className="oc-flb-row"><span>OI</span><b>{fmt(futuresOi)}</b></div>
              <div className="oc-flb-row"><span>OI Chg</span><b className="oc-oi-text">{liveMetrics.oiChange != null ? (liveMetrics.oiChange >= 0 ? "+" : "") + liveMetrics.oiChange : "—"}</b></div>
              <div className="oc-flb-row"><span>Buildup</span><BuildupBadge code={liveMetrics.buildup} colors={buildupColors} /></div>
            </div>
          </div>
        </div>
      ) : (
        <div className="oc-futures">
          <div className="oc-futures-head">
            <span className="oc-futures-title">No futures contract tracked for this symbol.</span>
            <span className="oc-futures-live">Spot <b>{fmt(spot)}</b></span>
          </div>
        </div>
      )}

      <div className="oc-chain-layout">
      <div className="oc-chain">
        <div className="oc-pane oc-pane-scroll oc-pane-calls" ref={callsPaneRef}>
          <table className="oc-table oc-slab-fixed">
            <colgroup>
              {filteredFuturesTs.map((ts) => columns.map((c) => <col key={`cg-c-${ts}-${c.key}`} />))}
            </colgroup>
            <thead>
              <tr>
                {filteredFuturesTs.map((ts, i) => (
                  <th key={ts} colSpan={columns.length} data-ts={ts} className={slabGroupClass(i, filteredFuturesTs.length)}>
                    {slabRangeLabel(ts, interval)}
                  </th>
                ))}
              </tr>
              <tr>{filteredFuturesTs.map((ts, i) => columns.map((c, j) => <th key={`${ts}-${c.key}`} className={j === 0 ? slabGroupClass(i, filteredFuturesTs.length) : ""}>{c.label}</th>))}</tr>
            </thead>
            <tbody>
              {filteredSlabStrikes.map((row) => {
                const byTs = new Map(row.call.slabs.map((p) => [p.snapshot_ts, p]));
                const sideClass = row.call.moneyness === "ITM" ? "oc-cell-itm" : row.call.moneyness === "OTM" ? "oc-cell-otm" : "";
                return (
                  <tr key={row.strike_price} className={`${row.strike_price === atmStrike ? "oc-row-atm" : ""} ${String(row.strike_price) === selectedStrike ? "oc-row-selected" : ""} ${sideClass}`} onClick={() => setSelectedStrike(String(row.strike_price))}>
                    {filteredFuturesTs.map((ts, i) => {
                      const pt = byTs.get(ts);
                      const periodBlank = callBuildupFilter.size > 0 && (pt == null || pt.label == null || !callBuildupFilter.has(pt.label as BuildupCode));
                      if (periodBlank) return columns.map((c, j) => <td key={`${row.strike_price}-${ts}-${c.key}`} className={`num ${j === 0 ? slabGroupClass(i, filteredFuturesTs.length) : ""}`}>—</td>);
                      const band = mncBand("call", pt?.label, row.strike_price, atmByTs.get(ts) ?? null);
                      const ext = callSlabOiExtremes.get(ts);
                      return columns.map((c, j) => <Fragment key={`${row.strike_price}-${ts}-${c.key}`}>{slabCell(pt, c.key, "call", j === 0 ? slabGroupClass(i, filteredFuturesTs.length) : "", band, ext)}</Fragment>);
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="oc-pane oc-pane-center" ref={centerPaneRef}>
          <table className="oc-table oc-center-table">
            <thead>
              <tr>
                <th colSpan={5}>Calls Live</th>
                <th>Money.</th>
                <th>Strike</th>
                <th>Money.</th>
                <th colSpan={5}>Puts Live</th>
              </tr>
              <tr>
                <th>Buildup</th>
                <th>OI Chg%</th>
                <th>OI Chg</th>
                <th>OI</th>
                <th>LTP</th>
                <th></th>
                <th></th>
                <th></th>
                <th>LTP</th>
                <th>OI</th>
                <th>OI Chg</th>
                <th>OI Chg%</th>
                <th>Buildup</th>
              </tr>
            </thead>
            <tbody>
              {filteredCenterRows.map(({ row: crow, callBlank, putBlank }) => {
                const callSideClass = crow.call.moneyness === "ITM" ? "oc-cell-itm" : crow.call.moneyness === "OTM" ? "oc-cell-otm" : "";
                const putSideClass = crow.put.moneyness === "ITM" ? "oc-cell-itm" : crow.put.moneyness === "OTM" ? "oc-cell-otm" : "";
                const rowClass = `${crow.strikePrice === atmStrike ? "oc-row-atm" : ""} ${String(crow.strikePrice) === selectedStrike ? "oc-row-selected" : ""}`;
                return (
                  <tr key={crow.strikePrice} className={rowClass} data-strike={crow.strikePrice} onClick={() => setSelectedStrike(String(crow.strikePrice))}>
                    {callBlank ? (
                      <><td /><td /><td /><td /><td /><td /></>
                    ) : (
                      <>
                        <td className={`oc-live-col ${callSideClass}`} data-role="call" data-instrument-id={crow.call.instrumentId ?? undefined}>
                          <BuildupBadge code={crow.call.buildup} side="call" bgOverride={mncBand("call", crow.call.buildup, crow.strikePrice, atmStrike)} />
                        </td>
                        <td className={`oc-live-col num oc-oi-text ${callSideClass}`} data-role="call" data-instrument-id={crow.call.instrumentId ?? undefined}>{crow.call.oiChangePct != null ? (crow.call.oiChangePct >= 0 ? "+" : "") + crow.call.oiChangePct.toFixed(2) + "%" : "—"}</td>
                        <td className={`oc-live-col num oc-oi-text ${callSideClass}`} data-role="call" data-instrument-id={crow.call.instrumentId ?? undefined}><span className={callDiffMarkClass(crow.call.oiChange)}>{fmt(crow.call.oiChange)}</span></td>
                        <td className={`oc-live-col num ${callSideClass}`} data-role="call" data-instrument-id={crow.call.instrumentId ?? undefined}><span className={callOiMarkClass(crow.call.oi)}>{fmt(crow.call.oi)}</span></td>
                        <td className={`oc-live-col num ${callSideClass}`} data-role="call" data-instrument-id={crow.call.instrumentId ?? undefined}>{fmt(crow.call.ltp)}</td>
                        <td className={callSideClass}>{crow.call.moneyness && <span className={moneynessClass(crow.call.moneyness)}>{crow.call.moneyness}</span>}</td>
                      </>
                    )}
                    <td className="oc-strike-cell num">{crow.strikePrice}</td>
                    {putBlank ? (
                      <><td /><td /><td /><td /><td /><td /></>
                    ) : (
                      <>
                        <td className={putSideClass}>{crow.put.moneyness && <span className={moneynessClass(crow.put.moneyness)}>{crow.put.moneyness}</span>}</td>
                        <td className={`oc-live-col num ${putSideClass}`} data-role="put" data-instrument-id={crow.put.instrumentId ?? undefined}>{fmt(crow.put.ltp)}</td>
                        <td className={`oc-live-col num ${putSideClass}`} data-role="put" data-instrument-id={crow.put.instrumentId ?? undefined}><span className={putOiMarkClass(crow.put.oi)}>{fmt(crow.put.oi)}</span></td>
                        <td className={`oc-live-col num oc-oi-text ${putSideClass}`} data-role="put" data-instrument-id={crow.put.instrumentId ?? undefined}><span className={putDiffMarkClass(crow.put.oiChange)}>{fmt(crow.put.oiChange)}</span></td>
                        <td className={`oc-live-col num oc-oi-text ${putSideClass}`} data-role="put" data-instrument-id={crow.put.instrumentId ?? undefined}>{crow.put.oiChangePct != null ? (crow.put.oiChangePct >= 0 ? "+" : "") + crow.put.oiChangePct.toFixed(2) + "%" : "—"}</td>
                        <td className={`oc-live-col ${putSideClass}`} data-role="put" data-instrument-id={crow.put.instrumentId ?? undefined}>
                          <BuildupBadge code={crow.put.buildup} side="put" bgOverride={mncBand("put", crow.put.buildup, crow.strikePrice, atmStrike)} />
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="oc-pane oc-pane-scroll oc-pane-puts" ref={putsPaneRef}>
          <table className="oc-table oc-slab-fixed">
            <colgroup>
              {putsTs.map((ts) => columns.map((c) => <col key={`cg-p-${ts}-${c.key}`} />))}
            </colgroup>
            <thead>
              <tr>
                {putsTs.map((ts, i) => (
                  <th key={ts} colSpan={columns.length} data-ts={ts} className={slabGroupClass(i, putsTs.length, true)}>
                    {slabRangeLabel(ts, interval)}
                  </th>
                ))}
              </tr>
              <tr>{putsTs.map((ts, i) => columns.map((c, j) => <th key={`${ts}-${c.key}`} className={j === 0 ? slabGroupClass(i, putsTs.length, true) : ""}>{c.label}</th>))}</tr>
            </thead>
            <tbody>
              {filteredSlabStrikes.map((row) => {
                const byTs = new Map(row.put.slabs.map((p) => [p.snapshot_ts, p]));
                const sideClass = row.put.moneyness === "ITM" ? "oc-cell-itm" : row.put.moneyness === "OTM" ? "oc-cell-otm" : "";
                return (
                  <tr key={row.strike_price} className={`${row.strike_price === atmStrike ? "oc-row-atm" : ""} ${String(row.strike_price) === selectedStrike ? "oc-row-selected" : ""} ${sideClass}`} onClick={() => setSelectedStrike(String(row.strike_price))}>
                    {putsTs.map((ts, i) => {
                      const pt = byTs.get(ts);
                      const periodBlank = putBuildupFilter.size > 0 && (pt == null || pt.label == null || !putBuildupFilter.has(pt.label as BuildupCode));
                      if (periodBlank) return columns.map((c, j) => <td key={`${row.strike_price}-${ts}-${c.key}`} className={`num ${j === 0 ? slabGroupClass(i, putsTs.length, true) : ""}`}>—</td>);
                      const band = mncBand("put", pt?.label, row.strike_price, atmByTs.get(ts) ?? null);
                      const ext = putSlabOiExtremes.get(ts);
                      return columns.map((c, j) => <Fragment key={`${row.strike_price}-${ts}-${c.key}`}>{slabCell(pt, c.key, "put", j === 0 ? slabGroupClass(i, putsTs.length, true) : "", band, ext)}</Fragment>);
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      </div>

      {/* Full-featured per-symbol color settings panel */}
      {colorsOpen && (
        <div className="oc-colors-overlay" onClick={() => { setColorsOpen(false); setMncEdit(null); }}>
          <div className="oc-colors-panel" onClick={(e) => e.stopPropagation()}>
            <div className="oc-colors-header">
              <span>{symbol ? `${symbol} — ` : ""}Buildup Colors</span>
              <div style={{ display: "flex", gap: 6 }}>
                {symbol && (
                  <button type="button" className="oc-colors-reset-btn" onClick={() => { void buildupColorStore.resetForSymbol(symbol); void moneynessColorStore.reset(); setMncEdit(null); }}>
                    Reset
                  </button>
                )}
                <button type="button" className="oc-colors-close-btn" onClick={() => { setColorsOpen(false); setMncEdit(null); }}>✕</button>
              </div>
            </div>
            <div className="oc-colors-hint">Click a color swatch to change it. Click M to configure moneyness depth bands for that buildup type.</div>

            <div className="oc-scg">
              <div />
              {COLOR_SIDES.map((s) => <div key={s.key} className="oc-scg-head">{s.label}</div>)}
              {BUILDUP_COLOR_LABELS.map((lbl) => (
                <div key={lbl} style={{ display: "contents" }}>
                  <div className="oc-scg-label">{lbl}</div>
                  {COLOR_SIDES.map((s) => {
                    const cellOn = !!mncColors.cells[s.key]?.[lbl]?.enabled;
                    const isEditing = mncEdit?.side === s.key && mncEdit?.label === lbl;
                    return (
                      <div key={s.key} className="oc-scg-cell">
                        <input
                          type="color"
                          className="oc-scg-color"
                          value={buildupColors[s.key][lbl]}
                          title={`${s.label} ${lbl}`}
                          onChange={(e) => symbol
                            ? void buildupColorStore.setColorForSymbol(symbol, s.key, lbl, e.target.value)
                            : void buildupColorStore.setColor(s.key, lbl, e.target.value)
                          }
                        />
                        <button
                          type="button"
                          className={`oc-scg-mnc ${cellOn ? "oc-scg-mnc-on" : ""} ${isEditing ? "oc-scg-mnc-editing" : ""}`}
                          title={`Moneyness bands for ${s.label} ${lbl}`}
                          onClick={() => setMncEdit(isEditing ? null : { side: s.key, label: lbl })}
                        >M</button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            {mncEdit && mncCell && (
              <div className="oc-mnc-editor">
                <div className="oc-mnc-title">
                  Moneyness · {COLOR_SIDES.find((s) => s.key === mncEdit.side)?.label} {mncEdit.label}
                  <button type="button" className="oc-colors-reset-btn" onClick={() => setMncEdit(null)}>Close</button>
                </div>
                <label className="oc-mnc-row">
                  <input type="checkbox" checked={mncCell.enabled} onChange={(e) => {
                    if (e.target.checked && !mncCell.enabled) {
                      // First enable: seed all colors to the base buildup color so there's a consistent start.
                      const baseColor = buildupColors[mncEdit.side][mncEdit.label];
                      void moneynessColorStore.setCell(mncEdit.side, mncEdit.label, {
                        enabled: true,
                        atm: baseColor,
                        bands: mncCell.bands.map((b) => ({ ...b, color: baseColor })),
                      });
                    } else {
                      void moneynessColorStore.setCell(mncEdit.side, mncEdit.label, { enabled: e.target.checked });
                    }
                  }} />
                  Color by moneyness depth
                </label>
                <label className="oc-mnc-row">
                  ATM color
                  <input type="color" className="oc-scg-color" style={{ width: 36 }} value={mncCell.atm} onChange={(e) => void moneynessColorStore.setCell(mncEdit.side, mncEdit.label, { atm: e.target.value })} />
                </label>
                <div className="oc-colors-hint">Depth = strikes from ATM. Leave "To" blank for "and beyond".</div>
                <div className="oc-mnc-bands">
                  {mncCell.bands.map((b, i) => (
                    <div key={i} className="oc-mnc-band-row">
                      <select value={b.zone} onChange={(e) => updateMncBand(i, { zone: e.target.value as "ITM" | "OTM" })}>
                        <option value="ITM">ITM</option>
                        <option value="OTM">OTM</option>
                      </select>
                      <input type="number" min={1} value={b.from} onChange={(e) => updateMncBand(i, { from: Math.max(1, Number(e.target.value)) })} title="From depth" />
                      <span>–</span>
                      <input type="number" min={1} value={b.to ?? ""} placeholder="∞" onChange={(e) => updateMncBand(i, { to: e.target.value === "" ? null : Number(e.target.value) })} title="To depth" />
                      <input type="color" className="oc-scg-color" style={{ width: 32 }} value={b.color} onChange={(e) => updateMncBand(i, { color: e.target.value })} />
                      <button type="button" className="oc-colors-reset-btn" onClick={() => setMncBands(mncCell.bands.filter((_, j) => j !== i))}>✕</button>
                    </div>
                  ))}
                  <button type="button" className="oc-colors-reset-btn" onClick={() => setMncBands([...mncCell.bands, { zone: "OTM", from: 1, to: 3, color: buildupColors[mncEdit.side][mncEdit.label] }])}>+ Add band</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {capitalOpen && symbol && expiry && (
        <CapitalPanel
          symbol={symbol}
          expiry={expiry}
          day={date}
          intervalMinutes={interval}
          futureExpiry={futExpiry ?? undefined}
          moneynessOptions={moneynessOptions}
          filters={capitalFilters}
          onFiltersChange={setCapitalFilters}
          onClose={() => setCapitalOpen(false)}
          onResult={setCapitalResult}
        />
      )}
    </div>
  );
}
