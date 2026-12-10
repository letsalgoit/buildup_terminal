import { beforeEach, describe, expect, it, vi } from "vitest";
import { PRIORITY_MARKET_WATCH, PRIORITY_OPTION_CHAIN } from "./priorities";
import { LiveConnection } from "./liveConnection";
import type { WebSocketLike } from "./types";
import { WS_OPEN } from "./types";

class FakeSocket implements WebSocketLike {
  static instances: FakeSocket[] = [];
  readyState = WS_OPEN;
  onopen: WebSocketLike["onopen"] = null;
  onmessage: WebSocketLike["onmessage"] = null;
  onclose: WebSocketLike["onclose"] = null;
  onerror: WebSocketLike["onerror"] = null;
  sent: unknown[] = [];

  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }

  close(): void {
    this.readyState = 3;
  }

  open(): void {
    this.onopen?.call(this, {});
  }

  emit(msg: unknown): void {
    this.onmessage?.call(this, { data: JSON.stringify(msg) });
  }

  fireClose(): void {
    this.readyState = 3;
    this.onclose?.call(this, {});
  }
}

function makeConnection() {
  FakeSocket.instances = [];
  const timers: Array<() => void> = [];
  const conn = new LiveConnection({
    wsFactory: (url) => new FakeSocket(url),
    resolveUrl: () => "ws://test/ws/live?token=t",
    setTimeoutFn: (cb) => {
      timers.push(cb);
      return timers.length;
    },
    clearTimeoutFn: () => {},
  });
  return { conn, fireTimers: () => timers.splice(0).forEach((cb) => cb()) };
}

describe("LiveConnection - shared client-side live cache", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });

  it("a brand-new subscriber immediately receives the last cached tick, not just future ones", async () => {
    const { conn } = makeConnection();
    await conn.connect();
    const sock = FakeSocket.instances[0];
    sock.open();

    const firstWindowTicks: unknown[] = [];
    conn.subscribe("w1", [42], (t) => firstWindowTicks.push(t));
    sock.emit({ type: "ticks", data: [{ instrument_id: 42, ltp: 101.5, oi: 1000, connection_state: "connected" }] });
    expect(firstWindowTicks).toHaveLength(1);

    // A brand-new window subscribing to the SAME instrument must see the cached value
    // immediately - this is the exact bug docs/API_CONTRACT.md's design note calls out.
    const secondWindowTicks: unknown[] = [];
    conn.subscribe("w2", [42], (t) => secondWindowTicks.push(t));
    expect(secondWindowTicks).toHaveLength(1);
    expect(secondWindowTicks[0]).toMatchObject({ instrument_id: 42, ltp: 101.5 });
  });

  it("a second window's subscribe request reaches the server even for an instrument another window already holds - server-side refcounting (not client suppression) is what prevents a duplicate Upstox subscription", async () => {
    const { conn } = makeConnection();
    await conn.connect();
    const sock = FakeSocket.instances[0];
    sock.open();
    sock.sent = [];

    conn.subscribe("w1", [1, 2], () => {}, PRIORITY_MARKET_WATCH);
    conn.subscribe("w2", [2, 3], () => {}, PRIORITY_OPTION_CHAIN);

    // Matches Buildup_v1's own live.js: the client's `newIds` filter is per-window (has THIS
    // window already asked for it), not a global cross-window dedup - backend/app/engine/
    // subscriptions.py::WindowSubscriptionManager.subscribe() is what actually ref-counts and
    // guarantees no duplicate engine-level subscription, regardless of what the client sends.
    const secondSubscribeMsg = sock.sent.find((m: any) => m.window_id === "w2");
    expect((secondSubscribeMsg as any).instrument_ids).toEqual([2, 3]);
  });

  it("does not resend a subscribe message for an instrument the SAME window already holds", async () => {
    const { conn } = makeConnection();
    await conn.connect();
    const sock = FakeSocket.instances[0];
    sock.open();
    sock.sent = [];

    conn.subscribe("w1", [1, 2], () => {});
    sock.sent = [];
    conn.subscribe("w1", [2, 3], () => {}); // 2 repeated, 3 new

    const msg = sock.sent.find((m: any) => m.action === "subscribe");
    expect((msg as any).instrument_ids).toEqual([3]);
  });

  it("closing one window does not remove another window's listener for a shared instrument", async () => {
    const { conn } = makeConnection();
    await conn.connect();
    const sock = FakeSocket.instances[0];
    sock.open();

    const w1Ticks: unknown[] = [];
    const w2Ticks: unknown[] = [];
    conn.subscribe("w1", [7], (t) => w1Ticks.push(t));
    conn.subscribe("w2", [7], (t) => w2Ticks.push(t));

    conn.closeWindow("w1");
    sock.emit({ type: "ticks", data: [{ instrument_id: 7, ltp: 50, oi: 10, connection_state: "connected" }] });

    expect(w1Ticks).toHaveLength(0); // w1's listener was removed
    expect(w2Ticks).toHaveLength(1); // w2's listener survives - the confirmed real v1 bug
  });

  it("unsubscribe removes only the specified instruments for that window", async () => {
    const { conn } = makeConnection();
    await conn.connect();
    const sock = FakeSocket.instances[0];
    sock.open();

    const ticks: unknown[] = [];
    const cb = (t: unknown) => ticks.push(t);
    conn.subscribe("w1", [1, 2], cb);
    conn.unsubscribe("w1", [1], cb);

    sock.emit({
      type: "ticks",
      data: [
        { instrument_id: 1, ltp: 1, oi: 1, connection_state: "connected" },
        { instrument_id: 2, ltp: 2, oi: 2, connection_state: "connected" },
      ],
    });
    expect(ticks).toHaveLength(1);
    expect((ticks[0] as any).instrument_id).toBe(2);
  });

  it("reconnect re-declares every window's current subscription set", async () => {
    const { conn, fireTimers } = makeConnection();
    await conn.connect();
    const sock1 = FakeSocket.instances[0];
    sock1.open();
    conn.subscribe("w1", [10, 11], () => {}, PRIORITY_MARKET_WATCH);
    conn.subscribe("w2", [12], () => {}, PRIORITY_OPTION_CHAIN);

    sock1.fireClose();
    fireTimers(); // fires the scheduled reconnect -> connect() again
    await Promise.resolve();
    await Promise.resolve();

    const sock2 = FakeSocket.instances[1];
    expect(sock2).toBeDefined();
    sock2.open();

    const w1Resubscribe = sock2.sent.find((m: any) => m.window_id === "w1") as any;
    const w2Resubscribe = sock2.sent.find((m: any) => m.window_id === "w2") as any;
    expect(new Set(w1Resubscribe.instrument_ids)).toEqual(new Set([10, 11]));
    expect(w2Resubscribe.instrument_ids).toEqual([12]);
  });

  it("watchdog forces a reconnect when a subscribed socket goes silent (half-open)", async () => {
    let now = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const { conn, fireTimers } = makeConnection();
      await conn.connect();
      const sock1 = FakeSocket.instances[0];
      sock1.open();
      conn.subscribe("w1", [1], () => {}, PRIORITY_MARKET_WATCH);

      // Fresh: a watchdog tick while messages are recent must NOT reconnect.
      fireTimers();
      await Promise.resolve();
      expect(FakeSocket.instances.length).toBe(1);

      // Silence past the stale threshold -> watchdog drops the dead socket and reconnects.
      now += 31_000;
      fireTimers(); // watchdog: stale -> close + scheduleReconnect
      fireTimers(); // reconnect -> connect()
      await Promise.resolve();
      await Promise.resolve();
      expect(FakeSocket.instances.length).toBe(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("watchdog does not reconnect when there are no active subscriptions (idle)", async () => {
    let now = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const { conn, fireTimers } = makeConnection();
      await conn.connect();
      FakeSocket.instances[0].open();
      // No subscribe() -> idle. Even long silence must not churn the connection.
      now += 120_000;
      fireTimers();
      fireTimers();
      await Promise.resolve();
      expect(FakeSocket.instances.length).toBe(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("surfaces rejected instrument_ids from subscribe_result for REST-fallback wiring", async () => {
    const { conn } = makeConnection();
    await conn.connect();
    const sock = FakeSocket.instances[0];
    sock.open();

    const rejections: Array<[string, number[]]> = [];
    conn.onRejected((windowId, ids) => rejections.push([windowId, ids]));
    conn.subscribe("w1", [1, 2, 3], () => {});
    sock.emit({ type: "subscribe_result", window_id: "w1", admitted: [1, 2], rejected: [3] });

    expect(rejections).toEqual([["w1", [3]]]);
  });

  it("connection state transitions: connecting -> connected -> reconnecting on close", async () => {
    const { conn } = makeConnection();
    const states: string[] = [];
    conn.onStateChange((s) => states.push(s));
    await conn.connect();
    expect(states).toContain("connecting");
    FakeSocket.instances[0].open();
    expect(states).toContain("connected");
    FakeSocket.instances[0].fireClose();
    expect(states).toContain("reconnecting");
  });

  it("closeWindow with no prior subscription is a safe no-op", async () => {
    const { conn } = makeConnection();
    await conn.connect();
    FakeSocket.instances[0].open();
    expect(() => conn.closeWindow("never-subscribed")).not.toThrow();
  });
});
