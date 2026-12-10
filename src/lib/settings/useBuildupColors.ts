import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { BUILDUP_COLORS_CHANGED_EVENT, buildupColorStore, type BuildupColorMap } from "./buildupColors";

export function useBuildupColors(symbol?: string): BuildupColorMap {
  const [colors, setColors] = useState<BuildupColorMap>(
    () => symbol ? buildupColorStore.getForSymbol(symbol) : buildupColorStore.get(),
  );
  useEffect(() => {
    const resolve = () => symbol ? buildupColorStore.getForSymbol(symbol) : buildupColorStore.get();
    void buildupColorStore.ensureLoaded();
    const unsub = buildupColorStore.subscribe(() => setColors(resolve()));
    let unlisten: (() => void) | null = null;
    void listen(BUILDUP_COLORS_CHANGED_EVENT, () => {
      void buildupColorStore.reload().then(() => setColors(resolve()));
    }).then((fn) => { unlisten = fn; }).catch(() => {});
    return () => { unsub(); unlisten?.(); };
  }, [symbol]);
  return colors;
}
