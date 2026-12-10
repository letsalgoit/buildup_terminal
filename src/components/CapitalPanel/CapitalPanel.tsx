import { useCallback, useEffect, useRef, useState } from "react";
import type { CapitalFilter, FilteredCapitalOut } from "../../lib/api/endpoints";
import { getFilteredCapital } from "../../lib/api/endpoints";
import "./CapitalPanel.css";

const BUILDUP_OPTIONS = ["LB", "SC", "SB", "LU", "NB"];

export function fmtCr(v: number): string {
  if (v === 0) return "—";
  const cr = v / 1e7;
  if (cr >= 100) return `₹${Math.round(cr)}Cr`;
  if (cr >= 1) return `₹${cr.toFixed(1)}Cr`;
  const lac = v / 1e5;
  return `₹${lac.toFixed(1)}L`;
}

export interface CapitalFilterRow {
  id: number;
  direction: "bullish" | "bearish";
  sides: Set<string>;
  moneyness: Set<string>;
  buildups: Set<string>;
}

let nextId = 1;
export function makeCapitalFilter(): CapitalFilterRow {
  return { id: nextId++, direction: "bullish", sides: new Set(["CE", "PE"]), moneyness: new Set(), buildups: new Set() };
}

function buildupClass(code: string): string {
  return ({ LB: "cp-lb", SC: "cp-sc", SB: "cp-sb", LU: "cp-lu", NB: "cp-nb" } as Record<string, string>)[code] ?? "";
}

interface Props {
  symbol: string;
  expiry: string;
  day: string;
  intervalMinutes: number;
  futureExpiry?: string;
  moneynessOptions: string[];
  filters: CapitalFilterRow[];
  onFiltersChange: (filters: CapitalFilterRow[]) => void;
  onClose: () => void;
  onResult?: (result: FilteredCapitalOut | null) => void;
}

export function CapitalPanel({ symbol, expiry, day, intervalMinutes, futureExpiry, moneynessOptions, filters, onFiltersChange, onClose, onResult }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchRef = useRef(0);

  const addFilter = () => onFiltersChange([...filters, makeCapitalFilter()]);
  const removeFilter = (id: number) => onFiltersChange(filters.filter((r) => r.id !== id));

  function toggleSet(id: number, field: "sides" | "moneyness" | "buildups", value: string) {
    onFiltersChange(filters.map((r) => {
      if (r.id !== id) return r;
      const next = new Set(r[field]);
      if (next.has(value)) { if (field === "sides" && next.size === 1) return r; next.delete(value); } else next.add(value);
      return { ...r, [field]: next };
    }));
  }

  function setDirection(id: number, direction: "bullish" | "bearish") {
    onFiltersChange(filters.map((r) => r.id === id ? { ...r, direction } : r));
  }

  const doFetch = useCallback(async () => {
    if (!symbol || !expiry || !day) return;
    const token = ++fetchRef.current;
    setLoading(true); setError(null);
    try {
      const apiFilters: CapitalFilter[] = filters.map((f) => ({
        sides: [...f.sides],
        moneyness: [...f.moneyness],
        buildups: [...f.buildups],
        direction: f.direction,
      }));
      const data = await getFilteredCapital({ underlying_symbol: symbol, expiry, day, interval_minutes: intervalMinutes, future_expiry: futureExpiry, filters: apiFilters });
      if (fetchRef.current === token) { onResult?.(data); }
    } catch (e) {
      if (fetchRef.current === token) { setError(String(e)); onResult?.(null); }
    } finally {
      if (fetchRef.current === token) setLoading(false);
    }
  }, [symbol, expiry, day, intervalMinutes, futureExpiry, filters, onResult]);

  useEffect(() => { void doFetch(); }, [doFetch]);

  return (
    <div className="cp-backdrop" onClick={onClose}>
      <div className="cp-popup" onClick={(e) => e.stopPropagation()}>
        <div className="cp-head">
          <span className="cp-title">Market Capital Filters</span>
          <button className="cp-done" onClick={onClose}>Done</button>
        </div>

        <div className="cp-body">
          {filters.map((f) => (
            <div className="cp-frow" key={f.id}>
              <button className={`cp-dir cp-dir-bull ${f.direction === "bullish" ? "cp-dir-on" : ""}`} onClick={() => setDirection(f.id, "bullish")}>▲</button>
              <button className={`cp-dir cp-dir-bear ${f.direction === "bearish" ? "cp-dir-on" : ""}`} onClick={() => setDirection(f.id, "bearish")}>▼</button>
              <div className="cp-sep" />

              <span className="cp-grp-label">Side</span>
              {["CE","PE"].map((s) => (
                <button key={s} className={`cp-chip ${f.sides.has(s) ? "cp-chip-on" : ""}`} onClick={() => toggleSet(f.id, "sides", s)}>{s}</button>
              ))}
              <div className="cp-sep" />

              <span className="cp-grp-label">Moneyness</span>
              <div className="cp-chip-wrap">
                {moneynessOptions.map((m) => (
                  <button key={m} className={`cp-chip ${f.moneyness.has(m) ? "cp-chip-on" : ""}`} onClick={() => toggleSet(f.id, "moneyness", m)}>{m}</button>
                ))}
              </div>
              <div className="cp-sep" />

              <span className="cp-grp-label">Buildup</span>
              {BUILDUP_OPTIONS.map((b) => (
                <button key={b} className={`cp-chip ${f.buildups.has(b) ? `cp-chip-on ${buildupClass(b)}` : ""}`} onClick={() => toggleSet(f.id, "buildups", b)}>{b}</button>
              ))}

              {filters.length > 1 && (
                <button className="cp-rm" onClick={() => removeFilter(f.id)}>✕</button>
              )}
            </div>
          ))}
          <button className="cp-add" onClick={addFilter}>+ Add Filter</button>
        </div>

        {error && <div className="cp-error">{error}</div>}
        {loading && <div className="cp-status">Loading…</div>}
      </div>
    </div>
  );
}
