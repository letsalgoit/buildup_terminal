import { useEffect, useSyncExternalStore } from "react";
import { layoutPresetStore, type LayoutPresetsData } from "./layoutPresets";

export function useLayoutPresets(): LayoutPresetsData {
  useEffect(() => { void layoutPresetStore.ensureLoaded(); }, []);
  return useSyncExternalStore(
    (cb) => layoutPresetStore.subscribe(cb),
    () => layoutPresetStore.get(),
  );
}
