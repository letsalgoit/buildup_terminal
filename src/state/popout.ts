/**
 * Feature #3 - pop a window out into a real OS window (its own webview), draggable to another
 * monitor. Opens a new Tauri WebviewWindow that loads the same frontend with a `?popout=...` query,
 * which main.tsx detects to render only that window's content (see PopoutApp). Defensive: a no-op
 * with a warning when not running inside Tauri (e.g. a plain browser preview).
 *
 * Windows are tracked in `openWindows` so that when the main window regains focus,
 * `restoreAllPopouts()` can un-minimize any popout the user accidentally hid.
 */

type WebviewWindowType = import("@tauri-apps/api/webviewWindow").WebviewWindow;
const openWindows = new Set<WebviewWindowType>();

export async function restoreAllPopouts(): Promise<void> {
  const wins = [...openWindows];
  for (const win of wins) {
    try {
      await win.show();
      await win.unminimize();
    } catch {
      openWindows.delete(win);
    }
  }
}

export async function popOutWindow(kind: "chain" | "futures-board" | "market-capital" | "buildup-oi", params: Record<string, string> = {}): Promise<void> {
  const { title, width, height, x, y, ...rest } = params;
  try {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const qs = new URLSearchParams({ popout: kind, ...rest }).toString();
    const label = `popout-${kind}-${Date.now()}`;
    const win = new WebviewWindow(label, {
      url: `index.html?${qs}`,
      title: title ?? kind,
      width: width ? Number(width) : 920,
      height: height ? Number(height) : 560,
      ...(x != null && y != null ? { x: Number(x), y: Number(y) } : {}),
    });
    win.once("tauri://error", (e) => console.error("Pop-out window failed:", e));
    openWindows.add(win);
    win.once("tauri://destroyed", () => openWindows.delete(win));
  } catch (err) {
    console.warn("Pop-out is only available in the desktop app:", err);
  }
}
