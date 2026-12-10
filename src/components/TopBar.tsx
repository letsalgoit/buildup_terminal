import { Settings } from "./Settings";
import { ConnectionStatusBadge } from "./shared/ConnectionStatusBadge";
import "./TopBar.css";

export function TopBar() {
  return (
    <header id="top-bar">
      <div className="dw-logo-area">
        <img className="dw-logo" src="/assets/logo-mark.png" alt="Let's AlgoIt" />
      </div>
      <div className="top-bar-status">
        <ConnectionStatusBadge />
        <Settings />
      </div>
    </header>
  );
}
