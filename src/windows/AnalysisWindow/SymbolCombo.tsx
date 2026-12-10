import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { listUnderlyings } from "../../lib/api/endpoints";
import "./SymbolCombo.css";

/**
 * Symbol selection dropdown, ported from Buildup_v1's desktop/ui/js/symbolCombo.js: every
 * current F&O underlying, filterable by typing. v1's combo also showed each symbol's OI Change %
 * inline and an inline "+" to add straight to a watchlist without changing the window's own
 * selection - simplified here to name + select-on-click (the OI Change %/inline-add affordance
 * already exists in the Sidebar's own rows, so losing it here is a redundant-surface reduction,
 * not a lost capability).
 *
 * The popup is rendered as position:fixed and positioned from the input's bounding rect rather
 * than absolutely inside `.oc-symbol-combo`. The toolbar it lives in has overflow-x:auto (for
 * horizontal scroll), which per CSS forces overflow-y to a non-visible value too - an absolutely
 * positioned child dropping BELOW the toolbar would be clipped and appear empty. position:fixed
 * escapes that clipping ancestor entirely.
 */
export function SymbolCombo({ value, onSelect }: { value: string; onSelect: (symbol: string) => void }) {
  const [symbols, setSymbols] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [rect, setRect] = useState<{ left: number; top: number; width: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => setQuery(value), [value]);

  useEffect(() => {
    void listUnderlyings().then(setSymbols);
  }, []);

  // Keep the fixed-position popup anchored to the input while it's open, including if the user
  // scrolls the toolbar or resizes the window.
  useLayoutEffect(() => {
    if (!open) return;
    function reposition() {
      const el = inputRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setRect({ left: r.left, top: r.bottom, width: r.width });
    }
    reposition();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true); // capture: catch scroll on any ancestor
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        // Revert the displayed text to the actual current selection if the user clicked away
        // without picking anything - otherwise the input would be left showing whatever partial
        // text onFocus/typing left behind (including the empty string set on focus below).
        setQuery(value);
      }
    }
    document.addEventListener("click", onDocClick);
    return () => document.removeEventListener("click", onDocClick);
  }, [value]);

  const filtered = symbols.filter((s) => s.includes(query.trim().toUpperCase()));

  return (
    <div className="oc-symbol-combo" ref={rootRef}>
      <input
        ref={inputRef}
        type="text"
        placeholder="Symbol"
        autoComplete="off"
        value={query}
        onFocus={() => {
          // An already-open window has `value` pre-filled with its current symbol - if the
          // input kept showing that full name as the filter text, the list would immediately
          // narrow to just that one symbol (or nothing, on any naming mismatch), making it look
          // empty and impossible to pick a different one. Clearing on focus shows the full list
          // right away, exactly like a fresh/empty combo does; onDocClick above restores the
          // real value if the user backs out without selecting anything.
          setQuery("");
          setOpen(true);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
      />
      {open && rect && (
        <div
          className="oc-symbol-panel"
          style={{ position: "fixed", left: rect.left, top: rect.top, width: Math.max(rect.width, 220) }}
        >
          {filtered.map((s) => (
            <div
              key={s}
              className="oc-symbol-row"
              onClick={() => {
                setQuery(s);
                setOpen(false);
                onSelect(s);
              }}
            >
              <span className="oc-sym-name">{s}</span>
            </div>
          ))}
          {filtered.length === 0 && <div className="oc-symbol-row-empty">No matches</div>}
        </div>
      )}
    </div>
  );
}
