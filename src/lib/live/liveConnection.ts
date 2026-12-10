import { PRIORITY_OTHER, type SubscriptionPriority } from "./priorities";
import type { ConnectionState, LiveTick, ServerMessage, WebSocketLike } from "./types";
import { WS_OPEN } from "./types";

const RECONNECT_BASE_MS = 500;
const RECONNECT_CAP_MS = 10_000;
// Staleness watchdog: a WebSocket can go "half-open" (TCP silently dead after a network change or
// sleep) and never fire onclose, so the socket looks connected while data has stopped. If we're
// connected, actively subscribed, and have heard nothing for this long, force a reconnect.
const STALE_MS = 30_000;
const WATCHDOG_CHECK_MS = 5_000;

export type StateListener = (state: ConnectionState) => void;
export type RejectedListener = (windowId: string, rejectedInstrumentIds: number[]) => void;
export type TickListener = (tick: LiveTick) => void;
export type WebSocketFactory = (url: string) => WebSocketLike;

export interface LiveConnectionDeps {
  wsFactory: WebSocketFactory;
  /** Resolves the full `wss://host/ws/live?token=...` URL at connect time (not cached earlier)
   * so a token/host change picked up from settings applies on the very next (re)connect. */
  resolveUrl: () => Promise<string> | string;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}

/**
 * One shared WebSocket connection for the entire app shell (per docs/API_CONTRACT.md: "One
 * shared channel per connected desktop client, not per window"). Every logical window (a Market
 * Watch / Futures / Option Chain panel - see src/components/WindowManager) subscribes/
 * unsubscribes through this singleton; it owns the actual socket and reconnect logic, and fans
 * incoming ticks out to whichever windows currently care about a given instrument_id.
 *
 * Ported logic-for-logic from Buildup_v1's desktop/ui/js/live.js (confirmed via direct reading
 * of that file this session) - including its central design decision: keep exactly one thing
 * besides live dispatch, the LAST tick seen per instrument_id (`_lastTick`), so a BRAND-NEW
 * subscriber (e.g. opening an Option Chain window for a symbol Market Watch already has live)
 * sees the current value immediately instead of waiting for the next broadcast. v1's own history
 * confirms this was a real, user-reported bug before `_lastTick` existed - "Market Watch updates
 * but a freshly-opened window for the same instrument stays stale for minutes" - both were
 * receiving WS correctly, the new window just had no way to ask "what's already known".
 */
export class LiveConnection {
  private ws: WebSocketLike | null = null;
  private state: ConnectionState = "disconnected";
  private reconnectAttempt = 0;
  private reconnectTimer: unknown = null;
  private lastMessageAt = 0;
  private watchdogTimer: unknown = null;

  private readonly stateListeners = new Set<StateListener>();
  private readonly rejectedListeners = new Set<RejectedListener>();

  /** instrument_id -> Set<callback> - every currently-registered listener across all windows. */
  private readonly tickListeners = new Map<number, Set<TickListener>>();
  /** instrument_id -> last tick seen for it, regardless of who's currently listening. */
  private readonly lastTick = new Map<number, LiveTick>();
  /** window_id -> Set<instrument_id> currently held by that window. */
  private readonly windowSubscriptions = new Map<string, Set<number>>();
  /** window_id -> priority it last subscribed at - remembered so a reconnect's resubscribe
   * carries the same priority the server originally admitted it under. */
  private readonly windowPriority = new Map<string, SubscriptionPriority>();
  /** window_id -> Map<instrument_id, callback> - which SPECIFIC callback THIS window registered
   * per instrument, so closeWindow() removes exactly that callback and nothing else. Without
   * this per-window bookkeeping, closing window A while window B shares an instrument with it
   * would silently kill B's live updates too, even though B never asked to stop listening -
   * exactly the confirmed real bug v1's own live.js docstring records. */
  private readonly windowCallbacks = new Map<string, Map<number, TickListener>>();

  constructor(private readonly deps: LiveConnectionDeps) {}

  get connectionState(): ConnectionState {
    return this.state;
  }

  onStateChange(cb: StateListener): () => void {
    this.stateListeners.add(cb);
    return () => this.stateListeners.delete(cb);
  }

  /** Fired when the server's subscribe_result reports instrument_ids it could NOT admit (the
   * 1,400 ceiling was already reached by other actively-owned instruments) - callers use this to
   * start REST-fallback polling for exactly those instruments (see lib/api/quotesFallback.ts). */
  onRejected(cb: RejectedListener): () => void {
    this.rejectedListeners.add(cb);
    return () => this.rejectedListeners.delete(cb);
  }

  async connect(): Promise<void> {
    // Guard on STATE, not on this.ws: between the setState("connecting") below and the
    // wsFactory() call (which awaits resolveUrl first), this.ws is still null, so the old
    // `this.ws && ...` guard would let a second concurrent connect() call through and create
    // a duplicate socket.
    if (this.state === "connecting" || this.state === "connected") return;
    this.setState(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");

    let url: string;
    try {
      url = await this.deps.resolveUrl();
    } catch {
      this.scheduleReconnect();
      return;
    }

    const socket = this.deps.wsFactory(url);
    this.ws = socket;

    socket.onopen = () => {
      this.reconnectAttempt = 0;
      this.lastMessageAt = Date.now();
      this.setState("connected");
      this.startWatchdog();
      // Re-send every window's current subscription set - a fresh connection has no memory of
      // what was subscribed before it dropped (the server's WindowSubscriptionManager releases
      // on disconnect, see backend/app/api/live.py), so the client must re-declare its interest
      // rather than assuming the server remembers.
      for (const [windowId, ids] of this.windowSubscriptions.entries()) {
        if (ids.size > 0) {
          this.send({
            action: "subscribe",
            window_id: windowId,
            instrument_ids: [...ids],
            priority: this.windowPriority.get(windowId) ?? PRIORITY_OTHER,
          });
        }
      }
    };

    socket.onmessage = (event) => {
      this.lastMessageAt = Date.now();
      let msg: ServerMessage;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      this.handleMessage(msg);
    };

    socket.onclose = () => this.scheduleReconnect();
    socket.onerror = () => {
      /* onclose fires right after in every WebSocket implementation we target - reconnect
       * scheduling happens there, not here, to avoid a double-scheduled reconnect. */
    };
  }

  private handleMessage(msg: ServerMessage): void {
    if (msg.type === "ticks") {
      for (const tick of msg.data) {
        this.lastTick.set(tick.instrument_id, tick);
        const listeners = this.tickListeners.get(tick.instrument_id);
        if (listeners) for (const cb of listeners) cb(tick);
      }
    } else if (msg.type === "subscribe_result") {
      if (msg.rejected.length > 0) {
        for (const cb of this.rejectedListeners) cb(msg.window_id, msg.rejected);
      }
    }
  }

  /** Self-rescheduling staleness check. Uses deps.setTimeoutFn so tests drive it deterministically;
   * in production it's a real timer. Only force-reconnects when connected, actively subscribed, and
   * silent past STALE_MS - never while idle (no subscriptions) or already reconnecting. */
  private startWatchdog(): void {
    if (this.watchdogTimer !== null) return;
    const setTimeoutFn = this.deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    const tick = () => {
      this.watchdogTimer = null;
      if (this.state === "connected" && this.tickListeners.size > 0 && Date.now() - this.lastMessageAt > STALE_MS) {
        // Half-open/dead socket: drop it and let onclose -> scheduleReconnect re-establish and
        // re-subscribe every window's current set (see socket.onopen).
        try {
          this.ws?.close();
        } catch {
          /* ignore - scheduleReconnect still runs below */
        }
        this.scheduleReconnect();
        return; // watchdog restarts on the next successful onopen
      }
      this.watchdogTimer = setTimeoutFn(tick, WATCHDOG_CHECK_MS);
    };
    this.watchdogTimer = setTimeoutFn(tick, WATCHDOG_CHECK_MS);
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer !== null) {
      const clearTimeoutFn = this.deps.clearTimeoutFn ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
      clearTimeoutFn(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.setState("reconnecting");
    const delay = Math.min(RECONNECT_CAP_MS, RECONNECT_BASE_MS * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;
    const setTimeoutFn = this.deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.reconnectTimer = setTimeoutFn(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private setState(state: ConnectionState): void {
    if (state === this.state) return;
    this.state = state;
    for (const cb of this.stateListeners) cb(state);
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WS_OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
    // If not open, the reconnect handshake (onopen) re-declares full subscription state for
    // every window - no need to queue this individual message.
  }

  /**
   * Subscribe `windowId` to `instrumentIds`. Multiple windows subscribing to the same instrument
   * share one underlying server-side reference (backend/app/engine/subscriptions.py's
   * WindowSubscriptionManager ref-counts by instrument_id) - this call is what the server's
   * dedup counts against, so opening more windows on an already-shown symbol never creates a new
   * Upstox-level subscription.
   *
   * `priority` governs which brand-new instruments win available headroom if the server's
   * 1,400 ceiling is contended - defaults to PRIORITY_OTHER so callers that don't care don't
   * need to think about it.
   */
  subscribe(windowId: string, instrumentIds: number[], onTick: TickListener, priority: SubscriptionPriority = PRIORITY_OTHER): void {
    let set = this.windowSubscriptions.get(windowId);
    if (!set) {
      set = new Set();
      this.windowSubscriptions.set(windowId, set);
    }
    this.windowPriority.set(windowId, priority);
    let callbacks = this.windowCallbacks.get(windowId);
    if (!callbacks) {
      callbacks = new Map();
      this.windowCallbacks.set(windowId, callbacks);
    }

    const newIds = instrumentIds.filter((id) => !set!.has(id));
    for (const id of instrumentIds) {
      set.add(id);
      let listeners = this.tickListeners.get(id);
      if (!listeners) {
        listeners = new Set();
        this.tickListeners.set(id, listeners);
      }
      listeners.add(onTick);
      callbacks.set(id, onTick);

      // Immediately replay the last known value for this instrument, if cached - a brand-new
      // subscriber must not wait for the next broadcast to see what's already known. Purely a
      // client-side replay; does not require the server round-trip below to complete first.
      const cached = this.lastTick.get(id);
      if (cached) onTick(cached);
    }

    if (newIds.length > 0) {
      this.send({ action: "subscribe", window_id: windowId, instrument_ids: newIds, priority });
    }
  }

  unsubscribe(windowId: string, instrumentIds: number[], onTick?: TickListener): void {
    const set = this.windowSubscriptions.get(windowId);
    if (!set) return;
    const callbacks = this.windowCallbacks.get(windowId);
    for (const id of instrumentIds) {
      set.delete(id);
      callbacks?.delete(id);
      const listeners = this.tickListeners.get(id);
      const cb = onTick ?? callbacks?.get(id);
      if (listeners && cb) {
        listeners.delete(cb);
        if (listeners.size === 0) this.tickListeners.delete(id);
      }
    }
    if (instrumentIds.length > 0) {
      this.send({ action: "unsubscribe", window_id: windowId, instrument_ids: instrumentIds });
    }
  }

  /** Releases everything a window holds - not merely minimizing/hiding it. Removes ONLY this
   * window's own callback per instrument; a shared instrument still held by another window keeps
   * that other window's listener intact. */
  closeWindow(windowId: string): void {
    const set = this.windowSubscriptions.get(windowId);
    const callbacks = this.windowCallbacks.get(windowId);
    if (set) {
      for (const id of set) {
        const listeners = this.tickListeners.get(id);
        const ownCallback = callbacks?.get(id);
        if (listeners && ownCallback) {
          listeners.delete(ownCallback);
          if (listeners.size === 0) this.tickListeners.delete(id);
        }
      }
    }
    this.windowSubscriptions.delete(windowId);
    this.windowPriority.delete(windowId);
    this.windowCallbacks.delete(windowId);
    this.send({ action: "close_window", window_id: windowId });
  }

  /** Cached last-known tick, if any - used by callers that want a synchronous initial read
   * without waiting for subscribe()'s replay callback (e.g. sorting a table on first render). */
  getLastTick(instrumentId: number): LiveTick | undefined {
    return this.lastTick.get(instrumentId);
  }

  /** Test/diagnostic only - the set of instrument_ids a given window currently holds. */
  windowInstrumentIds(windowId: string): number[] {
    return [...(this.windowSubscriptions.get(windowId) ?? [])];
  }

  disconnect(): void {
    this.stopWatchdog();
    if (this.reconnectTimer !== null) {
      const clearTimeoutFn = this.deps.clearTimeoutFn ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
      clearTimeoutFn(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.setState("disconnected");
  }
}
