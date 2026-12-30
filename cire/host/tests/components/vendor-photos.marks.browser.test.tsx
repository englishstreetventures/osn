import { contrastRatio, WCAG_UI_MIN } from "@cire/theme";
import { cleanup, screen } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));
vi.mock("../../src/lib/listing-photo", async () => {
  const { flatPhoto } = await import("../test-support/opened-listing");
  return { listingPhotoUrl: (id: string) => flatPhoto(id.split("_")[1] as "pale") };
});

import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { useFallbackFonts } from "../test-support/fonts";
import {
  answerBrowse,
  type Browsed,
  openListing,
  renderBrowse,
} from "../test-support/opened-listing";
import { backdrop, over } from "../test-support/painted";
import { settle } from "../test-support/picture-each";
import { css, paintedWindow } from "../test-support/pixels";
import { BARN, PACKAGES } from "../test-support/vendor-listings";

const THEMES = ["dark", "light"] as const;
const flat = (tone: string, at: number) => ({ id: `dvp_${tone}_${at}`, altText: "" });

let given: Browsed;

beforeAll(() => import("../../src/components/DirectoryBrowseView"), 60_000);
beforeEach(async () => {
  useFallbackFonts();
  await page.viewport(834, 1194);
  given = { rows: [{ ...BARN, cover: null }], photos: [], packages: [] };
  answerBrowse(authFetch, given);
});
afterEach(async () => {
  await commands.emulateMedia({ forcedColors: "none" });
  cleanup();
  __resetDirectoryCache();
  authFetch.mockReset();
  delete document.documentElement.dataset.theme;
  document.documentElement.removeAttribute("style");
});

const ofColour = (el: Element) => {
  const under = backdrop(el);
  return contrastRatio(over(getComputedStyle(el).color, under), under)!;
};

describe.each(THEMES)("what stands on a vendor's photo, %s", (theme) => {
  beforeEach(() => {
    document.documentElement.dataset.theme = theme;
  });

  it.each(["pale", "mid", "dark"])("keeps Next photo's ring at 3:1 on a %s photo", async (tone) => {
    given.photos = [0, 1, 2].map((at) => flat(tone, at));
    renderBrowse();
    const opened = await openListing();
    const next = opened.within.getByRole("button", { name: "Next photo" });
    const before = await paintedWindow();
    for (let at = 0; at < 5 && document.activeElement !== next; at += 1) await userEvent.tab();
    expect(document.activeElement).toBe(next);
    const after = await paintedWindow();
    const { left, top, width, height } = next.getBoundingClientRect();
    const y = top + height / 2;
    const row = Array.from({ length: 20 }, (_, at) => left - 8 + at);
    const drawn = row.filter((x) => css(before(x, y)) !== css(after(x, y)));
    expect(drawn.length).toBeGreaterThanOrEqual(2);
    const disc = css(after(left + width / 4, y));
    const ring = Math.max(...drawn.map((x) => contrastRatio(css(after(x, y)), disc)!));
    expect(ring).toBeGreaterThanOrEqual(WCAG_UI_MIN);
    expect(drawn.every((x) => x > left)).toBe(true);
  });

  it("keeps the arrow at 3:1 on its disc, at rest and under the pointer", async () => {
    given.photos = [flat("pale", 0), flat("pale", 1)];
    renderBrowse();
    const opened = await openListing();
    const next = opened.within.getByRole("button", { name: "Next photo" });
    await userEvent.hover(opened.within.getByRole("heading", { name: BARN.name }));
    await settle();
    expect(ofColour(next)).toBeGreaterThanOrEqual(WCAG_UI_MIN);
    const rest = getComputedStyle(next).color;
    await userEvent.hover(next);
    await settle();
    expect(getComputedStyle(next).color).not.toBe(rest);
    expect(ofColour(next)).toBeGreaterThanOrEqual(WCAG_UI_MIN);
  });

  it("keeps the letter of a vendor with no photo at 3:1 on its plate", async () => {
    given.rows = [BARN, { ...BARN, id: "dv_quartet", name: "Quiet Quartet", cover: null }];
    renderBrowse();
    const letter = await screen.findByText("Q");
    await settle();
    expect(letter).toBeVisible();
    expect(ofColour(letter)).toBeGreaterThanOrEqual(WCAG_UI_MIN);
  });
});

it("sets a package's price in the figures of the words round it, and the count's in one width", async () => {
  given.photos = [flat("pale", 0), flat("pale", 1)];
  given.packages = PACKAGES;
  renderBrowse();
  const opened = await openListing();
  const figures = (el: Element) => getComputedStyle(el).fontVariantNumeric;
  expect(figures(opened.within.getByText(/^From .*4,800/))).toBe("normal");
  expect(figures(opened.within.getByText("1 of 2"))).toBe("tabular-nums");
});

it("writes a listing's price guide with the thousands apart", async () => {
  const guide = { priceBand: "$$", priceMinMinor: 120_000, priceMaxMinor: 480_000 };
  given.rows = [{ ...BARN, ...guide, cover: null }];
  renderBrowse();
  const opened = await openListing();
  expect(opened.within.getByText(/^from /).textContent).toBe("from $1,200 – to $4,800");
});

it("gives the count an edge in a contrast theme, as the buttons beside it have", async () => {
  given.photos = [flat("pale", 0), flat("pale", 1)];
  renderBrowse();
  const opened = await openListing();
  await commands.emulateMedia({ forcedColors: "active" });
  const standing = [
    opened.within.getByText("1 of 2"),
    opened.within.getByRole("button", { name: "Next photo" }),
  ];
  expect(standing.map((el) => getComputedStyle(el).borderTopWidth)).toEqual(["1px", "1px"]);
});

it.each([390, 834, 1440])("breaks a long name and place inside the card at %ipx", async (width) => {
  await page.viewport(width, 900);
  const long = "Rosewood".repeat(12);
  given.rows = [{ ...BARN, name: long, locationText: long, description: long, cover: null }];
  renderBrowse();
  const name = await screen.findByText(long, { selector: "[data-listing-name]" });
  await settle();
  const card = name.closest("li")!;
  expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
});

it.each([
  [320, 16],
  [390, 16],
  [390, 32],
  [834, 16],
])("holds the longest package inside the listing at %ipx with %ipx text", async (width, text) => {
  document.documentElement.style.fontSize = `${text}px`;
  await page.viewport(width, 900);
  const price = { amountMinor: 9_000_000_000_000, currency: "CHF", kind: "per_person" };
  given.packages = [{ id: "dvk_1", name: "W".repeat(100), description: "W".repeat(300), price }];
  renderBrowse();
  const { dialog, within } = await openListing();
  const [row] = within
    .getAllByRole("list", { name: "Packages" })
    .map((list) => list.firstElementChild!);
  for (const line of row!.querySelectorAll("p")) {
    expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(
      row!.getBoundingClientRect().right + 0.5,
    );
  }
  expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
});
