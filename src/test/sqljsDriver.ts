import initSqlJs, { type Database as SqlJsDatabase } from "sql.js";
import type { SqlDriver } from "../lib/db/driver";

/**
 * Real embedded SQLite (via sql.js/WASM) implementing the same SqlDriver interface the Tauri SQL
 * plugin exposes at runtime. Used ONLY by tests - this is genuine SQL execution (schema DDL,
 * upserts, indexed queries all actually run against a real SQLite engine), not a hand-rolled
 * fake that could silently diverge from real SQLite behavior.
 */
export async function createSqljsDriver(): Promise<SqlDriver> {
  const SQL = await initSqlJs();
  const db: SqlJsDatabase = new SQL.Database();

  return {
    async execute(query: string, values: unknown[] = []) {
      const stmt = db.prepare(query);
      stmt.bind(values as never);
      stmt.step();
      stmt.free();
      return { rowsAffected: db.getRowsModified() };
    },
    async select<T>(query: string, values: unknown[] = []): Promise<T[]> {
      const stmt = db.prepare(query);
      stmt.bind(values as never);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      stmt.free();
      return rows;
    },
    async close() {
      db.close();
    },
  };
}
