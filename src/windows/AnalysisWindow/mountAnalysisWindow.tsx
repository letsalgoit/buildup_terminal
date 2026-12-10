import { createRoot, type Root } from "react-dom/client";
import type { ContentFactory, WindowContentController } from "../../lib/windowManager/WindowManager";
import { AnalysisWindow } from "./AnalysisWindow";

/**
 * Bridges the imperative WindowManager (see lib/windowManager/WindowManager.ts, a near-verbatim
 * port of Buildup_v1's own windowManager.js) to a React-rendered window content. Deliberately
 * does NOT rely on a ref to reach into the mounted component for onMinimize/onRestore (React 18's
 * createRoot().render() is not guaranteed synchronous, which would make ref-based access to a
 * freshly-mounted component racy) - instead `minimized` is passed as a normal prop, and
 * onMinimize/onRestore just re-render with the new value. AnalysisWindow reacts to `minimized`
 * itself (passing an empty instrument list to useLiveSubscription unsubscribes everything, and
 * the auto-refresh timer pauses) - exactly windowManager.js's "minimized windows cost nothing"
 * principle, achieved without any imperative method call needing to race React's own commit.
 */
export const mountAnalysisWindow: ContentFactory = (record, { onTitleChange }): WindowContentController => {
  const el = document.createElement("div");
  el.className = "dw-content oc-workspace-host";
  let root: Root | null = null;
  let minimized = false;

  function paint() {
    if (!root) root = createRoot(el);
    root.render(<AnalysisWindow windowId={record.id} record={record} onTitleChange={onTitleChange} minimized={minimized} />);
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
