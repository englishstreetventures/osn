import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { noteClaimed, signOut } from "../../../src/components/claim-session";
import { GiftRegistryTeaserIsland } from "../../../src/components/gift-registry/GiftRegistryTeaserIsland";
import {
  DEFAULT_GIFT_REGISTRY_EYEBROW,
  DEFAULT_GIFT_REGISTRY_HEADING,
} from "../../../src/lib/gift-registry-display";
import type { GiftRegistry, GiftRegistryItem } from "../../../src/lib/gift-registry-read";

const API = "https://api.test";
const SLUG = "anita-and-ben";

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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubFetch(...responses: Response[]) {
  const queue = [...responses];
  const calls: RequestInit[] = [];
  const mock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(init ?? {});
    const next = queue.length > 1 ? queue.shift() : queue[0];
    return (next as Response).clone();
  });
  globalThis.fetch = mock as unknown as typeof fetch;
  return Object.assign(mock, { calls });
}

function renderTeaser(props: Partial<Parameters<typeof GiftRegistryTeaserIsland>[0]> = {}) {
  return render(() => <GiftRegistryTeaserIsland apiUrl={API} slug={SLUG} {...props} />);
}

async function settle(mock: ReturnType<typeof vi.fn>): Promise<void> {
  await Promise.all(mock.mock.results.map((result) => result.value));
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function setClaimedHint() {
  document.cookie = "cire_claimed=1; Path=/";
}

const realFetch = globalThis.fetch;

beforeAll(async () => {
  await import("../../../src/components/gift-registry/GiftRegistryTeaser");
});

beforeEach(() => {
  setClaimedHint();
});

afterEach(() => {
  cleanup();
  document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

describe("what renders at all", () => {
  it("renders nothing for a visitor who has not entered their code, and asks nothing", async () => {
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    const mock = stubFetch(json(registry()));
    const { container } = renderTeaser();

    await settle(mock);
    expect(mock).not.toHaveBeenCalled();
    expect(container.querySelector("[data-gift-teaser]")).toBeNull();
  });

  it("renders nothing when a claimed guest's session has since lapsed", async () => {
    const mock = stubFetch(json({ error: "Unauthorized" }, 401));
    const { container } = renderTeaser();
    await waitFor(() => expect(mock).toHaveBeenCalled());
    await settle(mock);
    expect(container.querySelector("[data-gift-teaser]")).toBeNull();
    expect(mock.calls[0]?.credentials).toBe("include");
  });

  it("appears the moment a claim lands in the other island, with no reload", async () => {
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    const mock = stubFetch(json(registry()));
    const { container } = renderTeaser();
    await Promise.resolve();
    expect(container.querySelector("[data-gift-teaser]")).toBeNull();
    expect(mock).not.toHaveBeenCalled();

    noteClaimed();

    await screen.findByRole("link", { name: "See the gift list" });
  });

  it("goes the moment the guest signs out in the other island, whatever the revoke answers", async () => {
    stubFetch(json(registry()), json({}, 500));
    const { container } = renderTeaser();
    await screen.findByRole("link", { name: "See the gift list" });

    void signOut(API);

    await waitFor(() => expect(container.querySelector("[data-gift-teaser]")).toBeNull());
  });

  it("renders nothing for a wedding whose list is unpublished, unentitled or absent", async () => {
    const mock = stubFetch(json({ error: "registry_not_found" }, 404));
    const { container } = renderTeaser();
    await waitFor(() => expect(mock).toHaveBeenCalled());
    await settle(mock);
    expect(container.querySelector("[data-gift-teaser]")).toBeNull();
  });

  it("keeps a band that is already reading when a later read fails", async () => {
    const mock = stubFetch(json(registry()), json({}, 500));
    const { container } = renderTeaser();
    await screen.findByRole("link", { name: "See the gift list" });

    noteClaimed();
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(2));
    await settle(mock);

    expect(container.querySelector("[data-gift-teaser]")).toBeTruthy();
  });

  it.each([
    ["the session has lapsed", 401, { error: "Unauthorized" }],
    ["the list has closed", 404, { error: "registry_not_found" }],
  ])("takes a band off the invitation when a later read says %s", async (_why, status, body) => {
    const mock = stubFetch(json(registry()), json(body, status));
    const { container } = renderTeaser();
    await screen.findByRole("link", { name: "See the gift list" });

    noteClaimed();
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(2));
    await settle(mock);

    expect(container.querySelector("[data-gift-teaser]")).toBeNull();
  });

  it("renders nothing when the read fails outright", async () => {
    const mock = stubFetch(json({}, 500));
    const { container } = renderTeaser();
    await waitFor(() => expect(mock).toHaveBeenCalled());
    await settle(mock);
    expect(container.querySelector("[data-gift-teaser]")).toBeNull();
  });

  it("always renders an element child, whatever the read says", async () => {
    const mock = stubFetch(json({ error: "registry_not_found" }, 404));
    const { container } = renderTeaser();
    expect(container.firstElementChild).not.toBeNull();

    await waitFor(() => expect(mock).toHaveBeenCalled());
    await settle(mock);
    expect(container.querySelector("[data-gift-teaser]")).toBeNull();
    expect(container.firstElementChild).not.toBeNull();
  });
});

describe("the link to the list", () => {
  it("points at the wedding's own gift page", async () => {
    stubFetch(json(registry()));
    renderTeaser();
    const link = await screen.findByRole("link", { name: "See the gift list" });
    expect(link.getAttribute("href")).toBe(`/cire/registry?slug=${SLUG}`);
  });
});

describe("the copy", () => {
  it("falls back to built-in copy, then the module's own, then the invite's", async () => {
    stubFetch(json(registry()));
    const first = renderTeaser();
    await screen.findByText(DEFAULT_GIFT_REGISTRY_HEADING);
    expect(screen.getByText(DEFAULT_GIFT_REGISTRY_EYEBROW)).toBeTruthy();
    first.unmount();
    cleanup();

    stubFetch(json(registry({ headline: "Our List", message: "No obligation." })));
    const second = renderTeaser();
    await screen.findByText("Our List");
    expect(screen.getByText("No obligation.")).toBeTruthy();
    second.unmount();
    cleanup();

    stubFetch(json(registry({ headline: "Our List" })));
    renderTeaser({ heading: "Gifts", eyebrow: "Thank You" });
    await screen.findByText("Gifts");
    expect(screen.getByText("Thank You")).toBeTruthy();
  });

  it("summarises nothing: no count of what is left, and no one named", async () => {
    stubFetch(json(registry({ items: [item({ quantityWanted: 6, quantityClaimed: 2 })] })));
    const { container } = renderTeaser();
    await screen.findByRole("link", { name: "See the gift list" });

    expect(container.textContent).not.toMatch(/still available|has been reserved|of 6/i);
    expect(container.textContent).not.toMatch(/reserved by|claimed by/i);
  });
});

describe("the peek", () => {
  it("shows the gifts that have a picture, in the couple's order, four at most", async () => {
    const items = [
      item({ id: "a", imageName: "registry-a", sortOrder: 0 }),
      item({ id: "b", imageName: null, sortOrder: 1 }),
      item({ id: "c", imageName: "registry-c", sortOrder: 2 }),
      item({ id: "d", imageName: "registry-d", sortOrder: 3 }),
      item({ id: "e", imageName: "registry-e", sortOrder: 4 }),
      item({ id: "f", imageName: "registry-f", sortOrder: 5 }),
    ];
    stubFetch(json(registry({ items })));
    const { container } = renderTeaser();

    await waitFor(() => expect(container.querySelector("[data-gift-teaser-preview]")).toBeTruthy());
    const tiles = [...container.querySelectorAll("[data-gift-teaser-preview] img")];
    expect(tiles).toHaveLength(4);
    expect(tiles[1]?.getAttribute("src")).toContain("registry-c");
    const rows = [...container.querySelectorAll("[data-gift-teaser-preview] li")];
    expect(rows[3]?.getAttribute("class")).toContain("hidden md:block");
    for (const row of rows.slice(0, 3))
      expect(row.getAttribute("class") ?? "").not.toContain("hidden");
    expect(tiles[0]?.getAttribute("src")).toMatch(/variant=thumb$/);
    expect(tiles[0]?.getAttribute("srcset")).toMatch(/variant=thumb \d+w, .*variant=card \d+w$/);
  });

  it("takes a cash fund's picture too, in the couple's order", async () => {
    stubFetch(
      json(
        registry({
          items: [item({ id: "a", imageName: "registry-a", sortOrder: 1 })],
          funds: [
            {
              id: "fund-1",
              title: "Honeymoon in Kyoto",
              description: null,
              imageName: "registry-fund",
              imageCrop: null,
              sortOrder: 0,
            },
          ],
        }),
      ),
    );
    const { container } = renderTeaser();

    await waitFor(() => expect(container.querySelector("[data-gift-teaser-preview]")).toBeTruthy());
    const tiles = [...container.querySelectorAll("[data-gift-teaser-preview] img")];
    expect(tiles.map((t) => t.getAttribute("src"))).toEqual([
      expect.stringContaining("registry-fund"),
      expect.stringContaining("registry-a"),
    ]);
  });

  it("skips the row entirely when no gift has a picture", async () => {
    stubFetch(json(registry()));
    const { container } = renderTeaser();
    await screen.findByRole("link", { name: "See the gift list" });
    expect(container.querySelector("[data-gift-teaser-preview]")).toBeNull();
  });
});
