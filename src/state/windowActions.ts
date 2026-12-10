import type { WindowSnapshotEntry } from "../lib/settings/workspaceSnapshots";

/**
 * Tiny shared bridge so window CONTENT (rendered by React inside the imperative WindowManager) can
 * ask the shell to open another window - e.g. the Futures Board opening a symbol's option chain on
 * row click. DesktopSurface populates these; windows call them. Kept as a module singleton rather
 * than prop-drilling through the imperative manager (which only hands content a record + title cb).
 */
export const windowActions: {
  openSymbol: (symbol: string, instrumentId?: number) => void;
  serializeWindows: () => WindowSnapshotEntry[];
  restoreWindows: (windows: WindowSnapshotEntry[]) => void;
} = {
  openSymbol: () => {},
  serializeWindows: () => [],
  restoreWindows: () => {},
};
