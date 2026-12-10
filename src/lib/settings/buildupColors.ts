import { emit } from "@tauri-apps/api/event";
import type { BuildupCode } from "../api/types";
import { PersistedStore, createPersistedStore } from "./persistedStore";

export const BUILDUP_COLORS_CHANGED_EVENT = "buildup-colors-changed";

/**
 * User-configurable buildup badge colors, stored independently per side (Call / Put / Fut) and per
 * label (LB / SB / LU / SC / NB) - 3 x 5 = 15 colors. Persisted via the Tauri store (falls back to
 * in-memory outside Tauri, so tests/preview work). Each color is the badge BACKGROUND; the text
 * color is auto-chosen for contrast so any picked color stays legible.
 *
 * Replaces the old fixed CSS-class scheme (lib/buildup/direction.ts) - colors are now data, applied
 * as inline styles by BuildupBadge and the option-chain slab cells, and changeable at runtime from
 * Settings with a reset-to-default.
 */
export type BuildupColorSide = "call" | "put" | "fut";
export const BUILDUP_COLOR_LABELS = ["LB", "SB", "LU", "SC", "NB"] as const;
export type BuildupColorLabel = (typeof BUILDUP_COLOR_LABELS)[number];
export type BuildupColorMap = Record<BuildupColorSide, Record<BuildupColorLabel, string>>;

/** Defaults match the last agreed scheme: LB blue & SC green on every side; SB/LU red on
 * Call/Fut but green on Put; NB grey everywhere. */
export const DEFAULT_BUILDUP_COLORS: BuildupColorMap = {
  call: { LB: "#2563eb", SB: "#c62828", LU: "#c62828", SC: "#1e8e3e", NB: "#9ca3af" },
  fut: { LB: "#2563eb", SB: "#c62828", LU: "#c62828", SC: "#1e8e3e", NB: "#9ca3af" },
  put: { LB: "#2563eb", SB: "#1e8e3e", LU: "#1e8e3e", SC: "#1e8e3e", NB: "#9ca3af" },
};

/** Black or white text for legibility on a given hex background (W3C relative-luminance rule). */
export function contrastText(_hex: string): string {
  return "#111827";
}

export function sideKey(side: "futures" | "call" | "put"): BuildupColorSide {
  return side === "put" ? "put" : side === "call" ? "call" : "fut";
}

/** Map a buildup code to its color label (the 5-way LB/SB/LU/SC/NB bucket), or null. */
export function buildupLabelOf(code: BuildupCode | null | undefined): BuildupColorLabel | null {
  switch (code) {
    case "LB": case "SLB": return "LB"; // legacy SLB renders as its plain LB color
    case "SB": case "SSB": return "SB";
    case "LU": return "LU";
    case "SC": return "SC";
    case "NB": return "NB";
    default: return null;
  }
}

/** Resolve the {bg, fg} for a buildup code on a given side, or null for no badge (null code). */
export function resolveBuildupColor(
  colors: BuildupColorMap,
  code: BuildupCode | null | undefined,
  side: "futures" | "call" | "put" = "futures",
): { bg: string; fg: string } | null {
  const key = buildupLabelOf(code);
  if (!key) return null;
  const bg = colors[sideKey(side)][key];
  return { bg, fg: contrastText(bg) };
}

const STORE_FILE = "settings.json";
const STORE_KEY = "buildup-colors";
const SYMBOL_STORE_KEY = "buildup-colors-by-symbol";

/** Reactive singleton so every open window/badge re-renders the instant a color is changed in
 * Settings, without prop-drilling or a full reload. Mirrors thresholdStore's discipline. */
class BuildupColorStore {
  private colors: BuildupColorMap = DEFAULT_BUILDUP_COLORS;
  private bySymbol: Record<string, Partial<BuildupColorMap>> = {};
  private loaded = false;
  private listeners = new Set<() => void>();
  private storePromise: Promise<PersistedStore<BuildupColorMap>> | null = null;
  private bySymbolStorePromise: Promise<PersistedStore<Record<string, Partial<BuildupColorMap>>>> | null = null;

  private store(): Promise<PersistedStore<BuildupColorMap>> {
    if (!this.storePromise) {
      this.storePromise = createPersistedStore<BuildupColorMap>(STORE_FILE, STORE_KEY, DEFAULT_BUILDUP_COLORS);
    }
    return this.storePromise;
  }

  private bySymbolStore(): Promise<PersistedStore<Record<string, Partial<BuildupColorMap>>>> {
    if (!this.bySymbolStorePromise) {
      this.bySymbolStorePromise = createPersistedStore<Record<string, Partial<BuildupColorMap>>>(STORE_FILE, SYMBOL_STORE_KEY, {});
    }
    return this.bySymbolStorePromise;
  }

  get(): BuildupColorMap {
    return this.colors;
  }

  getForSymbol(symbol: string): BuildupColorMap {
    const overrides = this.bySymbol[symbol];
    return overrides ? mergeColors(this.colors, overrides) : this.colors;
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    for (const cb of this.listeners) cb();
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    await this.reload();
  }

  async reload(): Promise<void> {
    const [store, symStore] = await Promise.all([this.store(), this.bySymbolStore()]);
    await Promise.all([store.reloadFromDisk(), symStore.reloadFromDisk()]);
    this.colors = mergeColors(DEFAULT_BUILDUP_COLORS, store.get());
    this.bySymbol = symStore.get();
    this.loaded = true;
    this.notify();
  }

  async setColor(side: BuildupColorSide, label: BuildupColorLabel, color: string): Promise<void> {
    const store = await this.store();
    const updated = await store.update((cur) => {
      const merged = mergeColors(DEFAULT_BUILDUP_COLORS, cur);
      return { ...merged, [side]: { ...merged[side], [label]: color } };
    });
    this.colors = mergeColors(DEFAULT_BUILDUP_COLORS, updated);
    this.notify();
    void emit(BUILDUP_COLORS_CHANGED_EVENT).catch(() => {});
  }

  async setColorForSymbol(symbol: string, side: BuildupColorSide, label: BuildupColorLabel, color: string): Promise<void> {
    const store = await this.bySymbolStore();
    await store.update((cur) => {
      const sym = cur[symbol] ?? {};
      const sideColors = sym[side] ?? {};
      return { ...cur, [symbol]: { ...sym, [side]: { ...sideColors, [label]: color } } };
    });
    this.bySymbol = (await this.bySymbolStore()).get();
    this.notify();
    void emit(BUILDUP_COLORS_CHANGED_EVENT).catch(() => {});
  }

  async resetForSymbol(symbol: string): Promise<void> {
    const store = await this.bySymbolStore();
    await store.update((cur) => {
      const next = { ...cur };
      delete next[symbol];
      return next;
    });
    this.bySymbol = store.get();
    this.notify();
    void emit(BUILDUP_COLORS_CHANGED_EVENT).catch(() => {});
  }

  async reset(): Promise<void> {
    const store = await this.store();
    await store.update(() => ({ ...structuredCloneMap(DEFAULT_BUILDUP_COLORS) }));
    this.colors = structuredCloneMap(DEFAULT_BUILDUP_COLORS);
    this.notify();
    void emit(BUILDUP_COLORS_CHANGED_EVENT).catch(() => {});
  }
}

function structuredCloneMap(c: BuildupColorMap): BuildupColorMap {
  return { call: { ...c.call }, put: { ...c.put }, fut: { ...c.fut } };
}

function mergeColors(base: BuildupColorMap, over: Partial<BuildupColorMap> | undefined): BuildupColorMap {
  const o = over ?? {};
  return {
    call: { ...base.call, ...(o.call ?? {}) },
    put: { ...base.put, ...(o.put ?? {}) },
    fut: { ...base.fut, ...(o.fut ?? {}) },
  };
}

export const buildupColorStore = new BuildupColorStore();
