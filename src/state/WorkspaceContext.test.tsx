import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WorkspaceProvider, useWorkspace } from "./WorkspaceContext";

describe("WorkspaceContext - the window manager's open/close bookkeeping", () => {
  it("openPanel adds a panel with a unique id per call, even for the same type", () => {
    const { result } = renderHook(() => useWorkspace(), { wrapper: WorkspaceProvider });

    let id1 = "";
    let id2 = "";
    act(() => {
      id1 = result.current.openPanel("market-watch", "Market Watch");
    });
    act(() => {
      id2 = result.current.openPanel("market-watch", "Market Watch");
    });

    expect(id1).not.toBe(id2);
    expect(result.current.panels).toHaveLength(2);
  });

  it("closePanel removes exactly that panel, leaving others (including a same-type one) open", () => {
    const { result } = renderHook(() => useWorkspace(), { wrapper: WorkspaceProvider });

    let mwId = "";
    let ocId = "";
    act(() => {
      mwId = result.current.openPanel("market-watch", "Market Watch");
    });
    act(() => {
      ocId = result.current.openPanel("option-chain", "Option Chain", { underlyingSymbol: "NIFTY" });
    });
    act(() => {
      result.current.closePanel(mwId);
    });

    expect(result.current.panels.map((p) => p.id)).toEqual([ocId]);
  });

  it("panel params are preserved for the window component to read", () => {
    const { result } = renderHook(() => useWorkspace(), { wrapper: WorkspaceProvider });
    act(() => {
      result.current.openPanel("futures", "Futures", { underlyingSymbol: "BANKNIFTY" });
    });
    expect(result.current.panels[0].params.underlyingSymbol).toBe("BANKNIFTY");
  });

  it("useWorkspace throws outside a WorkspaceProvider - a programming error, not a silent no-op", () => {
    expect(() => renderHook(() => useWorkspace())).toThrow();
  });
});
