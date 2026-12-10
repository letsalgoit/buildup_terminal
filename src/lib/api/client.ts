import { resolveBearerToken, resolveHttpBaseUrl } from "../settings/config";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

/**
 * Thin REST client for docs/API_CONTRACT.md. Every request carries the bearer token; every
 * non-2xx response raises ApiError rather than returning a half-valid payload. `fetchFn` is
 * injectable (defaults to global fetch) so tests can exercise call sites without a real network.
 */
const defaultFetch: FetchLike = (input, init) => fetch(input, init) as unknown as ReturnType<FetchLike>;

export class ApiClient {
  // NEVER default this to a bare `fetch` reference (`fetch as unknown as FetchLike`) - calling
  // it as `this.fetchFn(...)` rebinds `this` to the ApiClient instance, and the native fetch
  // implementation requires `this` to be Window/WorkerGlobalScope, throwing "Illegal invocation"
  // / "Can only call Window.fetch on instances of Window" on every single request. Confirmed as
  // a real bug via an actual Tauri GUI launch (every API call failed silently in the console) -
  // vitest's own fetchFn mocks never caught this since a mock doesn't care about `this` binding.
  // The arrow-function wrapper below calls the global `fetch` directly (never through `this`),
  // which sidesteps the binding requirement entirely.
  constructor(private readonly fetchFn: FetchLike = defaultFetch) {}

  async get<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
    return this.request<T>("GET", path, params);
  }

  async post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("POST", path, undefined, body);
  }

  async put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("PUT", path, undefined, body);
  }

  private async request<T>(method: string, path: string, params?: Record<string, string | number | undefined>, body?: unknown): Promise<T> {
    const baseUrl = await resolveHttpBaseUrl();
    const token = await resolveBearerToken();
    const url = new URL(path.replace(/^\//, ""), baseUrl.endsWith("/") ? baseUrl : baseUrl + "/");
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }

    const resp = await this.fetchFn(url.toString(), {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      throw new ApiError(resp.status, `${method} ${path} failed: ${resp.status} ${text}`);
    }
    return (await resp.json()) as T;
  }
}

export const apiClient = new ApiClient();
