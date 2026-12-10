import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRIORITY_MARKET_WATCH, PRIORITY_OPTION_CHAIN } from "../lib/live/priorities";
import { LiveConnection } from "../lib/live/liveConnection";
import type { WebSocketLike } from "../lib/live/types";
import { WS_OPEN } from "../lib/live/types";
import { QuotesFallbackManager } from "../lib/api/quotesFallback";

class FakeSocket implements WebSocketLike {
  static instances: FakeSocket[] = [];
  readyState = WS_OPEN;
  onopen: WebSocketLike["onopen"] = null;
  onmessage: WebSocketLike["onmessage"] = null;
  onclose: WebSocketLike["onclose"] = null;
  onerror: WebSocketLike["onerror"] = null;
  sent: unknown[] = [];
  constructor() {
    FakeSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.onopen?.call(this, {});
  }
  emit(msg: unknown) {
    this.onmessage?.call(this, { data: JSON.stringify(msg) });
  }
}

let testLiveConnection: LiveConnection;
let testFallbackManager: QuotesFallbackManager;

vi.mock("../state/appSingletons", () => ({
  get liveConnection() {
    return testLiveConnection;
  },
  get quotesFallbackManager() {
    return testFallbackManager;
  },
}));

// Imported AFTER the mock is registered so the hook module resolves the mocked singletons.
const { useLiveSubscription } = await import("./useLiveSubscription");
const { useWindowLifecycle } = await import("./useWindowLifecycle");

describe("useLiveSubscription + useWindowLifecycle - multi-window ownership at the React layer", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    testLiveConnection = new LiveConnection({ wsFactory: () => new FakeSocket(), resolveUrl: () => "ws://test" });
    testFallbackManager = new QuotesFallbackManager({ fetchQuotes: async () => [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("subscribing via the hook reaches the live connection and replays cached ticks to a second window", async () => {
    await testLiveConnection.connect();
    FakeSocket.instances[0].open();

    const w1Ticks: unknown[] = [];
    renderHook(() => useLiveSubscription("w1", [100], PRIORITY_MARKET_WATCH, (t) => w1Ticks.push(t)));

    act(() => {
      FakeSocket.instances[0].emit({ type: "ticks", data: [{ instrument_id: 100, ltp: 55, oi: 10, connection_state: "connected" }] });
    });
    expect(w1Ticks).toHaveLength(1);

    // A second panel opening on the same instrument sees the cached value immediately.
    const w2Ticks: unknown[] = [];
    renderHook(() => useLiveSubscription("w2", [100], PRIORITY_OPTION_CHAIN, (t) => w2Ticks.push(t)));
    expect(w2Ticks).toHaveLength(1);
  });

  it("unmounting one panel's subscription does not affect a co-subscribed panel's live updates", async () => {
    await testLiveConnection.connect();
    FakeSocket.instances[0].open();

    const w1Ticks: unknown[] = [];
    const w2Ticks: unknown[] = [];
    const hook1 = renderHook(() => useLiveSubscription("w1", [7], PRIORITY_MARKET_WATCH, (t) => w1Ticks.push(t)));
    renderHook(() => useLiveSubscription("w2", [7], PRIORITY_MARKET_WATCH, (t) => w2Ticks.push(t)));

    hook1.unmount();

    act(() => {
      FakeSocket.instances[0].emit({ type: "ticks", data: [{ instrument_id: 7, ltp: 1, oi: 1, connection_state: "connected" }] });
    });
    expect(w1Ticks).toHaveLength(0);
    expect(w2Ticks).toHaveLength(1);
  });

  it("useWindowLifecycle's unmount calls closeWindow, releasing every instrument the panel held", async () => {
    await testLiveConnection.connect();
    FakeSocket.instances[0].open();

    function Panel() {
      useLiveSubscription("w1", [1, 2], PRIORITY_MARKET_WATCH, () => {});
      useWindowLifecycle("w1");
      return null;
    }
    const { unmount } = renderHook(() => Panel());
    expect(testLiveConnection.windowInstrumentIds("w1")).toEqual([1, 2]);

    unmount();
    expect(testLiveConnection.windowInstrumentIds("w1")).toEqual([]);
  });

  it("changing the watched instrument set re-subscribes to the new set and drops the old one", async () => {
    await testLiveConnection.connect();
    FakeSocket.instances[0].open();

    const { rerender } = renderHook(({ ids }: { ids: number[] }) => useLiveSubscription("w1", ids, PRIORITY_MARKET_WATCH, () => {}), {
      initialProps: { ids: [1, 2] },
    });
    expect(testLiveConnection.windowInstrumentIds("w1").sort()).toEqual([1, 2]);

    rerender({ ids: [2, 3] });
    expect(testLiveConnection.windowInstrumentIds("w1").sort()).toEqual([2, 3]);
  });
});
