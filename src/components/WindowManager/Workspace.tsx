import { useWorkspace } from "../../state/WorkspaceContext";
import { MarketWatch } from "../../windows/MarketWatch/MarketWatch";
import { FuturesWindow } from "../../windows/Futures/FuturesWindow";
import { OptionChainWindow } from "../../windows/OptionChain/OptionChainWindow";
import { Panel } from "./Panel";
import "./Workspace.css";

/** Renders every currently-open panel. All panels share the same singleton LiveConnection/
 * QuotesFallbackManager/SQLite handle (src/state/appSingletons.ts) - opening more panels never
 * creates a new WebSocket connection, matching docs/API_CONTRACT.md's "one shared channel per
 * connected desktop client" contract. */
export function Workspace() {
  const { panels, closePanel } = useWorkspace();

  if (panels.length === 0) {
    return (
      <div className="workspace-empty">
        <p>No windows open. Use the toolbar above to open Market Watch, Futures, or Option Chain.</p>
      </div>
    );
  }

  return (
    <div className="workspace">
      {panels.map((panel) => (
        <Panel key={panel.id} title={panel.title} onClose={() => closePanel(panel.id)}>
          {panel.type === "market-watch" && <MarketWatch windowId={panel.id} />}
          {panel.type === "futures" && <FuturesWindow windowId={panel.id} underlyingSymbol={panel.params.underlyingSymbol} />}
          {panel.type === "option-chain" && <OptionChainWindow windowId={panel.id} underlyingSymbol={panel.params.underlyingSymbol} />}
        </Panel>
      ))}
    </div>
  );
}
