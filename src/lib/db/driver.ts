/**
 * The subset of @tauri-apps/plugin-sql's Database interface the local cache depends on. Written
 * against this (not the concrete plugin class) so tests can run against a real embedded SQLite
 * engine (sql.js, see src/test/sqljsDriver.ts) without the Tauri runtime - genuine SQL execution
 * in tests, not a hand-rolled fake that could silently diverge from real SQLite semantics.
 */
export interface SqlDriver {
  execute(query: string, values?: unknown[]): Promise<{ rowsAffected: number }>;
  select<T>(query: string, values?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

let realDbPromise: Promise<SqlDriver> | null = null;

/** Real driver, used only at runtime (never by tests) - lazy-loads the Tauri SQL plugin so
 * importing this module never fails outside the Tauri runtime. */
export async function openRealDatabase(path = "sqlite:buildup_cache.db"): Promise<SqlDriver> {
  if (!realDbPromise) {
    realDbPromise = (async () => {
      const Database = (await import("@tauri-apps/plugin-sql")).default;
      const db = await Database.load(path);
      return {
        execute: (query: string, values?: unknown[]) => db.execute(query, values),
        select: <T>(query: string, values?: unknown[]) => db.select<T>(query, values),
        close: () => db.close().then(() => undefined),
      } satisfies SqlDriver;
    })();
  }
  return realDbPromise;
}
