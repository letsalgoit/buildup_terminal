import type { SyncPageOut } from "../api/types";

export type PageFetcher = (since: string | undefined) => Promise<SyncPageOut>;
export type PageHandler = (items: Record<string, unknown>[]) => Promise<void>;

/**
 * Generic watermark-paging loop for any /api/sync/* endpoint, per docs/SYNC_CONTRACT.md:
 * "has_more: true means the client must immediately request the next page at the same
 * next_watermark boundary before doing anything else with this page's data." This function is
 * that loop - callers only provide how to fetch one page and what to do with its items.
 *
 * Returns the final watermark to persist. Never mutates `since` itself - the caller owns
 * persistence (SQLite `sync_state` table, see lib/db/sqlite.ts), so a crash mid-sync simply
 * resumes from whatever was last durably persisted, not from an in-memory cursor that's gone.
 */
export async function syncAllPages(fetchPage: PageFetcher, since: string | undefined, onPage: PageHandler): Promise<string> {
  let cursor = since;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const page = await fetchPage(cursor);
    if (page.items.length > 0) await onPage(page.items);
    cursor = page.next_watermark;
    if (!page.has_more) break;
  }
  return cursor;
}
