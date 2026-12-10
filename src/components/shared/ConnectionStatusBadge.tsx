import { useEffect, useState } from "react";
import { liveConnection } from "../../state/appSingletons";
import type { ConnectionState } from "../../lib/live/types";
import "./ConnectionStatusBadge.css";

const LABEL: Record<ConnectionState, string> = {
  connected: "Live",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  disconnected: "Disconnected",
};

/** Reflects the ONE shared LiveConnection's state - accurate for every window at once, since
 * there is exactly one WebSocket for the whole app shell. */
export function ConnectionStatusBadge() {
  const [state, setState] = useState<ConnectionState>(liveConnection.connectionState);

  useEffect(() => liveConnection.onStateChange(setState), []);

  return (
    <span className={`connection-badge connection-${state}`} data-testid="connection-status">
      <span className="connection-dot" />
      {LABEL[state]}
    </span>
  );
}
