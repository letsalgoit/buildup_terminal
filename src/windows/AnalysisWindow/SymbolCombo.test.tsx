import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SymbolCombo } from "./SymbolCombo";

vi.mock("../../lib/api/endpoints", () => ({
  listUnderlyings: vi.fn(() => Promise.resolve(["RELIANCE", "DIVISLAB", "TCS"])),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SymbolCombo - dropdown in an already-open window", () => {
  it("shows the full symbol list on focus instead of pre-filtering to the current value", async () => {
    const onSelect = vi.fn();
    render(<SymbolCombo value="RELIANCE" onSelect={onSelect} />);
    const input = screen.getByPlaceholderText("Symbol") as HTMLInputElement;

    await waitFor(() => expect(input).toBeTruthy());
    fireEvent.focus(input);

    await waitFor(() => {
      expect(screen.getByText("DIVISLAB")).toBeTruthy();
      expect(screen.getByText("TCS")).toBeTruthy();
    });
    // The field itself should be cleared, not still showing "RELIANCE" as a filter.
    expect(input.value).toBe("");
  });

  it("selecting a symbol from the opened list calls onSelect and fills the input", async () => {
    const onSelect = vi.fn();
    render(<SymbolCombo value="RELIANCE" onSelect={onSelect} />);
    const input = screen.getByPlaceholderText("Symbol") as HTMLInputElement;
    fireEvent.focus(input);

    const option = await screen.findByText("DIVISLAB");
    fireEvent.click(option);

    expect(onSelect).toHaveBeenCalledWith("DIVISLAB");
    expect(input.value).toBe("DIVISLAB");
  });

  it("reverts to the current value if the user opens the dropdown and clicks away without selecting", async () => {
    const onSelect = vi.fn();
    render(
      <div>
        <SymbolCombo value="RELIANCE" onSelect={onSelect} />
        <button type="button">outside</button>
      </div>,
    );
    const input = screen.getByPlaceholderText("Symbol") as HTMLInputElement;
    fireEvent.focus(input);
    await waitFor(() => expect(input.value).toBe(""));

    fireEvent.click(screen.getByText("outside"));

    await waitFor(() => expect(input.value).toBe("RELIANCE"));
    expect(onSelect).not.toHaveBeenCalled();
  });
});
