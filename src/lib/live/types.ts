export interface LiveTick {
  instrument_id: number;
  ltp: number | null;
  oi: number | null;
  connection_state: string;
}

export type TickListener = (tick: LiveTick) => void;

/** Server -> client WS message shapes, per docs/API_CONTRACT.md. */
export type ServerMessage =
  | { type: "ticks"; data: LiveTick[] }
  | { type: "subscribe_result"; window_id: string; admitted: number[]; rejected: number[] };

export type ConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";

/**
 * The subset of the browser WebSocket interface LiveConnection depends on. Written against this
 * (not the concrete global WebSocket) so tests can inject a fake and exercise reconnect/replay
 * logic without a real socket or backend - mirrors the backend's own StreamerLike Protocol
 * pattern (backend/app/engine/streamer.py) for the identical reason.
 */
export interface WebSocketLike {
  readyState: number;
  onopen: ((this: WebSocketLike, ev: unknown) => void) | null;
  onmessage: ((this: WebSocketLike, ev: { data: string }) => void) | null;
  onclose: ((this: WebSocketLike, ev: { code?: number }) => void) | null;
  onerror: ((this: WebSocketLike, ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number): void;
}

export const WS_OPEN = 1;
