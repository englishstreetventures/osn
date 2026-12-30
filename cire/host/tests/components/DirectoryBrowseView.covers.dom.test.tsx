import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { __resetVendorsCache, setCachedVendors } from "../../src/lib/vendors-store";
import { json, LISTING } from "../test-support/vendor-days";

const PAGE = 24;
const TOTAL = 3 * PAGE;

let covered: number[];

beforeEach(() => {
  covered = [];
  setCachedVendors("w1", []);
  authFetch.mockImplementation(async (url: string) => {
    const { pathname, searchParams } = new URL(url, location.href);
    if (pathname.endsWith("/vendors")) return json({ vendors: [] });
    if (pathname.endsWith("/add")) return json({ error: "listing_not_found" }, 404);
    const from = Number(searchParams.get("offset") ?? 0);
    const listings = Array.from({ length: PAGE }, (_, at) => ({
      ...LISTING,
      id: `L${from + at}`,
      name: `Vendor ${from + at}`,
      cover: covered.includes(from + at) ? { id: `dvp_${from + at}`, altText: "" } : null,
    }));
    return json({ listings, total: TOTAL });
  });
});
afterEach(() => {
  cleanup();
  __resetDirectoryCache();
  __resetVendorsCache();
  vi.clearAllMocks();
});

const cards = () => screen.getAllByText(/^Vendor \d+$/).map((name) => name.closest("li")!);
const boxed = () => cards().flatMap((card, at) => (card.querySelector("[data-cover]") ? [at] : []));
const upTo = async (pages: number) => {
  render(() => <DirectoryBrowseView weddingId="w1" canEdit />);
  for (let shown = 1; shown <= pages; shown++) {
    // oxlint-disable-next-line no-await-in-loop -- one page at a time
    await waitFor(() => expect(cards()).toHaveLength(shown * PAGE));
    if (shown < pages) fireEvent.click(screen.getByRole("button", { name: /^Load more vendors/ }));
  }
};
const from = (first: number, count: number) =>
  Array.from({ length: count - first }, (_, at) => first + at);

describe("the picture boxes in Browse", () => {
  it("are drawn on no card while no vendor shown has a photo", async () => {
    await upTo(1);
    expect(boxed()).toEqual([]);
  });

  it.each([1, 5])("are drawn on every card when only card %i has a photo", async (at) => {
    covered = [at];
    await upTo(1);
    expect(boxed()).toEqual(from(0, PAGE));
  });

  it("start with the first page that has a photo, so that no card above it moves", async () => {
    covered = [PAGE + 2, 2 * PAGE];
    await upTo(3);
    expect(boxed()).toEqual(from(PAGE, TOTAL));
  });
});

describe("a card whose vendor is found gone", () => {
  it("takes the focus back without scrolling the page", async () => {
    await upTo(1);
    const card = within(cards()[3]!);
    const focus = vi.spyOn(card.getByRole("button", { name: "View" }), "focus");
    const add = card.getByRole("button", { name: /^Add to wedding/ });
    add.focus();
    fireEvent.click(add);
    await waitFor(() => expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }));
  });
});
