import { setImmediate as nextEventLoopTurn } from "node:timers/promises";

import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noteClaimed, signOut } from "../../../src/components/claim-session";
import {
  giftRegistryWriteMessage,
  GiftRegistryPage,
  type GiftRegistryPageProps,
} from "../../../src/components/gift-registry/GiftRegistryPage";
import type {
  GiftRegistry,
  GiftRegistryFund,
  GiftRegistryItem,
} from "../../../src/lib/gift-registry-read";

const API = "https://api.test";
const SLUG = "anita-and-ben";
const INVITE_HREF = `/${SLUG}`;

function item(overrides: Partial<GiftRegistryItem> = {}): GiftRegistryItem {
  return {
    id: "gi-1",
    kind: "product",
    title: "Copper pan",
    description: null,
    imageName: null,
    imageCrop: null,
    externalUrl: null,
    priceMinor: null,
    quantityWanted: 2,
    quantityClaimed: 1,
    category: null,
    sortOrder: 0,
    ...overrides,
  };
}

function registry(overrides: Partial<GiftRegistry> = {}): GiftRegistry {
  return {
    headline: null,
    message: null,
    cashGiftsEnabled: false,
    currency: "AUD",
    items: [item()],
    ...overrides,
  };
}

const HONEYMOON: GiftRegistryFund = {
  id: "fund-honeymoon",
  title: "Honeymoon in Kyoto",
  description: "Trains, temples and a very good dinner.",
  imageName: "registry-honeymoon",
  imageCrop: null,
  sortOrder: 1,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function routedFetch(routes: {
  list?: Response[];
  mine?: Response[];
  claim?: Response[];
  release?: Response[];
  contribute?: Response[];
}) {
  const queues = {
    list: [...(routes.list ?? [json(registry())])],
    mine: [...(routes.mine ?? [json({ claims: [] })])],
    claim: [...(routes.claim ?? [json({ ok: true })])],
    release: [...(routes.release ?? [json({ ok: true })])],
    contribute: [
      ...(routes.contribute ?? [json({ url: "https://checkout.stripe.com/c/pay/cs_1" })]),
    ],
  };
  const calls: { url: string; method: string; credentials?: RequestCredentials }[] = [];

  const take = (key: keyof typeof queues) => {
    const queue = queues[key];
    const next = queue.length > 1 ? queue.shift() : queue[0];
    return (next as Response).clone();
  };

  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, credentials: init?.credentials });
    if (url.endsWith("/claim")) return take(method === "DELETE" ? "release" : "claim");
    if (url.endsWith("/contribute")) return take("contribute");
    if (url.endsWith("/registry/mine")) return take("mine");
    return take("list");
  });

  globalThis.fetch = mock as unknown as typeof fetch;
  return { mock, calls };
}

function renderPage(props: Partial<GiftRegistryPageProps> = {}) {
  return render(() => (
    <GiftRegistryPage apiUrl={API} slug={SLUG} inviteHref={INVITE_HREF} {...props} />
  ));
}

function whenListed() {
  return screen.findByText("Copper pan");
}

function setClaimedHint() {
  document.cookie = "cire_claimed=1; Path=/";
}

const realFetch = globalThis.fetch;

beforeEach(() => {
  setClaimedHint();
});

afterEach(() => {
  cleanup();
  resetToasts();
  window.history.replaceState({}, "", "/anita-and-ben/registry");
  document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

describe("the gate", () => {
  it("sends a visitor with no claim to the invitation, and shows them no list", async () => {
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    routedFetch({
      list: [json({ error: "Unauthorized" }, 401)],
      mine: [json({ error: "Unauthorized" }, 401)],
    });
    const { container } = renderPage();

    await waitFor(() => expect(container.querySelector("[data-gift-locked]")).toBeTruthy());
    expect(screen.getByRole("link", { name: "Open the invitation" }).getAttribute("href")).toBe(
      INVITE_HREF,
    );
    expect(container.querySelector("[data-gift-item]")).toBeNull();
    expect(container.textContent).not.toContain("Copper pan");
    expect(container.querySelector("[data-gift-unreachable]")).toBeNull();
  });

  it("opens without a reload when the session arrives in this tab", async () => {
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    routedFetch({
      list: [json({ error: "Unauthorized" }, 401), json(registry())],
      mine: [json({ error: "Unauthorized" }, 401), json({ claims: [] })],
    });
    const { container } = renderPage();
    await waitFor(() => expect(container.querySelector("[data-gift-locked]")).toBeTruthy());

    setClaimedHint();
    noteClaimed();

    await whenListed();
    expect(container.querySelector("[data-gift-locked]")).toBeNull();
  });
});

function heldFetch() {
  const held: { list: ((answer: Response) => void)[]; mine: ((answer: Response) => void)[] } = {
    list: [],
    mine: [],
  };
  globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/signout")) return Promise.resolve(new Response(null, { status: 204 }));
    if (url.endsWith("/claim")) return Promise.resolve(json({ error: "Unauthorized" }, 401));
    return new Promise<Response>((resolve) => {
      (url.endsWith("/mine") ? held.mine : held.list).push(resolve);
    });
  });
  return held;
}

const RESERVED = {
  claims: [{ itemId: "gi-1", quantity: 1, status: "reserved", note: null, displayName: null }],
};

describe("the list and the household's reservations, painted together", () => {
  it("holds the list while the household read is out, and calls no session ended", async () => {
    const held = heldFetch();
    const { container } = renderPage();
    held.list[0]!(json(registry()));
    await nextEventLoopTurn();
    expect(container.querySelector("[data-gift-waiting]")).toBeTruthy();
    expect(container.querySelector("[data-gift-item]")).toBeNull();
    expect(container.querySelector("[data-gift-signed-out]")).toBeNull();

    held.mine[0]!(json({ claims: [] }));
    await screen.findByRole("button", { name: "Reserve" });
    expect(container.querySelector("[data-gift-signed-out]")).toBeNull();
    expect(container.querySelector("[data-gift-household-failed]")).toBeNull();
  });

  it("paints the list without the household read once that has kept it waiting too long", async () => {
    vi.useFakeTimers();
    try {
      const held = heldFetch();
      const { container } = renderPage();
      held.list[0]!(json(registry()));
      await vi.advanceTimersByTimeAsync(2_900);
      expect(container.querySelector("[data-gift-item]")).toBeNull();
      await vi.advanceTimersByTimeAsync(200);
      expect(container.querySelector("[data-gift-item]")).toBeTruthy();
      expect(container.querySelector("[data-gift-signed-out]")).toBeNull();
      expect(container.querySelector("[data-gift-household-failed]")).toBeNull();

      held.mine[0]!(json({ claims: [] }));
      await vi.advanceTimersByTimeAsync(0);
      expect(screen.getByRole("button", { name: "Reserve" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["answers an error", () => Promise.resolve(json({}, 500))],
    ["never arrives", () => Promise.reject(new TypeError("offline"))],
  ])("paints the list, and says what could not be checked, when it %s", async (_how, mine) => {
    globalThis.fetch = vi.fn((input: RequestInfo | URL) =>
      String(input).endsWith("/mine") ? mine() : Promise.resolve(json(registry())),
    );
    const { container } = renderPage();
    await whenListed();
    expect(container.querySelector("[data-gift-household-failed]")?.textContent).toBe(
      "Error: Could not check your reservations. Refresh the page to reserve a gift.",
    );
    expect(container.querySelector("[data-gift-signed-out]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reserve" })).toBeNull();
  });

  it.each([
    ["locked", 401, "[data-gift-locked]"],
    ["closed", 404, "[data-gift-closed]"],
    ["failed", 500, "[data-gift-unreachable]"],
  ])("says a %s list at once, whatever the household read does", async (_what, status, shown) => {
    const held = heldFetch();
    const { container } = renderPage();
    held.list[0]!(json({}, status));
    await waitFor(() => expect(container.querySelector(shown)).toBeTruthy());
  });
});

describe("an answer that is no longer wanted", () => {
  it("drops both reads that were out when the guest signed out", async () => {
    const held = heldFetch();
    const { container } = renderPage();
    await waitFor(() => expect(held.mine).toHaveLength(1));

    await signOut(API);
    await waitFor(() => expect(container.querySelector("[data-gift-locked]")).toBeTruthy());
    held.mine[0]!(json(RESERVED));
    for (const answer of held.list) answer(json(registry()));
    await nextEventLoopTurn();

    expect(container.querySelector("[data-gift-locked]")).toBeTruthy();
    expect(container.textContent).not.toContain("Copper pan");
  });

  it("keeps the newer read's list and reservations when the older ones land last", async () => {
    const held = heldFetch();
    const { container } = renderPage();
    await waitFor(() => expect(held.mine).toHaveLength(1));
    noteClaimed();
    await waitFor(() => expect(held.mine).toHaveLength(2));

    held.list[1]!(json(registry({ message: "The newer list." })));
    held.mine[1]!(json(RESERVED));
    await screen.findByText("The newer list.");
    held.list[0]!(json(registry({ message: "The older list." })));
    held.mine[0]!(json({ claims: [] }));
    await nextEventLoopTurn();

    expect(screen.getByText("The newer list.")).toBeTruthy();
    expect(container.querySelector("[data-gift-claimed-count]")?.textContent).toBe(
      "You reserved 1 gift",
    );
  });

  it("calls no session ended while a claim in this tab is being checked", async () => {
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    const held = heldFetch();
    const { container } = renderPage();
    held.list[0]!(json({ error: "Unauthorized" }, 401));
    await waitFor(() => expect(container.querySelector("[data-gift-locked]")).toBeTruthy());

    noteClaimed();
    await waitFor(() => expect(held.mine).toHaveLength(1));
    held.list[1]!(json(registry()));
    await nextEventLoopTurn();
    expect(container.querySelector("[data-gift-signed-out]")).toBeNull();

    held.mine[0]!(json({ claims: [] }));
    await screen.findByRole("button", { name: "Reserve" });
  });

  it("stays locked when the guest signs out while the list waits on the household read", async () => {
    const held = heldFetch();
    const { container } = renderPage();
    held.list[0]!(json(registry()));
    await nextEventLoopTurn();

    await signOut(API);
    await waitFor(() => expect(container.querySelector("[data-gift-locked]")).toBeTruthy());
    held.mine[0]!(json(RESERVED));
    await nextEventLoopTurn();

    expect(container.querySelector("[data-gift-locked]")).toBeTruthy();
    expect(container.textContent).not.toContain("Copper pan");
  });

  it("drops the list asked for before a sign-out once the guest has claimed again", async () => {
    const held = heldFetch();
    const { container } = renderPage();
    await waitFor(() => expect(held.list).toHaveLength(1));
    await signOut(API);
    noteClaimed();
    await waitFor(() => expect(held.list).toHaveLength(2));

    held.mine[1]!(json({ claims: [] }));
    held.list[1]!(json(registry({ message: "The newer list." })));
    await screen.findByText("The newer list.");
    held.list[0]!(json(registry({ message: "The older list." })));
    await nextEventLoopTurn();

    expect(container.textContent).toContain("The newer list.");
    expect(container.textContent).not.toContain("The older list.");
  });

  it("drops the reservations asked for before a claim found the session over", async () => {
    const held = heldFetch();
    const { container } = renderPage();
    held.list[0]!(json(registry()));
    held.mine[0]!(json({ claims: [] }));
    fireEvent.click(await screen.findByRole("button", { name: "Reserve" }));
    noteClaimed();
    await waitFor(() => expect(held.mine).toHaveLength(2));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await waitFor(() => expect(container.querySelector("[data-gift-signed-out]")).toBeTruthy());

    noteClaimed();
    await waitFor(() => expect(held.mine).toHaveLength(3));
    held.mine[2]!(json(RESERVED));
    await screen.findByText("You reserved 1 gift");
    held.mine[1]!(json({ claims: [] }));
    await nextEventLoopTurn();

    expect(screen.getByText("You reserved 1 gift")).toBeTruthy();
  });
});

describe("a read repeated while the list is on screen", () => {
  it("shows the newer list at once, and keeps the household's reservations while they are read", async () => {
    const held = heldFetch();
    const { container } = renderPage();
    held.list[0]!(json(registry()));
    held.mine[0]!(json(RESERVED));
    await screen.findByRole("button", { name: "Release" });

    noteClaimed();
    await waitFor(() => expect(held.mine).toHaveLength(2));
    held.list[1]!(json(registry({ message: "The newer list." })));
    await nextEventLoopTurn();

    expect(container.textContent).toContain("The newer list.");
    expect(screen.getByRole("button", { name: "Release" })).toBeTruthy();
    expect(container.querySelector("[data-gift-claimed-count]")?.textContent).toBe(
      "You reserved 1 gift",
    );
  });

  it.each([
    ["the session has ended", 401, "[data-gift-signed-out]"],
    ["the reservations could not be checked", 500, "[data-gift-household-failed]"],
  ])("takes down the note that %s while it asks again", async (_what, status, note) => {
    const held = heldFetch();
    const { container } = renderPage();
    held.list[0]!(json(registry()));
    held.mine[0]!(json({}, status));
    await waitFor(() => expect(container.querySelector(note)).toBeTruthy());

    noteClaimed();
    await waitFor(() => expect(container.querySelector(note)).toBeNull());
    expect(held.mine).toHaveLength(2);
    expect(container.querySelector("[data-gift-item]")).toBeTruthy();
  });
});

describe("what the page paints", () => {
  it("names the wait rather than showing an empty frame", () => {
    routedFetch({});
    const { container } = renderPage();
    expect(container.querySelector("[data-gift-waiting]")?.textContent).toBe(
      "Opening the couple’s list…",
    );
  });

  it("calls no list empty before it has one: neither while it waits nor when the read fails", async () => {
    const held = heldFetch();
    const { container } = renderPage();
    await waitFor(() => expect(held.list).toHaveLength(1));
    expect(container.textContent).not.toContain("haven’t added any gifts");

    held.list[0]!(json({}, 500));
    await waitFor(() => expect(container.querySelector("[data-gift-unreachable]")).toBeTruthy());
    expect(container.textContent).not.toContain("haven’t added any gifts");
  });

  it.each([
    ["locked", 401, "This gift list is for the couple’s guests."],
    ["closed", 404, "The couple have closed their gift list."],
    ["failed", 500, "Could not reach the gift list."],
  ])("announces a %s list in the live region that named the wait", async (_what, status, words) => {
    routedFetch({ list: [json({}, status)] });
    const { container } = renderPage();
    const region = container.querySelector("[data-gift-waiting]")?.closest("[aria-live='polite']");
    expect(region).toBeTruthy();

    await waitFor(() => expect(region?.textContent).toContain(words));
    expect(container.contains(region!)).toBe(true);
    expect(region?.querySelector("a, button, [role='alert']")).toBeNull();
  });

  it("says nothing in that region once the list is on screen", async () => {
    routedFetch({});
    const { container } = renderPage();
    const region = container.querySelector("[data-gift-waiting]")?.closest("[aria-live='polite']");
    await whenListed();
    expect(region?.textContent).toBe("");
  });

  it("keeps the list on screen when a later read fails outright", async () => {
    const { calls } = routedFetch({ list: [json(registry()), json({}, 500)] });
    const { container } = renderPage();
    await whenListed();

    noteClaimed();
    await waitFor(() =>
      expect(calls.filter((c) => c.url.endsWith("/registry")).length).toBeGreaterThan(1),
    );
    expect(container.querySelector("[data-gift-item]")).toBeTruthy();
    expect(container.querySelector("[data-gift-unreachable]")).toBeNull();
  });

  it("says the list could not be reached when that is the FIRST answer", async () => {
    routedFetch({ list: [json({}, 500)] });
    const { container } = renderPage();
    await waitFor(() => expect(container.querySelector("[data-gift-unreachable]")).toBeTruthy());
    expect(container.querySelector("[data-gift-locked]")).toBeNull();
  });

  it("says so, with a way back, when the couple close the list", async () => {
    routedFetch({ list: [json({ error: "registry_not_found" }, 404)] });
    const { container } = renderPage();

    await screen.findByText("The couple have closed their gift list.");
    expect(container.querySelector("[data-gift-item]")).toBeNull();
    expect(screen.getByRole("link", { name: "Back to the invitation" }).getAttribute("href")).toBe(
      INVITE_HREF,
    );
  });

  it("has its own note for a PUBLISHED list with nothing on it yet", async () => {
    routedFetch({ list: [json(registry({ items: [] }))] });
    const { container } = renderPage();
    await screen.findByText("The couple haven’t added any gifts yet.");
    expect(container.querySelector("[data-gift-closed]")).toBeNull();
    expect(container.querySelector("[data-gift-ledger]")).toBeNull();
  });

  it("carries the couple's intro, the invite's copy first and the module's second", async () => {
    routedFetch({ list: [json(registry({ message: "No boxed gifts, please." }))] });
    const first = renderPage();
    await screen.findByText("No boxed gifts, please.");
    first.unmount();
    cleanup();

    routedFetch({
      list: [
        json(
          registry({
            intro: "Your presence is the present.",
            message: "No boxed gifts, please.",
          }),
        ),
      ],
    });
    renderPage();
    await screen.findByText("Your presence is the present.");
    expect(screen.queryByText("No boxed gifts, please.")).toBeNull();
  });
});

describe("the money panel", () => {
  it("is absent unless the couple are actually taking money", async () => {
    routedFetch({ list: [json(registry({ cashGiftsEnabled: false }))] });
    const { container } = renderPage();
    await whenListed();
    expect(container.querySelector("[data-gift-money]")).toBeNull();
  });

  it("sits above the shelves even when every gift is taken", async () => {
    routedFetch({
      list: [
        json(
          registry({
            cashGiftsEnabled: true,
            items: [item({ quantityWanted: 1, quantityClaimed: 1 })],
          }),
        ),
      ],
    });
    const { container } = renderPage();
    await whenListed();
    await waitFor(() => expect(container.querySelector("[data-gift-money]")).toBeTruthy());
    expect(container.textContent).not.toMatch(/still available|has been reserved/i);
  });

  it("is there for an empty published list too", async () => {
    routedFetch({ list: [json(registry({ cashGiftsEnabled: true, items: [] }))] });
    const { container } = renderPage();
    await screen.findByText("The couple haven’t added any gifts yet.");
    await waitFor(() => expect(container.querySelector("[data-gift-money]")).toBeTruthy());
  });
});

describe("the couple's cash funds", () => {
  it("offers them in the money panel, never on the shelves", async () => {
    routedFetch({ list: [json(registry({ cashGiftsEnabled: true, funds: [HONEYMOON] }))] });
    const { container } = renderPage();
    await whenListed();
    const panel = await waitFor(() => {
      const found = container.querySelector("[data-gift-money]");
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    expect(panel.textContent).toContain("Honeymoon in Kyoto");
    expect(panel.querySelector("img")?.getAttribute("src")).toContain(
      `${API}/api/invite/${SLUG}/registry/image/registry-honeymoon`,
    );
    for (const shelf of container.querySelectorAll("[data-gift-shelf]")) {
      expect(shelf.textContent).not.toContain("Honeymoon in Kyoto");
    }
  });

  it("does not call a list of funds and no gifts empty", async () => {
    routedFetch({
      list: [json(registry({ cashGiftsEnabled: true, items: [], funds: [HONEYMOON] }))],
    });
    const { container } = renderPage();
    await waitFor(() =>
      expect(container.querySelector("[data-gift-money]")?.textContent).toContain(
        "Honeymoon in Kyoto",
      ),
    );
    expect(container.textContent).not.toContain("haven’t added any gifts");
  });

  it("says a closed fund in a toast, and its Refresh reads the list again", async () => {
    const { calls } = routedFetch({
      list: [
        json(registry({ cashGiftsEnabled: true, funds: [HONEYMOON] })),
        json(registry({ cashGiftsEnabled: true, funds: [] })),
      ],
      contribute: [json({ error: "fund_unavailable" }, 409)],
    });
    const { container } = renderPage();
    await whenListed();
    const choice = await screen.findByRole("radio", { name: /Honeymoon in Kyoto/ });
    fireEvent.click(choice);
    fireEvent.submit(container.querySelector("[data-gift-money] form") as HTMLFormElement);

    await screen.findByText("This fund is no longer available.");
    const listReads = () =>
      calls.filter((c) => c.method === "GET" && c.url === `${API}/api/invite/${SLUG}/registry`);
    expect(listReads()).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() =>
      expect(container.querySelector("[data-gift-money]")?.textContent).not.toContain(
        "Honeymoon in Kyoto",
      ),
    );
    expect(listReads()).toHaveLength(2);
    await waitFor(() => expect(screen.queryByText("This fund is no longer available.")).toBeNull());
  });
});

describe("coming back from Stripe", () => {
  it("thanks a guest without asserting that money moved", async () => {
    window.history.replaceState({}, "", "/anita-and-ben/registry?gift=thanks");
    routedFetch({});
    const { container } = renderPage();

    await waitFor(() =>
      expect(container.querySelector('[data-gift-payment="thanks"]')).toBeTruthy(),
    );
    const said = container.querySelector('[data-gift-payment="thanks"]')?.textContent ?? "";
    expect(said).toMatch(/if your payment went through/i);
  });

  it("says plainly that nothing was charged when they backed out", async () => {
    window.history.replaceState({}, "", "/anita-and-ben/registry?gift=cancelled");
    routedFetch({});
    const { container } = renderPage();

    await waitFor(() =>
      expect(container.querySelector('[data-gift-payment="cancelled"]')).toBeTruthy(),
    );
    expect(container.textContent).toMatch(/nothing was charged/i);
  });
});

describe("the ledger line", () => {
  it("says nothing about how much of the couple's list is still free", async () => {
    routedFetch({
      list: [json(registry({ items: [item({ quantityWanted: 4, quantityClaimed: 1 })] }))],
    });
    const { container } = renderPage();
    await whenListed();

    expect(container.textContent).not.toMatch(/still available|has been reserved/i);
    expect(container.querySelector("[data-gift-ledger]")).toBeTruthy();
    expect(container.querySelector("[data-gift-claimed-count]")).toBeNull();
  });

  it("tells a household what it has reserved, in quantities and never in names", async () => {
    routedFetch({
      list: [json(registry({ items: [item({ quantityWanted: 4, quantityClaimed: 2 })] }))],
      mine: [
        json({
          claims: [
            {
              itemId: "gi-1",
              quantity: 2,
              status: "reserved",
              note: null,
              displayName: "The Ashworths",
            },
          ],
        }),
      ],
    });
    const { container } = renderPage();

    await waitFor(() =>
      expect(container.querySelector("[data-gift-claimed-count]")?.textContent).toBe(
        "You reserved 2 gifts",
      ),
    );
  });
});

describe("the couple's shelves", () => {
  it("keeps their own categories, in their own order, with the unlabelled tail last", async () => {
    const items = [
      item({ id: "a", title: "Copper pan", category: "Kitchen", sortOrder: 0 }),
      item({ id: "b", title: "Picnic rug", category: null, sortOrder: 1 }),
      item({ id: "c", title: "Wine glasses", category: "Kitchen", sortOrder: 2 }),
      item({ id: "d", title: "Linen sheets", category: "Bedroom", sortOrder: 3 }),
    ];
    routedFetch({ list: [json(registry({ items }))] });
    const { container } = renderPage();
    await whenListed();

    const shelves = [...container.querySelectorAll("[data-gift-shelf]")];
    expect(shelves.map((shelf) => shelf.getAttribute("data-gift-shelf"))).toEqual([
      "Kitchen",
      "Bedroom",
      "",
    ]);
    expect(shelves[0]?.querySelectorAll("[data-gift-item]")).toHaveLength(2);
    expect(shelves.map((shelf) => shelf.querySelector("h2")?.textContent)).toEqual([
      "Kitchen",
      "Bedroom",
      "More gifts",
    ]);
  });

  it("labels nothing when the couple grouped nothing", async () => {
    routedFetch({});
    const { container } = renderPage();
    await whenListed();
    expect(container.querySelectorAll("[data-gift-shelf]")).toHaveLength(1);
    expect(container.querySelector("h2")).toBeNull();
    expect(container.textContent).not.toContain("More gifts");
  });
});

describe("the privacy property", () => {
  it("puts no claimant identity in the DOM, and no count either", async () => {
    routedFetch({
      list: [json(registry({ items: [item({ quantityWanted: 2, quantityClaimed: 1 })] }))],
    });
    const { container } = renderPage();

    await whenListed();
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/reserved by|claimed by|Ashworth/i);
    expect(text).not.toMatch(/1 of 2|still available/);
    expect(container.querySelector("[data-gift-mine]")).toBeNull();
  });

  it("skips the household read entirely without the claim hint", async () => {
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    const { calls } = routedFetch({});
    renderPage();
    await whenListed();
    expect(calls.some((c) => c.url.endsWith("/registry/mine"))).toBe(false);
  });
});

describe("the organiser's preview", () => {
  it("shows the list as guests see it, says it is a preview, and offers nothing that writes", async () => {
    const { calls } = routedFetch({
      list: [json(registry({ cashGiftsEnabled: true }))],
      mine: [json({ claims: [], preview: true })],
    });
    const { container } = renderPage();

    await whenListed();
    await waitFor(() =>
      expect(container.querySelector("[data-gift-preview]")?.textContent).toMatch(
        /^Preview mode\./,
      ),
    );
    expect(container.querySelector("[data-gift-preview]")?.textContent).toMatch(/give money/);
    expect(container.querySelector("[data-gift-signed-out]")).toBeNull();
    const reserve = screen.getByRole("button", { name: "Reserve" }) as HTMLButtonElement;
    expect(reserve.disabled).toBe(true);
    const give = (await screen.findByRole("button", {
      name: "Continue to payment",
    })) as HTMLButtonElement;
    expect(give.disabled).toBe(true);
    fireEvent.click(reserve);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("names the preview when a write from a stale page is refused", () => {
    expect(giftRegistryWriteMessage({ kind: "preview" }, "claim", "Copper pan")).toMatch(
      /^Preview mode\./,
    );
  });
});

describe("a session that ends mid-visit", () => {
  it("explains the missing controls when only the household read lost the session", async () => {
    routedFetch({ mine: [json({ error: "Unauthorized" }, 401)] });
    const { container } = renderPage();

    await whenListed();
    expect(container.querySelector("[data-gift-locked]")).toBeNull();
    expect(container.querySelector("[data-gift-signed-out]")?.textContent).toBe(
      "Your invite session has ended. Enter your invite code again on the invitation to reserve a gift.",
    );
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("still marks a gift that is gone, for a guest whose session has ended", async () => {
    routedFetch({
      list: [json(registry({ items: [item({ quantityWanted: 1, quantityClaimed: 1 })] }))],
      mine: [json({ error: "Unauthorized" }, 401)],
    });
    const { container } = renderPage();

    await whenListed();
    const buttons = container.querySelectorAll("button");
    expect(buttons).toHaveLength(1);
    expect((buttons[0] as HTMLButtonElement).disabled).toBe(true);
    expect(buttons[0].textContent).toBe("Reserved");
  });

  it("drops back to the gate when the guest signs out in this tab", async () => {
    routedFetch({
      list: [json(registry()), json({ error: "Unauthorized" }, 401)],
      mine: [json({ claims: [] }), json({ error: "Unauthorized" }, 401)],
    });
    const { container } = renderPage();
    await screen.findByRole("button", { name: "Reserve" });

    await signOut(API);

    await waitFor(() => expect(container.querySelector("[data-gift-locked]")).toBeTruthy());
    expect(container.querySelector("[data-gift-item]")).toBeNull();
  });
});

describe("this household's own claims", () => {
  it("renders the shipping address only when the API actually sent one", async () => {
    routedFetch({ mine: [json({ claims: [], shippingAddress: "12 Rose Lane\nSydney" })] });
    const first = renderPage();
    await waitFor(() => expect(first.container.querySelector("[data-gift-shipping]")).toBeTruthy());
    expect(first.container.querySelector("[data-gift-shipping]")?.textContent).toContain(
      "12 Rose Lane",
    );
    first.unmount();
    cleanup();

    routedFetch({});
    const second = renderPage();
    await screen.findByRole("button", { name: "Reserve" });
    expect(second.container.querySelector("[data-gift-shipping]")).toBeNull();
    expect(second.container.textContent).not.toContain("Send gifts to");
  });
});

describe("claiming", () => {
  it("re-reads both routes after a successful claim rather than guessing", async () => {
    const { calls } = routedFetch({
      list: [
        json(registry({ items: [item({ quantityWanted: 2, quantityClaimed: 0 })] })),
        json(registry({ items: [item({ quantityWanted: 2, quantityClaimed: 1 })] })),
      ],
      mine: [
        json({ claims: [] }),
        json({
          claims: [
            { itemId: "gi-1", quantity: 1, status: "reserved", note: null, displayName: null },
          ],
        }),
      ],
      claim: [json({ ok: true })],
    });
    const { container } = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Reserve" }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText("Reserved. “Copper pan” is marked as yours.");
    await waitFor(() => expect(container.querySelector("[data-gift-mine]")).toBeTruthy());
    await waitFor(() => expect(screen.getByRole("button", { name: "Change" })).toBeTruthy());
    expect(container.querySelector("[data-gift-claimed-count]")?.textContent).toBe(
      "You reserved 1 gift",
    );
    expect(calls.filter((c) => c.url.endsWith("/registry"))).toHaveLength(2);
    expect(calls.filter((c) => c.url.endsWith("/registry/mine"))).toHaveLength(2);
  });

  it("handles the 409 race honestly: refetched counts, a plain message, no fake success", async () => {
    const { calls } = routedFetch({
      list: [
        json(registry({ items: [item({ quantityWanted: 2, quantityClaimed: 1 })] })),
        json(registry({ items: [item({ quantityWanted: 2, quantityClaimed: 2 })] })),
      ],
      claim: [json({ error: "item_fully_claimed" }, 409)],
    });
    const { container } = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Reserve" }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText(
      "Another guest reserved the last “Copper pan” a moment ago. The list below is up to date.",
    );

    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Reserved" }) as HTMLButtonElement).disabled).toBe(
        true,
      ),
    );
    expect(calls.filter((c) => c.url.endsWith("/registry"))).toHaveLength(2);
    expect(container.querySelector("[data-gift-mine]")).toBeNull();
    await waitFor(() => expect(container.querySelector("form")).toBeNull());
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("keeps the form open, on its own shelf, after a 409 that still leaves something", async () => {
    const shelved = (claimed: number) =>
      registry({
        items: [item({ category: "Kitchen", quantityWanted: 3, quantityClaimed: claimed })],
      });
    routedFetch({
      list: [json(shelved(0)), json(shelved(2))],
      claim: [json({ error: "item_fully_claimed" }, 409)],
    });
    const { container } = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Reserve" }));
    const name = container.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.input(name, { target: { value: "The Ashworths" } });
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText(/Another guest reserved the last/);
    await waitFor(() =>
      expect((container.querySelector('input[type="number"]') as HTMLInputElement).max).toBe("1"),
    );
    expect(screen.getByText("You can reserve 1.")).toBeTruthy();
    expect(container.querySelector("form")).toBeTruthy();
    expect((container.querySelector('input[type="text"]') as HTMLInputElement).value).toBe(
      "The Ashworths",
    );
    expect(container.querySelector('[data-gift-shelf="Kitchen"]')).toBeTruthy();
  });

  it("settles on the closed state when the couple unpublish mid-write", async () => {
    routedFetch({
      list: [json(registry()), json({ error: "registry_not_found" }, 404)],
      claim: [json({ error: "registry_not_found" }, 404)],
    });
    const { container } = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Reserve" }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() => expect(container.querySelector("[data-gift-closed]")).toBeTruthy());
    expect(container.querySelector("[data-gift-item]")).toBeNull();
  });

  it("re-reads both routes when the couple removed the gift under us", async () => {
    const { calls } = routedFetch({
      claim: [json({ error: "registry_item_not_found" }, 404)],
    });
    const { container } = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Reserve" }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText(/is no longer on the couple’s list/);
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/registry"))).toHaveLength(2));
    expect(calls.filter((c) => c.url.endsWith("/registry/mine"))).toHaveLength(2);
    expect(container.querySelector("[data-gift-item]")).toBeTruthy();
  });

  it("says the session lapsed when the write is the thing that finds out", async () => {
    routedFetch({ claim: [json({ error: "unauthorised" }, 401)] });
    const { container } = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Reserve" }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText(
      "Your invite session has ended. Enter your invite code again to reserve a gift.",
    );
    await waitFor(() => expect(container.querySelectorAll("button")).toHaveLength(0));
    expect(container.querySelector("[data-gift-item]")).toBeTruthy();
  });

  it("does not re-read anything when the write never reached the server", async () => {
    const { calls } = routedFetch({ claim: [json({ error: "rate_limited" }, 429)] });
    const { container } = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Reserve" }));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await screen.findByText("That was a lot of changes at once. Try again in a moment.");
    expect(calls.filter((c) => c.url.endsWith("/registry"))).toHaveLength(1);
  });

  it("releases a claim and re-reads", async () => {
    const { calls } = routedFetch({
      mine: [
        json({
          claims: [
            { itemId: "gi-1", quantity: 1, status: "reserved", note: null, displayName: null },
          ],
        }),
        json({ claims: [] }),
      ],
      release: [json({ ok: true })],
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Release" }));

    await screen.findByText("Released. “Copper pan” is free for another guest again.");
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });
});

describe("the status line", () => {
  it("is a polite live region at the page root, not an overlay", async () => {
    routedFetch({});
    const { container } = renderPage();
    await whenListed();

    const status = container.querySelector("[data-gift-status]") as HTMLElement;
    expect(status.tagName).toBe("OUTPUT");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(container.querySelector(".fixed")).toBeNull();
  });
});

describe("giftRegistryWriteMessage", () => {
  it("names a duration only when the server named one", () => {
    expect(
      giftRegistryWriteMessage({ kind: "rate-limited", retryAfterSeconds: 60 }, "claim", "Pan"),
    ).toBe("That was a lot of changes at once. Try again in 60 seconds.");
    expect(
      giftRegistryWriteMessage({ kind: "rate-limited", retryAfterSeconds: null }, "claim", "Pan"),
    ).toBe("That was a lot of changes at once. Try again in a moment.");
  });

  it("has distinct copy for every outcome a guest can hit", () => {
    const messages = [
      giftRegistryWriteMessage({ kind: "ok" }, "claim", "Pan"),
      giftRegistryWriteMessage({ kind: "ok" }, "release", "Pan"),
      giftRegistryWriteMessage({ kind: "fully-claimed" }, "claim", "Pan"),
      giftRegistryWriteMessage({ kind: "item-gone" }, "claim", "Pan"),
      giftRegistryWriteMessage({ kind: "hidden" }, "claim", "Pan"),
      giftRegistryWriteMessage({ kind: "signed-out" }, "claim", "Pan"),
      giftRegistryWriteMessage({ kind: "invalid" }, "claim", "Pan"),
      giftRegistryWriteMessage({ kind: "error" }, "claim", "Pan"),
    ];
    expect(new Set(messages).size).toBe(messages.length);
    for (const message of messages) expect(message).not.toMatch(/by [A-Z]/);
  });
});
