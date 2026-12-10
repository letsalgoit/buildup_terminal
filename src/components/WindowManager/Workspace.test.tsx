import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// The real window components (MarketWatch/FuturesWindow/OptionChainWindow) each pull in a large
// network/live-data surface that is already covered by their own unit tests (sorting.test.ts,
// mapping.test.ts, topBar.test.ts) and by useLiveSubscription's own hook-level integration tests
// (the actual multi-window live-cache-sharing semantics). This test is scoped to what Workspace
// itself is responsible for: mounting/unmounting the RIGHT panel component for each open window
// and routing each one's own props - so replace the three real windows with recognizable stubs.
vi.mock("../../windows/MarketWatch/MarketWatch", () => ({
  MarketWatch: ({ windowId }: { windowId: string }) => <div data-testid="stub-market-watch">MW:{windowId}</div>,
}));
vi.mock("../../windows/Futures/FuturesWindow", () => ({
  FuturesWindow: ({ windowId, underlyingSymbol }: { windowId: string; underlyingSymbol?: string }) => (
    <div data-testid="stub-futures">
      FUT:{windowId}:{underlyingSymbol}
    </div>
  ),
}));
vi.mock("../../windows/OptionChain/OptionChainWindow", () => ({
  OptionChainWindow: ({ windowId, underlyingSymbol }: { windowId: string; underlyingSymbol?: string }) => (
    <div data-testid="stub-option-chain">
      OC:{windowId}:{underlyingSymbol}
    </div>
  ),
}));

const { Workspace } = await import("./Workspace");
const { WorkspaceProvider, useWorkspace } = await import("../../state/WorkspaceContext");

function Harness() {
  const { openPanel } = useWorkspace();
  return (
    <div>
      <button onClick={() => openPanel("market-watch", "Market Watch")}>open-mw</button>
      <button onClick={() => openPanel("option-chain", "Option Chain", { underlyingSymbol: "NIFTY" })}>open-oc</button>
      <Workspace />
    </div>
  );
}

describe("Workspace - multiple simultaneous windows of different (and the same) type", () => {
  it("shows an empty-state message with no panels open", () => {
    render(
      <WorkspaceProvider>
        <Workspace />
      </WorkspaceProvider>,
    );
    expect(screen.getByText(/no windows open/i)).toBeInTheDocument();
  });

  it("opening two different panel types renders both simultaneously, each mounted exactly once", () => {
    render(
      <WorkspaceProvider>
        <Harness />
      </WorkspaceProvider>,
    );
    fireEvent.click(screen.getByText("open-mw"));
    fireEvent.click(screen.getByText("open-oc"));

    expect(screen.getAllByTestId("stub-market-watch")).toHaveLength(1);
    expect(screen.getAllByTestId("stub-option-chain")).toHaveLength(1);
    expect(screen.getByTestId("stub-option-chain").textContent).toContain("NIFTY");
  });

  it("opening two Market Watch panels renders two independent instances with distinct window ids", () => {
    render(
      <WorkspaceProvider>
        <Harness />
      </WorkspaceProvider>,
    );
    fireEvent.click(screen.getByText("open-mw"));
    fireEvent.click(screen.getByText("open-mw"));

    const instances = screen.getAllByTestId("stub-market-watch");
    expect(instances).toHaveLength(2);
    expect(instances[0].textContent).not.toBe(instances[1].textContent); // distinct windowIds
  });

  it("closing one panel via its × button removes only that panel, not co-open panels", () => {
    render(
      <WorkspaceProvider>
        <Harness />
      </WorkspaceProvider>,
    );
    fireEvent.click(screen.getByText("open-mw"));
    fireEvent.click(screen.getByText("open-oc"));

    const closeButtons = screen.getAllByRole("button", { name: /close/i });
    fireEvent.click(closeButtons[0]); // closes Market Watch (opened first)

    expect(screen.queryByTestId("stub-market-watch")).not.toBeInTheDocument();
    expect(screen.getByTestId("stub-option-chain")).toBeInTheDocument(); // survives
  });
});
