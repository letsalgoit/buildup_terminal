/**
 * Thin key-value persistence abstraction over @tauri-apps/plugin-store, with an in-memory
 * fallback when the Tauri runtime isn't present (Vitest, a plain `vite dev` browser preview).
 * Every consumer (config.ts, and later any other persisted UI preference) goes through this so
 * "does Tauri exist right now" is answered in exactly one place.
 */
export interface PersistedStore<T> {
  get(): T;
  update(fn: (current: T) => T): Promise<T>;
  /** Re-reads from disk so callers in other webviews see changes made elsewhere. */
  reloadFromDisk(): Promise<void>;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

class InMemoryStore<T> implements PersistedStore<T> {
  constructor(private value: T) {}
  get(): T { return this.value; }
  async update(fn: (current: T) => T): Promise<T> {
    this.value = fn(this.value);
    return this.value;
  }
  async reloadFromDisk(): Promise<void> {}
}

class TauriBackedStore<T extends object> implements PersistedStore<T> {
  private cached: T;

  private constructor(
    private readonly tauriStore: { get<V>(key: string): Promise<V | undefined>; set(key: string, value: unknown): Promise<void>; save(): Promise<void>; reload(): Promise<void> },
    private readonly key: string,
    private readonly defaults: T,
    initial: T,
  ) {
    this.cached = initial;
  }

  static async create<T extends object>(filename: string, key: string, defaults: T): Promise<TauriBackedStore<T>> {
    const { load } = await import("@tauri-apps/plugin-store");
    const tauriStore = await load(filename, { autoSave: true });
    const existing = await tauriStore.get<T>(key);
    const initial = existing ? { ...defaults, ...existing } : defaults;
    if (!existing) await tauriStore.set(key, initial);
    return new TauriBackedStore(tauriStore, key, defaults, initial);
  }

  get(): T { return this.cached; }

  async update(fn: (current: T) => T): Promise<T> {
    this.cached = fn(this.cached);
    await this.tauriStore.set(this.key, this.cached);
    await this.tauriStore.save();
    return this.cached;
  }

  async reloadFromDisk(): Promise<void> {
    await this.tauriStore.reload();
    const existing = await this.tauriStore.get<T>(this.key);
    if (existing !== undefined) {
      this.cached = { ...this.defaults, ...existing };
    }
  }
}

export async function createPersistedStore<T extends object>(filename: string, key: string, defaults: T): Promise<PersistedStore<T>> {
  if (!isTauriRuntime()) return new InMemoryStore<T>(defaults);
  try {
    return await TauriBackedStore.create(filename, key, defaults);
  } catch {
    // Store plugin unavailable for some reason (e.g. running in a webview without the plugin
    // registered) - fall back rather than crashing settings access entirely.
    return new InMemoryStore<T>(defaults);
  }
}
