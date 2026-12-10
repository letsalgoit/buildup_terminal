import { getQuotes } from "../lib/api/endpoints";
import { liveConnection } from "../lib/live/singleton";
import { QuotesFallbackManager } from "../lib/api/quotesFallback";
import { openRealDatabase } from "../lib/db/driver";
import { initSchema } from "../lib/db/sqlite";
import type { SqlDriver } from "../lib/db/driver";

export { liveConnection };

/** The one QuotesFallbackManager for the whole app - mirrors liveConnection's own singleton
 * discipline, so REST-fallback polling is deduplicated across windows the same way live WS
 * subscriptions are. */
export const quotesFallbackManager = new QuotesFallbackManager({
  fetchQuotes: getQuotes,
  intervalMs: 5000, // matches backend REST_FALLBACK_POLL_INTERVAL_SECONDS default (see .env.example)
});

let dbPromise: Promise<SqlDriver> | null = null;

/** The one local SQLite cache handle for the whole app. Schema is applied idempotently on first
 * access (CREATE TABLE IF NOT EXISTS - see lib/db/schema.ts), so calling this repeatedly from
 * multiple windows is safe. */
export function getDb(): Promise<SqlDriver> {
  if (!dbPromise) {
    dbPromise = openRealDatabase().then(async (driver) => {
      await initSchema(driver);
      return driver;
    });
  }
  return dbPromise;
}
