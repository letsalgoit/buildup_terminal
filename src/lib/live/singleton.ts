import { resolveLiveWsUrl } from "../settings/config";
import { LiveConnection } from "./liveConnection";
import type { WebSocketLike } from "./types";

/**
 * The one real LiveConnection instance for the whole app - every window/panel imports this same
 * singleton, guaranteeing exactly one WebSocket connection exists regardless of how many
 * Market Watch / Futures / Option Chain panels are open (see src/components/WindowManager).
 * Uses the real browser/WebView WebSocket constructor - tests exercise the LiveConnection class
 * directly with a fake factory instead of importing this module.
 */
export const liveConnection = new LiveConnection({
  wsFactory: (url) => new WebSocket(url) as unknown as WebSocketLike,
  resolveUrl: resolveLiveWsUrl,
});
