import { useEffect } from "react";
import { AnalysisWindow } from "./windows/AnalysisWindow/AnalysisWindow";
import { FuturesBoard } from "./windows/FuturesBoard/FuturesBoard";
import { MarketCapital } from "./windows/MarketCapital/MarketCapital";
import { BuildupOiWindow } from "./windows/BuildupOiWindow/BuildupOiWindow";
import type { WindowRecord, WindowSelection } from "./lib/windowManager/WindowManager";
import { liveConnection } from "./state/appSingletons";
import { startBackgroundSync } from "./state/backgroundSync";
import { buildupColorStore } from "./lib/settings/buildupColors";
import { moneynessColorStore } from "./lib/settings/moneynessColors";
import { setPopoutPosition, unregisterPopoutPosition } from "./lib/settings/popoutRegistry";
import "./PopoutApp.css";

// Unique stable ID for this pop-out process — used to register/unregister in localStorage.
const POPOUT_SESSION_ID = `${Date.now()}_${Math.random().toString(36).slice(2)}`;

/**
 * Rendered (instead of the full shell) in a popped-out OS window - see state/popout.ts and
 * main.tsx. Shows ONLY the one window's content, full-size, with its own live connection. Which
 * content and its initial selection come from the `?popout=...` query string.
 */
export function PopoutApp() {
  const params = new URLSearchParams(window.location.search);
  const kind = params.get("popout");

  useEffect(() => {
    void liveConnection.connect();
    startBackgroundSync();
    void buildupColorStore.ensureLoaded();
    void moneynessColorStore.ensureLoaded();
  }, []);

  // Track this window's position/size in localStorage so workspace snapshots can restore it.
  useEffect(() => {
    let cancelled = false;

    async function updatePosition() {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        // Cast through unknown to avoid TS conflict between Tauri's Window class and DOM Window.
        const win = getCurrentWindow() as unknown as {
          outerPosition(): Promise<{ x: number; y: number }>;
          outerSize(): Promise<{ width: number; height: number }>;
          scaleFactor(): Promise<number>;
        };
        const [pos, size, scale] = await Promise.all([win.outerPosition(), win.outerSize(), win.scaleFactor()]);
        if (cancelled) return;
        setPopoutPosition(POPOUT_SESSION_ID, {
          x: Math.round(pos.x / scale),
          y: Math.round(pos.y / scale),
          width: Math.round(size.width / scale),
          height: Math.round(size.height / scale),
        });
      } catch {
        // Not running inside Tauri (e.g. browser preview) — ignore.
      }
    }

    void updatePosition();
    const id = setInterval(() => void updatePosition(), 3000);

    return () => {
      cancelled = true;
      clearInterval(id);
      unregisterPopoutPosition(POPOUT_SESSION_ID);
    };
  }, []);

  if (kind === "futures-board") {
    return <div className="popout-host"><FuturesBoard windowId="popout-futures-board" minimized={false} /></div>;
  }
  if (kind === "market-capital") {
    return <div className="popout-host"><MarketCapital windowId="popout-market-capital" minimized={false} /></div>;
  }

  if (kind === "buildup-oi") {
    return <div className="popout-host"><BuildupOiWindow params={params} popoutRegistrationId={POPOUT_SESSION_ID} /></div>;
  }

  // Parse initial UI settings from workspace snapshot URL params.
  const rawStrikeWindow = params.get("strikeWindow");
  const initialStrikeWindow: number | null | undefined =
    rawStrikeWindow === "null" ? null
    : rawStrikeWindow != null ? (Number(rawStrikeWindow) || 10)
    : undefined;

  const rawCallFilter = params.get("callFilter");
  const initialCallFilter = rawCallFilter ? rawCallFilter.split(",").filter(Boolean) : undefined;

  const rawPutFilter = params.get("putFilter");
  const initialPutFilter = rawPutFilter ? rawPutFilter.split(",").filter(Boolean) : undefined;

  const initialTimeFrom = params.get("timeFrom") ?? undefined;
  const initialTimeTo = params.get("timeTo") ?? undefined;

  const selection: WindowSelection = {
    kind: "chain",
    symbol: params.get("symbol"),
    instrumentId: null,
    expiry: params.get("expiry"),
    futExpiry: params.get("futExpiry"),
    date: params.get("date"),
    interval: Number(params.get("interval")) || 5,
    mode: params.get("mode") === "back" ? "back" : "live",
  };
  const record = {
    id: "popout-chain",
    el: document.createElement("div"),
    state: "normal",
    selection,
    controller: null,
    chipEl: null,
  } as unknown as WindowRecord;

  return (
    <div className="popout-host oc-workspace-host">
      <AnalysisWindow
        windowId="popout-chain"
        record={record}
        onTitleChange={(s) => { document.title = s; }}
        minimized={false}
        popoutRegistrationId={POPOUT_SESSION_ID}
        initialStrikeWindow={initialStrikeWindow}
        initialCallFilter={initialCallFilter}
        initialPutFilter={initialPutFilter}
        initialTimeFrom={initialTimeFrom}
        initialTimeTo={initialTimeTo}
      />
    </div>
  );
}
