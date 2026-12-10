import { useEffect, useRef } from "react";
import type { SubscriptionPriority } from "../lib/live/priorities";
import { PRIORITY_OTHER } from "../lib/live/priorities";
import type { LiveTick } from "../lib/live/types";
import { liveConnection, quotesFallbackManager } from "../state/appSingletons";

/**
 * Subscribes `windowId` to `instrumentIds` for the lifetime of this effect, replaying any
 * already-cached tick synchronously (via LiveConnection.subscribe's own replay - see
 * lib/live/liveConnection.ts) and re-subscribing whenever the instrument set changes. Also wires
 * the REST-fallback path (docs/SYNC_CONTRACT.md): an instrument the server's
 * WindowSubscriptionManager rejects, or ANY instrument while the WS connection itself is down,
 * falls back to polling GET /api/quotes rather than sitting stale.
 *
 * Does NOT call closeWindow - see useWindowLifecycle for the "panel closed entirely" case. This
 * hook only ever unsubscribes the specific instrument_ids it itself subscribed, so unrelated
 * windows sharing an instrument are never affected by this window's changes.
 */
export function useLiveSubscription(windowId: string, instrumentIds: number[], priority: SubscriptionPriority = PRIORITY_OTHER, onTick: (tick: LiveTick) => void): void {
  const onTickRef = useRef(onTick);
  onTickRef.current = onTick;

  const idsKey = [...instrumentIds].sort((a, b) => a - b).join(",");

  useEffect(() => {
    if (instrumentIds.length === 0) return;
    const handleTick = (tick: LiveTick) => onTickRef.current(tick);

    liveConnection.subscribe(windowId, instrumentIds, handleTick, priority);

    const offRejected = liveConnection.onRejected((rejectedWindowId, rejectedIds) => {
      if (rejectedWindowId !== windowId) return;
      quotesFallbackManager.watch(windowId, rejectedIds, (quote) =>
        onTickRef.current({ instrument_id: quote.instrument_id, ltp: quote.ltp, oi: quote.oi, connection_state: quote.connection_state }),
      );
      void quotesFallbackManager.pollOnce();
    });

    const offState = liveConnection.onStateChange((state) => {
      if (state !== "connected") {
        // Nothing is flowing over WS right now - fall back for every instrument this window
        // currently holds, not just the ones the server previously rejected.
        quotesFallbackManager.watch(windowId, instrumentIds, (quote) =>
          onTickRef.current({ instrument_id: quote.instrument_id, ltp: quote.ltp, oi: quote.oi, connection_state: quote.connection_state }),
        );
        void quotesFallbackManager.pollOnce();
      } else {
        // Reconnected: the client re-declares full subscription state (LiveConnection's own
        // onopen handler) and the server will emit a fresh subscribe_result shortly - stop
        // fallback polling now and let a genuine still-rejected instrument re-trigger it via
        // onRejected above, rather than polling stale state indefinitely.
        quotesFallbackManager.unwatch(windowId, instrumentIds);
      }
    });

    return () => {
      offRejected();
      offState();
      liveConnection.unsubscribe(windowId, instrumentIds, handleTick);
      quotesFallbackManager.unwatch(windowId, instrumentIds);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowId, idsKey, priority]);
}
