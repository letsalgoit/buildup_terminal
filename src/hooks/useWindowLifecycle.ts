import { useEffect } from "react";
import { liveConnection, quotesFallbackManager } from "../state/appSingletons";

/**
 * Releases EVERYTHING a panel holds (live WS subscriptions + REST-fallback watches) when the
 * panel itself is closed/unmounted - not merely when its instrument list changes (see
 * useLiveSubscription for that finer-grained case). This is the client-side half of "closing one
 * window must not remove listeners required by another window": it calls closeWindow exactly
 * once, for exactly this window's own id, on unmount only.
 */
export function useWindowLifecycle(windowId: string): void {
  useEffect(() => {
    return () => {
      liveConnection.closeWindow(windowId);
      quotesFallbackManager.closeWindow(windowId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowId]);
}
