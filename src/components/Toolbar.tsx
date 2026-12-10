import { useWorkspace } from "../state/WorkspaceContext";
import { ConnectionStatusBadge } from "./shared/ConnectionStatusBadge";
import "./Toolbar.css";

export function Toolbar() {
  const { openPanel } = useWorkspace();

  return (
    <header className="toolbar">
      <span className="toolbar-brand">Buildup Terminal</span>
      <div className="toolbar-actions">
        <button onClick={() => openPanel("market-watch", "Market Watch")}>+ Market Watch</button>
        <button onClick={() => openPanel("futures", "Futures")}>+ Futures</button>
        <button onClick={() => openPanel("option-chain", "Option Chain")}>+ Option Chain</button>
      </div>
      <div className="toolbar-status">
        <ConnectionStatusBadge />
      </div>
    </header>
  );
}
