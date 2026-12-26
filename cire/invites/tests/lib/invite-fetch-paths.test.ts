import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchInvite, fetchInviteForQueryRoute } from "../../src/lib/invite";

afterEach(() => vi.unstubAllGlobals());

const FETCHERS = [
  ["fetchInvite", fetchInvite],
  ["fetchInviteForQueryRoute", fetchInviteForQueryRoute],
] as const;

function stubApi() {
  const fetchMock = vi.fn(async () => Response.json({ frameId: "classic" }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe.each(FETCHERS)("%s", (_name, fetcher) => {
  it.each([
    "sitemap.xml",
    "ads.txt",
    "manifest.json",
    "wp-login.php",
    ".env",
    "..",
    "smith-and-lee-4f9a1c.",
  ])("answers not-found for %s without asking cire-api", async (slug) => {
    const fetchMock = stubApi();
    expect(await fetcher(slug)).toEqual({ kind: "not-found" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    "smith-and-lee-4f9a1c",
    "wedding-0b12de",
    "cire-wedding",
    "wed_0f8b6c2d9a1e4b7c8d5f3a2e1c0b9d8e",
    "Smith_Lee",
  ])("asks cire-api for %s", async (slug) => {
    const fetchMock = stubApi();
    expect((await fetcher(slug)).kind).toBe("ok");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
