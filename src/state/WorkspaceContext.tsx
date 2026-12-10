import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

export type PanelType = "market-watch" | "futures" | "option-chain";

export interface PanelInstance {
  id: string;
  type: PanelType;
  title: string;
  /** Panel-type-specific params, e.g. {underlyingSymbol: "NIFTY"} for Futures/Option Chain. */
  params: Record<string, string>;
}

interface WorkspaceState {
  panels: PanelInstance[];
  openPanel: (type: PanelType, title: string, params?: Record<string, string>) => string;
  closePanel: (id: string) => void;
}

const WorkspaceContext = createContext<WorkspaceState | null>(null);

function newPanelId(type: PanelType): string {
  // A UUID, not an incrementing counter - see docs/API_CONTRACT.md: window_id must be globally
  // unique across every window on every connected client, since the server does not namespace
  // it per-connection.
  return `${type}-${crypto.randomUUID()}`;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [panels, setPanels] = useState<PanelInstance[]>([]);

  const openPanel = useCallback((type: PanelType, title: string, params: Record<string, string> = {}) => {
    const id = newPanelId(type);
    setPanels((prev) => [...prev, { id, type, title, params }]);
    return id;
  }, []);

  const closePanel = useCallback((id: string) => {
    setPanels((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const value = useMemo(() => ({ panels, openPanel, closePanel }), [panels, openPanel, closePanel]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceState {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used within a WorkspaceProvider");
  return ctx;
}
