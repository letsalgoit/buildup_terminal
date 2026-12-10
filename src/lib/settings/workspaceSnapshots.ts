import type { PersistedStore } from "./persistedStore";
import { createPersistedStore } from "./persistedStore";
import type { PopoutEntry, PopoutPosition } from "./popoutRegistry";

export type WindowSnapshotEntry = Pick<
  PopoutEntry,
  "kind" | "symbol" | "expiry" | "futExpiry" | "date" | "interval" | "mode" |
  "strikeWindow" | "callBuildupFilter" | "putBuildupFilter" | "timeFrom" | "timeTo"
> & Partial<PopoutPosition>;

export interface WorkspaceSnapshot {
  name: string;
  windows: WindowSnapshotEntry[];
  createdAt: string;
}

export interface WorkspaceSnapshotsData {
  snapshots: WorkspaceSnapshot[];
}

const STORE_FILE = "settings.json";
const STORE_KEY = "workspace-snapshots";

class WorkspaceSnapshotStore {
  private data: WorkspaceSnapshotsData = { snapshots: [] };
  private loaded = false;
  private listeners = new Set<() => void>();
  private storePromise: Promise<PersistedStore<WorkspaceSnapshotsData>> | null = null;

  private store(): Promise<PersistedStore<WorkspaceSnapshotsData>> {
    if (!this.storePromise) {
      this.storePromise = createPersistedStore<WorkspaceSnapshotsData>(STORE_FILE, STORE_KEY, { snapshots: [] });
    }
    return this.storePromise;
  }

  get(): WorkspaceSnapshotsData { return this.data; }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    for (const cb of this.listeners) cb();
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    const store = await this.store();
    const raw = store.get();
    this.data = { snapshots: raw?.snapshots ?? [] };
    this.loaded = true;
    this.notify();
  }

  async saveSnapshot(
    name: string,
    windows: Array<Partial<PopoutEntry> & Partial<PopoutPosition> & { kind: "chain" | "buildup-oi" }>
  ): Promise<void> {
    const entries: WindowSnapshotEntry[] = windows.map((w) => ({
      kind: w.kind,
      symbol: w.symbol ?? null,
      expiry: w.expiry ?? null,
      futExpiry: w.futExpiry ?? null,
      date: w.date ?? null,
      interval: w.interval ?? 5,
      mode: w.mode ?? "live",
      strikeWindow: w.strikeWindow ?? null,
      callBuildupFilter: w.callBuildupFilter ?? [],
      putBuildupFilter: w.putBuildupFilter ?? [],
      timeFrom: w.timeFrom ?? "00:00",
      timeTo: w.timeTo ?? "23:59",
      ...(w.x != null ? { x: w.x } : {}),
      ...(w.y != null ? { y: w.y } : {}),
      ...(w.width != null ? { width: w.width } : {}),
      ...(w.height != null ? { height: w.height } : {}),
    }));
    const snapshot: WorkspaceSnapshot = { name, windows: entries, createdAt: new Date().toISOString() };
    const store = await this.store();
    await store.update((cur) => {
      const existing = cur.snapshots?.filter((s) => s.name !== name) ?? [];
      return { snapshots: [...existing, snapshot] };
    });
    this.data = store.get();
    this.notify();
  }

  async deleteSnapshot(name: string): Promise<void> {
    const store = await this.store();
    await store.update((cur) => ({
      snapshots: (cur.snapshots ?? []).filter((s) => s.name !== name),
    }));
    this.data = store.get();
    this.notify();
  }

  getSnapshot(name: string): WorkspaceSnapshot | null {
    return this.data.snapshots.find((s) => s.name === name) ?? null;
  }
}

export const workspaceSnapshotStore = new WorkspaceSnapshotStore();
