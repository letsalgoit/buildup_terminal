import { emit } from "@tauri-apps/api/event";
import type { PersistedStore } from "./persistedStore";
import { createPersistedStore } from "./persistedStore";
import type { BuildupColorMap } from "./buildupColors";
import { buildupColorStore, DEFAULT_BUILDUP_COLORS } from "./buildupColors";
import type { MoneynessColorConfig } from "./moneynessColors";
import { moneynessColorStore, defaultMoneynessColors } from "./moneynessColors";
import type { BuildupCode } from "../../lib/api/types";

export interface LayoutPresetWindowState {
  fontScaleMult?: number;
  callBuildupFilter?: BuildupCode[];
  putBuildupFilter?: BuildupCode[];
}

export interface LayoutPreset {
  name: string;
  buildupColors: BuildupColorMap;
  moneynessColors: MoneynessColorConfig;
  fontScaleMult?: number;
  callBuildupFilter?: BuildupCode[];
  putBuildupFilter?: BuildupCode[];
  createdAt: string;
}

export interface LayoutPresetsData {
  presets: LayoutPreset[];
}

const STORE_FILE = "settings.json";
const STORE_KEY = "layout-presets";

export const LAYOUT_PRESETS_CHANGED_EVENT = "layout-presets-changed";

class LayoutPresetStore {
  private data: LayoutPresetsData = { presets: [] };
  private loaded = false;
  private listeners = new Set<() => void>();
  private storePromise: Promise<PersistedStore<LayoutPresetsData>> | null = null;

  private store(): Promise<PersistedStore<LayoutPresetsData>> {
    if (!this.storePromise) {
      this.storePromise = createPersistedStore<LayoutPresetsData>(STORE_FILE, STORE_KEY, { presets: [] });
    }
    return this.storePromise;
  }

  get(): LayoutPresetsData { return this.data; }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    for (const cb of this.listeners) cb();
    void emit(LAYOUT_PRESETS_CHANGED_EVENT).catch(() => {});
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    const store = await this.store();
    const raw = store.get();
    this.data = { presets: raw?.presets ?? [] };
    this.loaded = true;
    this.notify();
  }

  async savePreset(name: string, windowState?: LayoutPresetWindowState): Promise<void> {
    await buildupColorStore.ensureLoaded();
    await moneynessColorStore.ensureLoaded();
    const preset: LayoutPreset = {
      name,
      buildupColors: structuredClone(buildupColorStore.get()),
      moneynessColors: structuredClone(moneynessColorStore.get()),
      ...(windowState ?? {}),
      createdAt: new Date().toISOString(),
    };
    const store = await this.store();
    await store.update((cur) => {
      const existing = cur.presets?.filter((p) => p.name !== name) ?? [];
      return { presets: [...existing, preset] };
    });
    this.data = store.get();
    this.notify();
  }

  async applyPreset(name: string): Promise<LayoutPresetWindowState | null> {
    const preset = this.data.presets.find((p) => p.name === name);
    if (!preset) return null;
    const bcStore = await createPersistedStore<BuildupColorMap>(STORE_FILE, "buildup-colors", DEFAULT_BUILDUP_COLORS);
    await bcStore.update(() => preset.buildupColors);
    await buildupColorStore.reload();

    const mcStore = await createPersistedStore<MoneynessColorConfig>(STORE_FILE, "moneyness-colors", defaultMoneynessColors());
    await mcStore.update(() => preset.moneynessColors);
    await moneynessColorStore.reload();

    return {
      fontScaleMult: preset.fontScaleMult,
      callBuildupFilter: preset.callBuildupFilter,
      putBuildupFilter: preset.putBuildupFilter,
    };
  }

  async deletePreset(name: string): Promise<void> {
    const store = await this.store();
    await store.update((cur) => ({
      presets: (cur.presets ?? []).filter((p) => p.name !== name),
    }));
    this.data = store.get();
    this.notify();
  }

  async renamePreset(oldName: string, newName: string): Promise<void> {
    const store = await this.store();
    await store.update((cur) => ({
      presets: (cur.presets ?? []).map((p) => p.name === oldName ? { ...p, name: newName } : p),
    }));
    this.data = store.get();
    this.notify();
  }
}

export const layoutPresetStore = new LayoutPresetStore();
