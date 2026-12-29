import { setImmediate as nextEventLoopTurn } from "node:timers/promises";

import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noteClaimed } from "../../../src/components/claim-session";
import { GiftRegistryPage } from "../../../src/components/gift-registry/GiftRegistryPage";
import {
  fetchGiftRegistry,
  fetchGiftRegistryHousehold,
  giftListHeadScript,
} from "../../../src/lib/gift-registry";

const API = "https://api.test";
const SLUG = "anita-and-ben";
const LIST_URL = `${API}/api/invite/${SLUG}/registry`;
const HOUSEHOLD_URL = `${LIST_URL}/mine`;
const GIFT_READ = { credentials: "include", cache: "no-store" };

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
  window.cireGiftHousehold = undefined;
  document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  document.cookie = "not_cire_claimed=; Path=/; Max-Age=0";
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
  });

  it("leaves nothing unhandled when it fails before the page has asked", async () => {
    let sends = 0;
    globalThis.fetch = async () => {
      sends += 1;
      if (sends === 1) throw new TypeError("offline");
      return list("From the network");
    };
    runHeadScript();
    await nextEventLoopTurn();
    expect(await fetchGiftRegistry(API, SLUG)).toMatchObject({
      kind: "ok",
      registry: { headline: "From the network" },
    });
    expect(sends).toBe(2);
  });
});

describe("the household read sent from the document head", () => {
  const household = (itemId: string) =>
    Response.json({
      claims: [{ itemId, quantity: 1, status: "reserved", note: null, displayName: null }],
    });

  function claimed(): void {
    document.cookie = "cire_claimed=plus-one; Path=/";
  }

  it("leaves beside the list read in a browser that has claimed", () => {
    claimed();
    runHeadScript();
    expect(fetchMock.mock.calls).toEqual([
      [LIST_URL, GIFT_READ],
      [HOUSEHOLD_URL, GIFT_READ],
    ]);
  });

  it("is not sent for a cookie that only ends in the hint's name", () => {
    document.cookie = "not_cire_claimed=1; Path=/";
    runHeadScript();
    expect(fetchMock.mock.calls).toEqual([[LIST_URL, GIFT_READ]]);
  });

  it("is the page's first household read, and only that one", async () => {
    claimed();
    fetchMock.mockResolvedValueOnce(list("From the head"));
    fetchMock.mockResolvedValueOnce(household("from-the-head"));
    fetchMock.mockResolvedValueOnce(household("from-the-network"));
    runHeadScript();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await fetchGiftRegistryHousehold(API, SLUG)).toMatchObject({
      kind: "ok",
      household: { claims: [{ itemId: "from-the-head" }] },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await fetchGiftRegistryHousehold(API, SLUG)).toMatchObject({
      kind: "ok",
      household: { claims: [{ itemId: "from-the-network" }] },
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenLastCalledWith(HOUSEHOLD_URL, GIFT_READ);
  });

  it("falls through to one network read, with nothing unhandled, when it failed to arrive", async () => {
    claimed();
    const sent: string[] = [];
    globalThis.fetch = async (input) => {
      sent.push(String(input));
      if (sent.length === 2) throw new TypeError("offline");
      return sent.length === 1 ? list("From the head") : household("from-the-network");
    };
    runHeadScript();
    await nextEventLoopTurn();
    expect(await fetchGiftRegistryHousehold(API, SLUG)).toMatchObject({ kind: "ok" });
    expect(sent).toEqual([LIST_URL, HOUSEHOLD_URL, HOUSEHOLD_URL]);
  });

  it("opens the gift page with the two head reads and no third", async () => {
    claimed();
    fetchMock.mockResolvedValueOnce(list("From the head"));
    fetchMock.mockResolvedValueOnce(
      Response.json({ claims: [], shippingAddress: "12 Banksia Lane" }),
    );
    runHeadScript();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    render(() => <GiftRegistryPage apiUrl={API} slug={SLUG} inviteHref={`/${SLUG}`} />);
    await screen.findByText("12 Banksia Lane");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("is let go by a page that finds the hint gone, so a later claim reads afresh", async () => {
    claimed();
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Unauthorized" }, { status: 401 }));
    fetchMock.mockResolvedValueOnce(
      Response.json({ claims: [], shippingAddress: "From the head" }),
    );
    runHeadScript();
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    const { container } = render(() => (
      <GiftRegistryPage apiUrl={API} slug={SLUG} inviteHref={`/${SLUG}`} />
    ));
    await waitFor(() => expect(container.querySelector("[data-gift-locked]")).toBeTruthy());

    noteClaimed();

    await screen.findByText("The couple haven’t added any gifts yet.");
    expect(fetchMock.mock.calls.filter(([url]) => url === HOUSEHOLD_URL)).toHaveLength(2);
    expect(screen.queryByText("From the head")).toBeNull();
  });
});
