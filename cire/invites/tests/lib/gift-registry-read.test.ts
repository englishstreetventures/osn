import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchGiftRegistrySummary } from "../../src/lib/gift-registry-read";

const API = "https://api.test";
const SLUG = "anita-and-ben";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const realFetch = globalThis.fetch;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => json({ ok: true }));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

function lastInit(): RequestInit {
  return (fetchMock.mock.calls.at(-1)?.[1] ?? {}) as RequestInit;
}

function lastUrl(): string {
  return String(fetchMock.mock.calls.at(-1)?.[0]);
}

describe("fetchGiftRegistrySummary", () => {
  it("reads the band's own summary with credentials and without cache", async () => {
    const summary = {
      headline: "Our list",
      message: null,
      intro: "We are saving for Kyoto.",
      previewImageNames: ["registry-a"],
    };
    fetchMock.mockResolvedValueOnce(json(summary));

    expect(await fetchGiftRegistrySummary(API, "a b/c")).toEqual({ kind: "ok", body: summary });
    expect(lastUrl()).toBe(`${API}/api/invite/a%20b%2Fc/registry/summary`);
    expect(lastInit()).toEqual({ credentials: "include", cache: "no-store" });
  });

  it.each([
    [401, "signed-out"],
    [404, "hidden"],
    [500, "error"],
  ])("reads a %i as %s", async (status, kind) => {
    fetchMock.mockResolvedValueOnce(json({ error: "refused" }, status));
    expect(await fetchGiftRegistrySummary(API, SLUG)).toEqual({ kind });
  });

  it.each([
    ["the network fails", () => Promise.reject(new TypeError("offline"))],
    ["the answer is not JSON", () => Promise.resolve(new Response("<html>"))],
  ])("returns an error value rather than throwing when %s", async (_why, answer) => {
    fetchMock.mockImplementationOnce(answer);
    expect(await fetchGiftRegistrySummary(API, SLUG)).toEqual({ kind: "error" });
  });
});
