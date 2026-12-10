/**
 * Connection settings (backend base URL + bearer token) - the desktop client's half of
 * docs/API_CONTRACT.md's auth contract. Persisted via tauri-plugin-store when running inside the
 * Tauri shell; falls back to an in-memory store outside it (Vitest, a plain browser preview)
 * so every module that reads settings stays testable without mocking Tauri globals everywhere.
 */
import { PersistedStore, createPersistedStore } from "./persistedStore";

export interface ConnectionSettings {
  /** e.g. "http://127.0.0.1:8000" - no trailing slash, no scheme-specific ws:// substitution
   * baked in here; callers derive the ws(s):// URL from this (see resolveWsUrl below). */
  httpBaseUrl: string;
  bearerToken: string;
}

const DEFAULTS: ConnectionSettings = {
  httpBaseUrl: "http://127.0.0.1:8000",
  bearerToken: "",
};

const STORE_KEY = "connection-settings";

let storePromise: Promise<PersistedStore<ConnectionSettings>> | null = null;

function getStore(): Promise<PersistedStore<ConnectionSettings>> {
  if (!storePromise) {
    storePromise = createPersistedStore<ConnectionSettings>("settings.json", STORE_KEY, DEFAULTS);
  }
  return storePromise;
}

export async function getConnectionSettings(): Promise<ConnectionSettings> {
  const store = await getStore();
  return store.get();
}

export async function setConnectionSettings(patch: Partial<ConnectionSettings>): Promise<ConnectionSettings> {
  const store = await getStore();
  return store.update((current) => ({ ...current, ...patch }));
}

export function httpToWsUrl(httpBaseUrl: string): string {
  if (httpBaseUrl.startsWith("https://")) return "wss://" + httpBaseUrl.slice("https://".length);
  if (httpBaseUrl.startsWith("http://")) return "ws://" + httpBaseUrl.slice("http://".length);
  return httpBaseUrl;
}

/**
 * Full `/ws/live?token=...` URL. Query-param auth (not an Authorization header) is used
 * deliberately - a native WebView's WebSocket implementation (WebView2/WebKit, whichever Tauri
 * uses per-OS) follows the standard browser WebSocket API, which has no mechanism to set custom
 * handshake headers; the backend's api/auth.py::authenticate_websocket already accepts this
 * exact fallback for that reason.
 */
export async function resolveLiveWsUrl(): Promise<string> {
  const { httpBaseUrl, bearerToken } = await getConnectionSettings();
  const wsBase = httpToWsUrl(httpBaseUrl);
  return `${wsBase}/ws/live?token=${encodeURIComponent(bearerToken)}`;
}

export async function resolveHttpBaseUrl(): Promise<string> {
  const { httpBaseUrl } = await getConnectionSettings();
  return httpBaseUrl;
}

export async function resolveBearerToken(): Promise<string> {
  const { bearerToken } = await getConnectionSettings();
  return bearerToken;
}
