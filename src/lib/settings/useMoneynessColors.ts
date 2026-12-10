import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { MONEYNESS_COLORS_CHANGED_EVENT, moneynessColorStore, type MoneynessColorConfig } from "./moneynessColors";

export function useMoneynessColors(): MoneynessColorConfig {
  const [cfg, setCfg] = useState<MoneynessColorConfig>(moneynessColorStore.get());
  useEffect(() => {
    void moneynessColorStore.ensureLoaded();
    const unsub = moneynessColorStore.subscribe(() => setCfg(moneynessColorStore.get()));
    let unlisten: (() => void) | null = null;
    void listen(MONEYNESS_COLORS_CHANGED_EVENT, () => {
      void moneynessColorStore.reload().then(() => setCfg(moneynessColorStore.get()));
    }).then((fn) => { unlisten = fn; }).catch(() => {});
    return () => {
      unsub();
      unlisten?.();
    };
  }, []);
  return cfg;
}
