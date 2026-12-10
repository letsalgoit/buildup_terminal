import { useEffect, useRef } from "react";
import { WindowManager } from "../../lib/windowManager/WindowManager";
import { mountWindow } from "../../windows/mountWindow";
import { windowActions } from "../../state/windowActions";
import { popOutWindow } from "../../state/popout";
import { Sidebar } from "../Sidebar/Sidebar";
import "../../lib/windowManager/windowManager.css";

const LAYOUT_STORAGE_KEY = "buildup_desktop_layout_v1";

interface WindowActions {
  openSymbol(symbol: string, instrumentId?: number): void;
  openBlank(): void;
}

/**
 * Owns the one WindowManager instance for the app shell (mirrors Buildup_v1's shell.js exactly:
 * one manager, one symbol->window map so re-selecting an already-open symbol focuses/restores it
 * instead of opening a duplicate, layout persisted to localStorage and restored on next launch).
 */
export function DesktopSurface() {
  const desktopRef = useRef<HTMLDivElement>(null);
  const taskbarRef = useRef<HTMLDivElement>(null);
  const managerRef = useRef<WindowManager | null>(null);
  const windowBySymbol = useRef(new Map<string, string>());
  const actionsRef = useRef<WindowActions>({ openSymbol: () => {}, openBlank: () => {} });

  useEffect(() => {
    if (!desktopRef.current || !taskbarRef.current) return;
    const manager = new WindowManager(desktopRef.current, taskbarRef.current, mountWindow);
    managerRef.current = manager;

    function saveLayout() {
      try {
        localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(manager.serialize()));
      } catch {
        // localStorage can throw (quota, private browsing) - layout persistence is a
        // convenience, never something that should crash the shell over.
      }
    }
    function loadLayout(): ReturnType<WindowManager["serialize"]> | null {
      try {
        const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    }

    manager.onChange = saveLayout;

    const onSaveLayoutRequest = () => saveLayout();
    window.addEventListener("buildup:save-layout", onSaveLayoutRequest);

    const originalClose = manager.close.bind(manager);
    manager.close = (id: string) => {
      for (const [sym, wid] of windowBySymbol.current.entries()) if (wid === id) windowBySymbol.current.delete(sym);
      originalClose(id);
    };

    actionsRef.current = {
      // #1 Every new window opens as its own pop-out OS window by default.
      openSymbol(symbol: string) {
        void popOutWindow("chain", { title: symbol || "Chain", symbol: symbol ?? "" });
      },
      openBlank() {
        void popOutWindow("chain", { title: "Chain" });
      },
    };
    // Let window CONTENT (e.g. a Futures Board row) open a symbol's chain through the shell.
    windowActions.openSymbol = (symbol, instrumentId) => actionsRef.current.openSymbol(symbol, instrumentId);

    // Workspace snapshot: all windows are pop-outs; save/restore is handled via popoutRegistry.
    windowActions.serializeWindows = () => [];
    windowActions.restoreWindows = () => {};

    // Restore whatever windows were open before the last refresh, at the exact same
    // position/size/symbol/expiry/date/etc. Falls back to a single default window only on true
    // first launch (nothing saved yet).
    const saved = loadLayout();
    if (saved && saved.length > 0) {
      for (const win of saved) {
        const record = manager.createWindow(win.selection, { left: win.left, top: win.top, width: win.width, height: win.height });
        if (win.selection?.kind === "futures-board") {
          manager.setTitle(record.id, "Futures Board");
        } else if (win.selection?.kind === "market-capital") {
          manager.setTitle(record.id, "Market Capital");
        } else if (win.selection?.symbol) {
          windowBySymbol.current.set(win.selection.symbol, record.id);
          manager.setTitle(record.id, win.selection.symbol);
        }
        if (win.minimized) manager.minimize(record.id);
      }
    } else {
      manager.createWindow();
    }

    const snapshotTimer = setInterval(() => {
      if (!document.body.classList.contains("dw-dragging")) saveLayout();
    }, 3000);
    const onBeforeUnload = () => saveLayout();
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      clearInterval(snapshotTimer);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("buildup:save-layout", onSaveLayoutRequest);
    };
  }, []);

  return (
    <>
      <div id="app-body">
        <Sidebar
          onOpenSymbol={(symbol, instrumentId) => actionsRef.current.openSymbol(symbol, instrumentId)}
          onNewWindow={() => actionsRef.current.openBlank()}
        />
        <main id="desktop" ref={desktopRef}></main>
      </div>
      <footer id="taskbar" ref={taskbarRef}></footer>
    </>
  );
}
