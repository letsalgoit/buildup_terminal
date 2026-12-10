import type { QuoteOut } from "./types";

export type FallbackListener = (quote: QuoteOut) => void;
export type QuotesFetcher = (instrumentIds: number[]) => Promise<QuoteOut[]>;

export interface QuotesFallbackDeps {
  fetchQuotes: QuotesFetcher;
  intervalMs?: number;
  setIntervalFn?: (cb: () => void, ms: number) => unknown;
  clearIntervalFn?: (handle: unknown) => void;
}

/**
 * REST fallback for instruments a window can't currently get live WS coverage for - either the
 * server's WindowSubscriptionManager rejected them (the 1,400 ceiling was already reached by
 * other actively-owned instruments) or the whole WS connection is down/reconnecting. Polls
 * GET /api/quotes (docs/SYNC_CONTRACT.md's "REST fallback" section) at a fixed interval for
 * exactly the union of instruments currently needing it - never the full universe, and never
 * while an instrument has live WS coverage (checked by the caller before calling watch()).
 *
 * Ref-counted by window, mirroring LiveConnection's own windowSubscriptions/windowCallbacks
 * design for the same reason: closing one window's fallback interest must not silently drop
 * another window's still-needed fallback polling for a shared instrument.
 */
export class QuotesFallbackManager {
  private readonly neededByWindow = new Map<string, Set<number>>();
  private readonly listenersByWindow = new Map<string, Map<number, FallbackListener>>();
  private pollTimer: unknown = null;

  constructor(private readonly deps: QuotesFallbackDeps) {}

  /** Start (or continue) fallback polling for these instrument_ids on behalf of `windowId`. */
  watch(windowId: string, instrumentIds: number[], onQuote: FallbackListener): void {
    let ids = this.neededByWindow.get(windowId);
    if (!ids) {
      ids = new Set();
      this.neededByWindow.set(windowId, ids);
    }
    let listeners = this.listenersByWindow.get(windowId);
    if (!listeners) {
      listeners = new Map();
      this.listenersByWindow.set(windowId, listeners);
    }
    for (const id of instrumentIds) {
      ids.add(id);
      listeners.set(id, onQuote);
    }
    this.ensurePolling();
  }

  /** Stop fallback polling for these instrument_ids on behalf of `windowId` specifically - an
   * instrument still watched by another window keeps being polled. */
  unwatch(windowId: string, instrumentIds: number[]): void {
    const ids = this.neededByWindow.get(windowId);
    const listeners = this.listenersByWindow.get(windowId);
    if (!ids) return;
    for (const id of instrumentIds) {
      ids.delete(id);
      listeners?.delete(id);
    }
    this.maybeStopPolling();
  }

  closeWindow(windowId: string): void {
    this.neededByWindow.delete(windowId);
    this.listenersByWindow.delete(windowId);
    this.maybeStopPolling();
  }

  /** Every instrument_id currently needing fallback, across all windows, deduplicated - exactly
   * what gets sent in the next GET /api/quotes request. */
  allNeededInstrumentIds(): number[] {
    const union = new Set<number>();
    for (const ids of this.neededByWindow.values()) for (const id of ids) union.add(id);
    return [...union];
  }

  /** Sets up the recurring poll interval if not already running. Deliberately does NOT fire an
   * immediate poll itself - callers that want a fast first fetch (rather than waiting a full
   * `intervalMs`) call `pollOnce()` explicitly right after `watch()`. Keeping this side-effect
   * out of `watch()` makes polling behavior deterministic: `watch()` always does exactly one
   * thing (register interest), never a variable number of implicit fetches depending on whether
   * polling happened to already be running. */
  private ensurePolling(): void {
    if (this.pollTimer !== null) return;
    const intervalMs = this.deps.intervalMs ?? 5000;
    const setIntervalFn = this.deps.setIntervalFn ?? ((cb, ms) => setInterval(cb, ms));
    this.pollTimer = setIntervalFn(() => void this.pollOnce(), intervalMs);
  }

  private maybeStopPolling(): void {
    if (this.allNeededInstrumentIds().length > 0) return;
    if (this.pollTimer === null) return;
    const clearIntervalFn = this.deps.clearIntervalFn ?? ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>));
    clearIntervalFn(this.pollTimer);
    this.pollTimer = null;
  }

  async pollOnce(): Promise<void> {
    const ids = this.allNeededInstrumentIds();
    if (ids.length === 0) return;
    const quotes = await this.deps.fetchQuotes(ids);
    for (const quote of quotes) {
      for (const listeners of this.listenersByWindow.values()) {
        const cb = listeners.get(quote.instrument_id);
        if (cb) cb(quote);
      }
    }
  }

  dispose(): void {
    if (this.pollTimer !== null) {
      const clearIntervalFn = this.deps.clearIntervalFn ?? ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>));
      clearIntervalFn(this.pollTimer);
      this.pollTimer = null;
    }
    this.neededByWindow.clear();
    this.listenersByWindow.clear();
  }
}
