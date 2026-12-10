import { apiClient } from "./client";
import type { DayReferenceOut, InstrumentOut, OptionChainOut, QuoteOut, SyncPageOut, WatchlistOut } from "./types";

/** Typed wrappers over docs/API_CONTRACT.md's REST surface - one function per endpoint, so call
 * sites never hand-build a path/query string. */

export function searchInstruments(q: string, limit = 25, instrumentType?: string): Promise<InstrumentOut[]> {
  return apiClient.get<InstrumentOut[]>("/api/universe/search", { q, limit, instrument_type: instrumentType });
}

export function getInstrumentsByIds(instrumentIds: number[]): Promise<InstrumentOut[]> {
  if (instrumentIds.length === 0) return Promise.resolve([]);
  return apiClient.get<InstrumentOut[]>("/api/universe/by-ids", { instrument_ids: instrumentIds.join(",") });
}

export function listUnderlyings(): Promise<string[]> {
  return apiClient.get<string[]>("/api/universe/underlyings");
}

export function getOptionChain(
  underlyingSymbol: string,
  expiry: string,
  day: string,
  intervalMinutes = 5,
  futureExpiry?: string,
  atmWindow?: number | null,
): Promise<OptionChainOut> {
  return apiClient.get<OptionChainOut>(`/api/option-chain/${encodeURIComponent(underlyingSymbol)}`, {
    expiry,
    day,
    interval_minutes: intervalMinutes,
    future_expiry: futureExpiry,
    atm_window: atmWindow ?? undefined,
  });
}

export function getFutureExpiries(underlyingSymbol: string): Promise<string[]> {
  return apiClient.get<string[]>(`/api/option-chain/${encodeURIComponent(underlyingSymbol)}/future-expiries`);
}

export function getOptionExpiries(underlyingSymbol: string, day?: string): Promise<string[]> {
  return apiClient.get<string[]>(`/api/history/expiries/${encodeURIComponent(underlyingSymbol)}`, { day });
}

export function getQuotes(instrumentIds: number[]): Promise<QuoteOut[]> {
  if (instrumentIds.length === 0) return Promise.resolve([]);
  return apiClient.get<QuoteOut[]>("/api/quotes", { instrument_ids: instrumentIds.join(",") });
}

export function getDayReference(instrumentIds: number[]): Promise<DayReferenceOut[]> {
  if (instrumentIds.length === 0) return Promise.resolve([]);
  return apiClient.get<DayReferenceOut[]>("/api/quotes/day-reference", { instrument_ids: instrumentIds.join(",") });
}

export interface ThresholdOut {
  oi_change_threshold_pct: number;
}

export function getThreshold(): Promise<ThresholdOut> {
  return apiClient.get<ThresholdOut>("/api/settings/threshold");
}

export function setThreshold(value: number): Promise<ThresholdOut> {
  return apiClient.put<ThresholdOut>("/api/settings/threshold", { oi_change_threshold_pct: value });
}

export interface UpstoxTokenStatusOut {
  configured: boolean;
  saved_at: string | null;
}

/** Never returns the token itself - only whether one is configured and when it was last saved
 * (see backend/app/api/routers/settings.py's own comment for why). */
export function getUpstoxTokenStatus(): Promise<UpstoxTokenStatusOut> {
  return apiClient.get<UpstoxTokenStatusOut>("/api/settings/upstox-token");
}

/** Saving triggers the backend to restart itself automatically to pick up the new token (see
 * api/routers/settings.py) - the engine is only ever built once at process startup, so a real
 * restart is what actually applies it; the backend just no longer needs a human to do that. */
export function setUpstoxToken(accessToken: string): Promise<UpstoxTokenStatusOut> {
  return apiClient.put<UpstoxTokenStatusOut>("/api/settings/upstox-token", { access_token: accessToken });
}

export function listWatchlists(): Promise<WatchlistOut[]> {
  return apiClient.get<WatchlistOut[]>("/api/watchlists");
}

export function setWatchlistMembers(watchlistId: number, instrumentIds: number[]): Promise<WatchlistOut> {
  return apiClient.put<WatchlistOut>(`/api/watchlists/${watchlistId}/members`, instrumentIds);
}

export function syncInstruments(since?: string, limit?: number): Promise<SyncPageOut> {
  return apiClient.get<SyncPageOut>("/api/sync/instruments", { since, limit });
}

export function syncSnapshots(instrumentIds: number[], since?: string, limit?: number): Promise<SyncPageOut> {
  return apiClient.get<SyncPageOut>("/api/sync/snapshots", { instrument_ids: instrumentIds.join(","), since, limit });
}

export function syncBuildupLabels(instrumentIds: number[], intervalMinutes = 5, since?: string, limit?: number): Promise<SyncPageOut> {
  return apiClient.get<SyncPageOut>("/api/sync/buildup_labels", {
    instrument_ids: instrumentIds.join(","),
    interval_minutes: intervalMinutes,
    since,
    limit,
  });
}

export interface CapitalFilter {
  sides?: string[];
  moneyness?: string[];
  buildups?: string[];
  direction?: "bullish" | "bearish";
}

export interface FilteredCapitalOut {
  total_bullish: number;
  total_bearish: number;
  call_bullish: number;
  call_bearish: number;
  put_bullish: number;
  put_bearish: number;
}

export function getFilteredCapital(params: {
  underlying_symbol: string;
  expiry: string;
  day: string;
  interval_minutes: number;
  future_expiry?: string;
  filters: CapitalFilter[];
}): Promise<FilteredCapitalOut> {
  return apiClient.post<FilteredCapitalOut>("/api/capital/filtered", params);
}
