import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));

import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { useFallbackFonts } from "../test-support/fonts";
import { renderOrganiserPage } from "../test-support/organiser-page";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { BARN, calendar, json, mixedPage } from "../test-support/vendor-listings";

const WORDS = "The barn at dusk";
const LOADED = { timeout: 10_000 };

let row: object;
let made = 0;

beforeAll(async () => {
  await import("../../src/components/DirectoryBrowseView");
}, 60_000);
beforeEach(() => {
  useFallbackFonts();
  authFetch.mockImplementation(async (url: string) => {
    const path = new URL(url, location.href).pathname.split("/wed_1")[1] ?? "";
    if (path === "/directory") return json({ listings: [row], total: 1 });
    if (path.endsWith("/contact")) return new Promise(() => {});
    if (path.endsWith("/availability")) return json({ availability: calendar() });
    if (path === "/vendors") return json({ vendors: [] });
    if (path === "/budget") return json(NO_BUDGET);
    if (path === "/enquiries") return json({ enquiries: [], nextCursor: null });
    if (path === "/tasks") return json({ tasks: [] });
    if (path === "/rsvps") return json({ events: [] });
    if (path === "/events" || path === "/guests") return json([]);
    if (path === "/settings") return json({ wedding: { id: "wed_1", currency: "AUD" } });
    return json({});
  });
});
afterEach(async () => {
  cleanup();
  __resetDirectoryCache();
  __resetVendorsCache();
  authFetch.mockReset();
  await commands.setPixelRatio(1);
  await commands.serveListingPhotos(null);
});

interface Screen {
  width: number;
  ratio: number;
  withDays?: boolean;
  photos?: Parameters<typeof commands.serveListingPhotos>[0];
}

async function openListing({ width, ratio, withDays = true, photos = { widest: 4000 } }: Screen) {
  const cover = { id: `dvp_size_${(made += 1)}`, altText: WORDS };
  row = { ...(withDays ? mixedPage()[0] : { ...BARN, availability: undefined }), cover };
  await commands.serveListingPhotos(photos);
  await page.viewport(width, 900);
  await commands.setPixelRatio(ratio);
  renderOrganiserPage({ module: "vendors", sub: "browse", tier: "ivory" });
  const name = await screen.findByText(BARN.name, { selector: "li *" }, LOADED);
  const card = within(name.closest("li")!);
  card.getByRole("button", { name: "View" }).click();
  const dialog = await screen.findByRole("dialog", { name: BARN.name });
  await Promise.all(dialog.getAnimations().map((one) => one.finished));
  expect(window.devicePixelRatio).toBe(ratio);
  return { card, dialog: within(dialog) };
}

const read = async (part: Pick<ReturnType<typeof within>, "getByRole">) => {
  const image = part.getByRole("img", { name: WORDS }) as HTMLImageElement;
  await waitFor(() => expect(image.naturalWidth).toBeGreaterThan(0), LOADED);
  return image;
};
const copyOf = (image: HTMLImageElement) => new URL(image.currentSrc).searchParams.get("size");
const box = (el: Element) => el.getBoundingClientRect();

describe("the copy of a photo an opened listing reads", () => {
  it.each([
    ["the small one", "card", { width: 700, ratio: 1 }],
    ["the large one", "full", { width: 700, ratio: 2 }],
    ["the small one", "card", { width: 390, ratio: 2 }],
    ["the small one", "card", { width: 1440, ratio: 1 }],
    ["the large one", "full", { width: 1440, ratio: 3 }],
  ])("is %s (%s) on this screen: %o", async (_which, copy, screenOf) => {
    const { card, dialog } = await openListing(screenOf);
    expect(copyOf(await read(dialog))).toBe(copy);
    expect(copyOf(await read(card))).toBe("card");
  });

  it.each(
    [320, 390, 600, 715, 725, 834, 1440].flatMap((width) => [
      { width, withDays: true },
      { width, withDays: false },
    ]),
  )("is chosen for the width it is drawn at: $width px, with days $withDays", async (at) => {
    const { dialog } = await openListing({ ...at, ratio: 1 });
    const image = await read(dialog);
    expect(copyOf(image)).toBe("card");
    expect(Math.abs(image.naturalWidth - box(image).width)).toBeLessThanOrEqual(1);
  });

  it("fills its box when the vendor's file is narrower than either copy", async () => {
    const { dialog } = await openListing({ width: 700, ratio: 2, photos: { widest: 500 } });
    const image = await read(dialog);
    const file = new Image();
    file.src = image.currentSrc;
    await file.decode();
    expect(file.naturalWidth).toBe(500);
    const { width, height } = box(image.parentElement!);
    expect([box(image).width, box(image).height]).toEqual([width, height]);
    expect(width / height).toBeCloseTo(4 / 3, 1);
    expect(getComputedStyle(image).objectFit).toBe("cover");
  });

  it("leaves a plain box and the words when the large one does not load", async () => {
    const { dialog } = await openListing({
      width: 700,
      ratio: 2,
      photos: { widest: 4000, refuse: "full" },
    });
    const photos = dialog.getByRole("list", { name: "Photos" });
    await waitFor(() => expect(within(photos).queryByRole("img")).toBeNull(), LOADED);
    expect(within(photos).getByText(WORDS)).toBeTruthy();
    const { width, height } = box(photos.querySelector("li > span")!);
    expect(width / height).toBeCloseTo(4 / 3, 1);
  });
});
