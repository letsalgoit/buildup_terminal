import { createRoot, type Root } from "react-dom/client";
import type { ContentFactory, WindowContentController } from "../lib/windowManager/WindowManager";
import { AnalysisWindow } from "./AnalysisWindow/AnalysisWindow";
import { FuturesBoard } from "./FuturesBoard/FuturesBoard";
import { MarketCapital } from "./MarketCapital/MarketCapital";

/**
 * Single content factory the WindowManager uses for every window; it dispatches on
 * record.selection.kind so one manager can host both the option-chain analysis window and the
 * dedicated live futures board. Mirrors mountAnalysisWindow's React-root bridging (minimized passed
 * as a prop, not via a racy ref into a freshly-mounted component).
 */
export const mountWindow: ContentFactory = (record, { onTitleChange }): WindowContentController => {
  const kind = record.selection.kind;
  const el = document.createElement("div");
  el.className = kind === "chain" ? "dw-content oc-workspace-host" : "dw-content";
  let root: Root | null = null;
  let minimized = false;

  function paint() {
    if (!root) root = createRoot(el);
    root.render(
      kind === "futures-board" ? (
        <FuturesBoard windowId={record.id} minimized={minimized} />
      ) : kind === "market-capital" ? (
        <MarketCapital windowId={record.id} minimized={minimized} />
      ) : (
        <AnalysisWindow windowId={record.id} record={record} onTitleChange={onTitleChange} minimized={minimized} />
      ),
    );
  }

  return {
    el,
    render: () => paint(),
    onMinimize: () => {
      minimized = true;
      paint();
    },
    onRestore: () => {
      minimized = false;
      paint();
    },
    destroy: () => {
      root?.unmount();
      root = null;
    },
  };
};
