import { setImmediate as nextEventLoopTurn } from "node:timers/promises";

import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noteClaimed } from "../../../src/components/claim-session";
import { GiftRegistryPage } from "../../../src/components/gift-registry/GiftRegistryPage";
import { fetchGiftRegistry, giftListHeadScript } from "../../../src/lib/gift-registry";

const API = "https://api.test";
const SLUG = "anita-and-ben";
const LIST_URL = `${API}/api/invite/${SLUG}/registry`;

const list = (headline: string) =>
  Response.json({ headline, message: null, cashGiftsEnabled: false, currency: "AUD", items: [] });

const realFetch = globalThis.fetch;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

function runHeadScript(slug = SLUG): void {
  // oxlint-disable-next-line no-new-func, no-implied-eval -- the page runs this text in its head
  new Function(giftListHeadScript(API, slug))();
}

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>(async () => list("From the network"));
  globalThis.fetch = fetchMock;
});

afterEach(async () => {
  cleanup();
  await fetchGiftRegistry(API, SLUG);
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

describe("the list read sent from the document head", () => {
  it("asks for this wedding's list, credentialed and past every cache", () => {
    runHeadScript();
    expect(fetchMock.mock.calls).toEqual([
      [LIST_URL, { credentials: "include", cache: "no-store" }],
    ]);
  });

  it("keeps a slug from the address inside the script", () => {
    const slug = `</script><script>"');\\\u2028alert(1)//`;
    const script = giftListHeadScript(API, slug);
    expect(script).not.toMatch(/[<>\u2028]/);
    runHeadScript(slug);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${API}/api/invite/${encodeURIComponent(slug)}/registry`,
    ]);
  });

  it("is the page's first read, and only that one: the next goes to the network", async () => {
    fetchMock.mockResolvedValueOnce(list("From the head"));
    runHeadScript();
    expect(await fetchGiftRegistry(API, SLUG)).toMatchObject({
      kind: "ok",
      registry: { headline: "From the head" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await fetchGiftRegistry(API, SLUG)).toMatchObject({
      kind: "ok",
      registry: { headline: "From the network" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(LIST_URL, {
      credentials: "include",
      cache: "no-store",
    });
  });

  it("falls through to one network read when it failed to arrive", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    runHeadScript();
    await nextEventLoopTurn();
    expect(await fetchGiftRegistry(API, SLUG)).toMatchObject({
      kind: "ok",
      registry: { headline: "From the network" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("opens the gift page without a second read, and a session change reads afresh", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Unauthorized" }, { status: 401 }));
    runHeadScript();
    const { container } = render(() => (
      <GiftRegistryPage apiUrl={API} slug={SLUG} inviteHref={`/${SLUG}`} />
    ));
    await waitFor(() => expect(container.querySelector("[data-gift-locked]")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    noteClaimed();

    await screen.findByText("The couple haven’t added any gifts yet.");
    expect(fetchMock.mock.calls.filter(([url]) => url === LIST_URL)).toHaveLength(2);
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  });
});
