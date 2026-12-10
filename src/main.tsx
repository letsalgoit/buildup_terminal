import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { PopoutApp } from "./PopoutApp";
import { AuthGate } from "./components/AuthGate/AuthGate";
import { liveConnection } from "./state/appSingletons";

// A popped-out OS window loads the same bundle with ?popout=... and renders ONLY that window's
// content (see state/popout.ts); the normal launch renders the full shell.
const isPopout = new URLSearchParams(window.location.search).has("popout");

// Start the WS connection immediately at module load, before React renders, so the socket
// handshake is already in flight by the time the first window registers its subscriptions.
// connect() is idempotent (no-ops if already connecting/connected).
void liveConnection.connect();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{isPopout ? <PopoutApp /> : <AuthGate><App /></AuthGate>}</React.StrictMode>,
);
