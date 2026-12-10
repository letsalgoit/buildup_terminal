import { PersistedStore, createPersistedStore } from "./persistedStore";
import {
  contrastText,
  sideKey,
  buildupLabelOf,
  BUILDUP_COLOR_LABELS,
  type BuildupColorSide,
  type BuildupColorLabel,
} from "./buildupColors";
import type { BuildupCode } from "../api/types";

/**
 * Per-(side × buildup-label) moneyness coloring of the option-chain buildup badges.
 *
 * #3 refinement: moneyness coloring is NO LONGER a separate global setting. Instead each buildup
 * color cell (e.g. Call → Long Buildup) can be given its OWN set of moneyness depth bands. When a
 * cell's moneyness is enabled, a strike's buildup badge for that (side,label) is colored by HOW
 * DEEP it is ITM/OTM (distance in strikes from the ATM at that slab's own time), using that cell's
 * user-defined bands - instead of the flat per-label color. The buildup LABEL text is unchanged;
 * only the color encodes moneyness. Every cell is disabled by default, so the flat buildup colors
 * are used until the user opts a specific (side,label) in.
 */
export type MoneynessZone = "ITM" | "OTM";
export interface MoneynessBand {
  zone: MoneynessZone;
  from: number; // inclusive depth (1 = first strike away from ATM)
  to: number | null; // inclusive upper depth; null = and deeper (infinity)
  color: string;
}
/** Moneyness config for ONE (side,label) cell. */
export interface MoneynessCell {
  enabled: boolean;
  atm: string;
  bands: MoneynessBand[];
}
export type MoneynessCellMap = Record<BuildupColorSide, Record<BuildupColorLabel, MoneynessCell>>;
export interface MoneynessColorConfig {
  cells: MoneynessCellMap;
}

export const DEFAULT_BANDS: MoneynessBand[] = [
  { zone: "ITM", from: 1, to: 3, color: "#1e8e3e" },
  { zone: "ITM", from: 4, to: 6, color: "#0f6e56" },
  { zone: "ITM", from: 7, to: null, color: "#04342c" },
  { zone: "OTM", from: 1, to: 3, color: "#2563eb" },
  { zone: "OTM", from: 4, to: 6, color: "#185fa5" },
  { zone: "OTM", from: 7, to: null, color: "#042c53" },
];

function defaultCell(): MoneynessCell {
  return { enabled: false, atm: "#f59e0b", bands: DEFAULT_BANDS.map((b) => ({ ...b })) };
}
function defaultCellMap(): MoneynessCellMap {
  const sides: BuildupColorSide[] = ["call", "put", "fut"];
  const out = {} as MoneynessCellMap;
  for (const s of sides) {
    out[s] = {} as Record<BuildupColorLabel, MoneynessCell>;
    for (const l of BUILDUP_COLOR_LABELS) out[s][l] = defaultCell();
  }
  return out;
}
export function defaultMoneynessColors(): MoneynessColorConfig {
  return { cells: defaultCellMap() };
}
export const DEFAULT_MONEYNESS_COLORS: MoneynessColorConfig = defaultMoneynessColors();

export type BadgeSide = "futures" | "call" | "put";

/** The {bg, fg} for a strike at `offset` strikes from ATM (signed: negative = below ATM) for a
 * given (side, buildup label), or null if that cell's moneyness coloring is off / no band matches
 * (futures are never moneyness-colored). */
export function moneynessBandColor(
  cfg: MoneynessColorConfig,
  side: BadgeSide,
  code: BuildupCode | null | undefined,
  offset: number | null,
): { bg: string; fg: string } | null {
  if (side === "futures" || offset == null) return null;
  const label = buildupLabelOf(code);
  if (!label) return null;
  const cell = cfg.cells?.[sideKey(side)]?.[label];
  if (!cell || !cell.enabled) return null;
  if (offset === 0) return { bg: cell.atm, fg: contrastText(cell.atm) };
  // A strike below ATM (offset<0) is ITM for a call, OTM for a put; above ATM is the reverse.
  const isCall = side === "call";
  const zone: MoneynessZone = (isCall ? offset < 0 : offset > 0) ? "ITM" : "OTM";
  const depth = Math.abs(offset);
  for (const b of cell.bands) {
    if (b.zone === zone && depth >= b.from && (b.to == null || depth <= b.to)) return { bg: b.color, fg: contrastText(b.color) };
  }
  return null;
}

export const MONEYNESS_COLORS_CHANGED_EVENT = "moneyness-colors-changed";

const STORE_FILE = "settings.json";
const STORE_KEY = "moneyness-colors";

class MoneynessColorStore {
  private cfg: MoneynessColorConfig = defaultMoneynessColors();
  private loaded = false;
  private listeners = new Set<() => void>();
  private storePromise: Promise<PersistedStore<MoneynessColorConfig>> | null = null;

  private store(): Promise<PersistedStore<MoneynessColorConfig>> {
    if (!this.storePromise) {
      this.storePromise = createPersistedStore<MoneynessColorConfig>(STORE_FILE, STORE_KEY, defaultMoneynessColors());
    }
    return this.storePromise;
  }

  get(): MoneynessColorConfig {
    return this.cfg;
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    for (const cb of this.listeners) cb();
  }

  /** Merge a (possibly old-shape or partial) stored value over a complete default so every
   * (side,label) cell always exists. */
  private merge(stored: Partial<MoneynessColorConfig> | undefined): MoneynessColorConfig {
    const base = defaultMoneynessColors();
    const cells = stored?.cells;
    if (!cells) return base;
    for (const s of ["call", "put", "fut"] as BuildupColorSide[]) {
      for (const l of BUILDUP_COLOR_LABELS) {
        const c = cells[s]?.[l];
        if (c) base.cells[s][l] = { enabled: !!c.enabled, atm: c.atm ?? base.cells[s][l].atm, bands: c.bands?.map((b) => ({ ...b })) ?? base.cells[s][l].bands };
      }
    }
    return base;
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    await this.reload();
  }

  async reload(): Promise<void> {
    const store = await this.store();
    await store.reloadFromDisk();
    this.cfg = this.merge(store.get());
    this.loaded = true;
    this.notify();
  }

  /** Patch a single (side,label) cell. */
  async setCell(side: BuildupColorSide, label: BuildupColorLabel, patch: Partial<MoneynessCell>): Promise<void> {
    const store = await this.store();
    const updated = await store.update((cur) => {
      const merged = this.merge(cur);
      merged.cells[side][label] = { ...merged.cells[side][label], ...patch };
      return merged;
    });
    this.cfg = this.merge(updated);
    this.notify();
  }

  async reset(): Promise<void> {
    const store = await this.store();
    const fresh = defaultMoneynessColors();
    await store.update(() => fresh);
    this.cfg = this.merge(fresh);
    this.notify();
  }
}

export const moneynessColorStore = new MoneynessColorStore();
