import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError, type FetchLike } from "./client";

vi.mock("../settings/config", () => ({
  resolveHttpBaseUrl: async () => "http://backend.test:8000",
  resolveBearerToken: async () => "secret-token",
}));

describe("ApiClient - the desktop <-> backend REST communication layer", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
  });

  it("attaches the bearer token to every request per docs/API_CONTRACT.md", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: "ok" }), text: async () => "" });
    const client = new ApiClient(fetchMock as unknown as FetchLike);

    await client.get("/api/health");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret-token");
  });

  it("builds the URL against the configured backend base + query params", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => [], text: async () => "" });
    const client = new ApiClient(fetchMock as unknown as FetchLike);

    await client.get("/api/universe/search", { q: "NIFTY", limit: 5 });

    const [url] = fetchMock.mock.calls[0];
    expect(url).toBe("http://backend.test:8000/api/universe/search?q=NIFTY&limit=5");
  });

  it("omits undefined query params rather than sending literal 'undefined'", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => [], text: async () => "" });
    const client = new ApiClient(fetchMock as unknown as FetchLike);

    await client.get("/api/sync/instruments", { since: undefined, limit: 100 });

    const [url] = fetchMock.mock.calls[0];
    expect(url).toBe("http://backend.test:8000/api/sync/instruments?limit=100");
  });

  it("a non-2xx response raises ApiError with the status code, not a silently-parsed half payload", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401, json: async () => ({}), text: async () => "Invalid or missing bearer token" });
    const client = new ApiClient(fetchMock as unknown as FetchLike);

    await expect(client.get("/api/watchlists")).rejects.toBeInstanceOf(ApiError);
    await expect(client.get("/api/watchlists")).rejects.toMatchObject({ status: 401 });
  });

  it("PUT sends a JSON body with Content-Type set", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => "" });
    const client = new ApiClient(fetchMock as unknown as FetchLike);

    await client.put("/api/settings/threshold", { oi_change_threshold_pct: 12.5 });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual({ oi_change_threshold_pct: 12.5 });
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });
});
