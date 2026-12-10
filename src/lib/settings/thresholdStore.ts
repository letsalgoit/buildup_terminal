import { getThreshold } from "../api/endpoints";

// Single source of truth for the OI Change % threshold used everywhere it matters: buildup
// classification (LU/SC direction is always shown, but SLB/SSB "strong" gating depends on this
// value - see lib/buildup/classify.ts) and Market Watch's own sort/display. Mirrors the
// backend's app_settings-backed value (GET /api/settings/threshold) exactly, so local
// classification can never silently diverge from what the server itself computes - this is the
// exact class of bug ("which reference value is actually being used") that caused a real,
// confusing Buildup mismatch in Buildup_v1 and is worth guarding against explicitly here.
//
// SAFE_FALLBACK_THRESHOLD_PCT matches backend/app/core/config.py's own `default_threshold_pct` -
// the value the backend itself falls back to when no AppSetting row exists yet. Using the same
// number here (not an arbitrary frontend guess) means "API temporarily unreachable" and "no
// custom threshold ever configured" degrade to the IDENTICAL, already-correct backend behavior,
// not a second, independently-invented default that could quietly disagree with the first.
export const SAFE_FALLBACK_THRESHOLD_PCT = 10;

type Listener = () => void;

class ThresholdStore {
  private value: number = SAFE_FALLBACK_THRESHOLD_PCT;
  private loaded = false;
  private listeners = new Set<Listener>();
  private fetchPromise: Promise<void> | null = null;

  get(): number {
    return this.value;
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  subscribe(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    for (const cb of this.listeners) cb();
  }

  /** Fetches once and caches; every consumer (Sidebar, every open AnalysisWindow) can call this
   * freely without triggering a fetch storm - concurrent callers share one in-flight promise,
   * and a call after the value is already loaded is a same-tick no-op. */
  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (!this.fetchPromise) {
      this.fetchPromise = getThreshold()
        .then((t) => {
          this.value = t.oi_change_threshold_pct;
          this.loaded = true;
          this.notify();
        })
        .catch(() => {
          // Stays on SAFE_FALLBACK_THRESHOLD_PCT and deliberately NOT marked loaded, so the
          // next ensureLoaded() call (e.g. from a newly-opened window, or a later render) retries
          // instead of permanently giving up on ever fetching the real value.
        })
        .finally(() => {
          this.fetchPromise = null;
        });
    }
    return this.fetchPromise;
  }

  /** Call after a successful PUT /api/settings/threshold so every open window picks up the new
   * value immediately, not just whichever one happened to change it. */
  setValue(value: number): void {
    this.value = value;
    this.loaded = true;
    this.notify();
  }
}

export const thresholdStore = new ThresholdStore();
