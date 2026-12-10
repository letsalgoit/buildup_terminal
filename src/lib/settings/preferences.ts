import { createPersistedStore, type PersistedStore } from "./persistedStore";

export interface UiPreferences {
  hideOiDiffPct: boolean;
}

const DEFAULTS: UiPreferences = { hideOiDiffPct: false };
let storePromise: Promise<PersistedStore<UiPreferences>> | null = null;

function getStore(): Promise<PersistedStore<UiPreferences>> {
  if (!storePromise) storePromise = createPersistedStore<UiPreferences>("preferences.json", "ui", DEFAULTS);
  return storePromise;
}

export async function getUiPreferences(): Promise<UiPreferences> {
  return (await getStore()).get();
}

export async function setUiPreferences(patch: Partial<UiPreferences>): Promise<UiPreferences> {
  return (await getStore()).update((cur) => ({ ...cur, ...patch }));
}
