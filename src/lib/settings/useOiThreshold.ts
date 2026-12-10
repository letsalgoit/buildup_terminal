import { useEffect, useState } from "react";
import { thresholdStore } from "./thresholdStore";

/** The one hook every consumer of the OI Change % threshold should use (Sidebar, every
 * AnalysisWindow, anything added later) - backed by the single shared thresholdStore, so no
 * component ever re-declares its own hardcoded value or drifts from what the backend reports.
 */
export function useOiThreshold(): number {
  const [value, setValue] = useState(thresholdStore.get());
  useEffect(() => {
    void thresholdStore.ensureLoaded();
    return thresholdStore.subscribe(() => setValue(thresholdStore.get()));
  }, []);
  return value;
}
