import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { buttonClass } from "@cire/ui/button";
import { resetToasts } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));
vi.mock("../../src/lib/listing-photo", async () => {
  const { drawnPhoto } = await import("../test-support/drawn-photos");
  return {
    listingPhotoUrl: (id: string) => {
      if (id.startsWith("far_")) return `https://photos.example/${id}.png`;
      if (id === "dvp_unread") return "data:image/webp,none";
      return drawnPhoto(Number(/\d+/.exec(id)?.[0] ?? 0));
    },
  };
});

import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { type EnquiryListItem, __resetEnquiriesCache } from "../../src/lib/enquiries-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { useFallbackFonts } from "../test-support/fonts";
import { type PageOptions, renderOrganiserPage } from "../test-support/organiser-page";
import { backdrop, over } from "../test-support/painted";
import { settle } from "../test-support/picture-each";
import { enquiryRow, NO_BUDGET, vendorRow } from "../test-support/vendor-budget-server";
import {
  BARN,
  calendar,
  json,
  mixedPage,
  PACKAGES,
  photosOf,
  plainPage,
  UNREAD,
} from "../test-support/vendor-listings";
import { openVendor } from "../test-support/vendor-page";

const WIDTHS = [390, 834, 1440] as const;
const TALL = { 390: 844, 834: 1194, 1440: 900 } as const;
const THEMES = ["light", "dark"] as const;
type Width = (typeof WIDTHS)[number];

const CONTACT = { email: "hello@rosewood-barn.example", phone: "02 5550 0101" };
type Details = { photos: object[]; packages: object[] };

let rows: object[];
let details: () => Response | Promise<Response>;
let inbox: EnquiryListItem[];
let vendors: object[];
let ended: boolean;

const answers = (given: Details) => () => json({ contact: CONTACT, ...given });

beforeEach(() => {
  useFallbackFonts();
  rows = mixedPage();
  details = answers({ photos: photosOf(1), packages: PACKAGES.slice(0, 1) });
  inbox = [];
  vendors = [];
  ended = false;
  authFetch.mockImplementation(async (url: string) => {
    const path = new URL(url, location.href).pathname.split("/wed_1")[1] ?? "";
    if (path === "/directory") return json({ listings: rows, total: rows.length });
    if (path.endsWith("/contact")) return details();
    if (path.endsWith("/availability")) return json({ availability: calendar() });
    if (path === "/enquiries") return json({ enquiries: inbox, nextCursor: null });
    if (path.endsWith("/messages")) {
      const sentAt = Date.now() - 3 * 86_400_000;
      const said = [
        { side: "couple", mine: true, senderName: null, body: "Is the barn free on 14 February?" },
        { side: "vendor", mine: false, senderName: "Priya Raman", body: "It is. Come and see it?" },
      ];
      const held = inbox[0]?.zapChatId ? said : said.slice(0, 1);
      return json({
        messages: held.map((one, at) => ({ ...one, id: `m_${at}`, createdAt: sentAt + at })),
        ended,
      });
    }
    if (path === "/vendors") return json({ vendors });
    if (path === "/budget") return json(NO_BUDGET);
    if (path === "/tasks") return json({ tasks: [] });
    if (path === "/rsvps") return json({ events: [] });
    if (path === "/events" || path === "/guests") return json([]);
    if (path === "/settings") return json({ wedding: { id: "wed_1", currency: "AUD" } });
    return json({});
  });
});
afterEach(() => {
  resetToasts();
  cleanup();
  __resetBudgetCache();
  __resetDirectoryCache();
  __resetEnquiriesCache();
  __resetVendorsCache();
  authFetch.mockReset();
  delete document.documentElement.dataset.theme;
  document.documentElement.removeAttribute("style");
});

async function show(width: Width, opts: Partial<PageOptions> = {}) {
  await page.viewport(width, TALL[width]);
  renderOrganiserPage({ module: "vendors", sub: "browse", tier: "ivory", ...opts });
}
const pictures = () =>
  Promise.all([...document.images].map((image) => image.decode().catch(() => {})));

async function shoot(name: string, width: Width, whole = false) {
  await pictures();
  const root = document.documentElement;
  for (const theme of THEMES) {
    root.dataset.theme = theme;
    if (whole) await page.viewport(width, Math.max(TALL[width], root.scrollHeight));
    await settle();
    expect(root.scrollWidth).toBeLessThanOrEqual(width);
    await page.screenshot({
      element: document.querySelector("dialog[open]") ?? document.body,
      path: `../../../../e2e-artifacts/evidence-host-vendors/${name}-${width}-${theme}.png`,
    });
  }
}

const box = (el: Element) => el.getBoundingClientRect();
const cards = async (name = "Rosewood Barn") => {
  const grid = (await screen.findByText(name, { selector: "li *" })).closest("ul")!;
  await settle();
  return [...grid.children];
};
const nameOf = (card: Element) => card.querySelector("[data-listing-name]")!;
const pictureOf = (card: Element) => card.querySelector("[data-cover]");
const drawn = (el: Element | null) => el !== null && el.checkVisibility();

const openBarn = async () => {
  const [barn] = await cards();
  await userEvent.click(within(barn as HTMLElement).getByRole("button", { name: "View" }));
  const dialog = await screen.findByRole("dialog", { name: "Rosewood Barn" });
  await settle();
  return { dialog, within: within(dialog) };
};
const landed = (dialog: ReturnType<typeof within>) => dialog.findByText(CONTACT.email);

const GRIDS = {
  "grid-mixed": mixedPage,
  "grid-covers": () =>
    mixedPage().map((row, at) => ({ ...row, cover: at === 4 ? UNREAD : photosOf(1, at)[0] })),
  "grid-none": plainPage,
};

describe.each(WIDTHS)("the directory's photos at %ipx", (width) => {
  it("keeps one grid of cards with a photo and cards without", async () => {
    await show(width);
    const all = await cards();
    const inRow = new Map<number, Element[]>();
    for (const card of all) {
      const top = Math.round(box(card).top);
      inRow.set(top, [...(inRow.get(top) ?? []), card]);
    }
    const abreast = Math.max(...[...inRow.values()].map((row) => row.length));
    expect(abreast > 1).toBe(width > 390);
    for (const row of inRow.values()) {
      const names = row.map((card) => Math.round(box(nameOf(card)).top));
      expect(new Set(names).size).toBe(1);
    }
    const bare = all.filter((card) => card.querySelector("img") === null);
    expect(bare).toHaveLength(3);
    expect(bare.map((card) => drawn(pictureOf(card)))).toEqual(bare.map(() => abreast > 1));
    for (const card of all.filter((one) => drawn(pictureOf(one)))) {
      const { width: wide, height } = box(pictureOf(card)!);
      expect(wide / height).toBeCloseTo(4 / 3, 1);
    }
  });

  it("holds no room for photos on a page with none", async () => {
    rows = plainPage();
    await show(width);
    expect((await cards()).filter((card) => drawn(pictureOf(card)))).toEqual([]);
  });

  it("puts every card in the same place whether its photo has come or not", async () => {
    const places = async () => (await cards()).map((card) => [box(card).top, box(card).height]);
    rows = mixedPage().map((row) => ({ ...row, cover: row.cover && UNREAD }));
    await show(width);
    const without = await places();
    cleanup();
    __resetDirectoryCache();
    rows = mixedPage();
    await show(width);
    await cards();
    await pictures();
    expect(await places()).toEqual(without);
  });

  it.each(Object.keys(GRIDS) as (keyof typeof GRIDS)[])("draws %s", async (name) => {
    rows = GRIDS[name]();
    await show(width);
    expect(await cards()).toHaveLength(rows.length);
    await shoot(name, width, true);
  });
});

it("keeps the first page as it stood when a later page brings the first photo", async () => {
  const later = photosOf(1)[0];
  const first = Array.from({ length: 24 }, (_, at) => ({
    ...BARN,
    id: `dv_${at}`,
    name: `Vendor ${at}`,
    cover: null,
  }));
  const second = [24, 25].map((at) => ({
    ...BARN,
    id: `dv_${at}`,
    name: `Vendor ${at}`,
    cover: at === 24 ? null : later,
  }));
  rows = first;
  const answer = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, location.href);
    if (!pathname.endsWith("/directory")) return answer(url, init);
    return searchParams.get("offset") === "24"
      ? json({ listings: second, total: null })
      : json({ listings: first, total: 26 });
  });
  await show(1440);
  const before = (await cards("Vendor 0")).map((card) => box(card).height);
  await userEvent.click(screen.getByRole("button", { name: /^Load more vendors/ }));
  await screen.findByText("Vendor 25");
  const after = await cards("Vendor 0");
  expect(after.slice(0, 24).map((card) => box(card).height)).toEqual(before);
  expect(after.map((card) => drawn(pictureOf(card)))).toEqual([
    ...first.map(() => false),
    true,
    true,
  ]);
});

it("reads the photos near the screen alone, of fifty cards on a phone", async () => {
  await commands.servePhotos();
  rows = Array.from({ length: 50 }, (_, at) => ({
    ...BARN,
    id: `dv_${at}`,
    name: `Vendor ${at}`,
    cover: { id: `far_${at}`, altText: "" },
  }));
  await show(390);
  await cards("Vendor 0");
  const read = () => [...document.images].map((image) => image.naturalWidth > 0);
  await waitFor(() => expect(read()[0]).toBe(true));
  await settle();
  expect(read()).toHaveLength(50);
  expect(read().slice(25)).toEqual(Array.from({ length: 25 }, () => false));
});

describe.each(WIDTHS)("an opened listing at %ipx", (width) => {
  const parts = (dialog: Awaited<ReturnType<typeof openBarn>>) => ({
    photos: dialog.within.getByRole("list", { name: "Photos" }),
    enquire: dialog.within.getByRole("button", { name: "Enquire with Rosewood Barn" }),
  });

  it.each([
    ["one", 1, 1],
    ["twelve and six", 12, 6],
  ])("keeps the vendor and Enquire in reach under %s", async (_which, photos, packages) => {
    details = answers({ photos: photosOf(photos), packages: PACKAGES.slice(0, packages) });
    await show(width);
    const opened = await openBarn();
    await landed(opened.within);
    await settle();
    const { photos: strip, enquire } = parts(opened);
    const [frame, first, reach, write] = [
      opened.dialog,
      strip,
      opened.within.getByText(CONTACT.phone),
      enquire,
    ].map(box);
    expect(first!.bottom).toBeLessThan(reach!.top);
    expect(reach!.bottom).toBeLessThan(write!.top);
    expect(opened.dialog.scrollTop).toBe(0);
    expect(write!.bottom).toBeLessThanOrEqual(frame!.bottom);
    expect(first!.height / first!.width).toBeCloseTo(3 / 4, 1);
  });

  it("moves nothing above the packages when the photos and packages land", async () => {
    let land: (res: Response) => void = () => {};
    details = () => new Promise((resolve) => (land = resolve));
    await show(width);
    const opened = await openBarn();
    const { photos, enquire } = parts(opened);
    const places = () =>
      [opened.dialog, photos, enquire]
        .map((el) => Math.round(box(el).top))
        .concat(box(photos).height);
    const held = places();
    land(answers({ photos: photosOf(12), packages: PACKAGES })());
    await landed(opened.within);
    await settle();
    expect(opened.within.getAllByRole("img")).toHaveLength(12);
    expect(places()).toEqual(held);
  });

  it("turns the photos at once, by button and by scroll, one whole photo at a time", async () => {
    details = answers({ photos: photosOf(12), packages: [] });
    await show(width);
    const opened = await openBarn();
    await landed(opened.within);
    const { photos } = parts(opened);
    const inView = () =>
      [...photos.children].findIndex((one) => Math.abs(box(one).left - box(photos).left) < 1);
    opened.within.getByRole("button", { name: "Next photo" }).click();
    expect(inView()).toBe(1);
    await opened.within.findByText("2 of 12");
    photos.scrollTo({ left: photos.scrollWidth, behavior: "instant" });
    await opened.within.findByText("12 of 12");
    expect(inView()).toBe(11);
    const count = opened.within.getByText("12 of 12");
    const under = backdrop(count);
    expect(contrastRatio(over(getComputedStyle(count).color, under), under)).toBeGreaterThanOrEqual(
      WCAG_TEXT_MIN,
    );
    expect(box(opened.dialog).right).toBeLessThanOrEqual(width);
  });

  it("gives every photo and package to the keyboard, with a ring that shows", async () => {
    details = answers({ photos: photosOf(3), packages: PACKAGES });
    await show(width);
    const opened = await openBarn();
    await landed(opened.within);
    const next = opened.within.getByRole("button", { name: "Next photo" });
    opened.within.getByRole("button", { name: "Close" }).focus();
    for (let at = 0; at < 4 && document.activeElement !== next; at += 1) await userEvent.tab();
    expect(document.activeElement).toBe(next);
    expect(getComputedStyle(next).outlineStyle).toBe("solid");
    await userEvent.keyboard("{Enter}{Enter}");
    await opened.within.findByText("3 of 3");
    const last = opened.within.getByRole("list", { name: "Packages" }).lastElementChild!;
    opened.dialog.scrollTo({ top: opened.dialog.scrollHeight });
    last.scrollIntoView({ block: "nearest" });
    expect(box(last).bottom).toBeLessThanOrEqual(box(opened.dialog).bottom);
  });

  it.each([
    ["listing-one", { photos: photosOf(1), packages: PACKAGES.slice(0, 1) }],
    ["listing-twelve", { photos: photosOf(12), packages: PACKAGES }],
    ["listing-none", { photos: [], packages: [] }],
    ["listing-unread", { photos: [UNREAD, ...photosOf(1, 1)], packages: PACKAGES.slice(1, 3) }],
  ])("draws %s", async (name, given) => {
    const [barn, ...rest] = mixedPage();
    rows = [{ ...barn, cover: given.photos[0] ?? null }, ...rest];
    details = answers(given);
    await show(width);
    const opened = await openBarn();
    await landed(opened.within);
    expect(opened.dialog.scrollWidth).toBeLessThanOrEqual(opened.dialog.clientWidth);
    await shoot(name, width);
    if (name !== "listing-twelve") return;
    opened.within.getByRole("heading", { name: "Packages" }).scrollIntoView({ block: "start" });
    await shoot("listing-twelve-packages", width);
  });
});

it.each([
  [320, 32],
  [280, 16],
])(
  "keeps the count, the buttons and every package whole at %ipx with %ipx text",
  async (width, text) => {
    document.documentElement.style.fontSize = `${text}px`;
    rows = [{ ...BARN, availability: undefined }];
    details = answers({ photos: photosOf(12), packages: PACKAGES });
    await page.viewport(width, 844);
    renderOrganiserPage({ module: "vendors", sub: "browse", tier: "ivory" });
    const opened = await openBarn();
    await landed(opened.within);
    const back = opened.within.getByRole("button", { name: "Previous photo" });
    const on = opened.within.getByRole("button", { name: "Next photo" });
    const strip = box(opened.within.getByRole("list", { name: "Photos" }));
    const [count, first, second] = [opened.within.getByText("1 of 12"), back, on].map(box);
    for (const one of [count!, first!, second!]) {
      expect(one.left).toBeGreaterThanOrEqual(strip.left);
      expect(one.right).toBeLessThanOrEqual(strip.right);
      expect(one.top).toBeGreaterThanOrEqual(strip.top);
    }
    expect(
      count!.right <= first!.left || count!.top >= first!.bottom || count!.bottom <= first!.top,
    ).toBe(true);
    expect(first!.right).toBeLessThan(second!.left);
    for (const line of opened.within
      .getByRole("list", { name: "Packages" })
      .querySelectorAll("p")) {
      expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    }
    expect(opened.dialog.scrollWidth).toBeLessThanOrEqual(opened.dialog.clientWidth);
  },
);

const CLOSED = {
  conversation: { routing: "thread", zapChatId: "chat_1" },
  conversation_and_email: { routing: "thread", zapChatId: "chat_1", emailed: true },
  email_with_address: { routing: "email", emailed: true, emailCarriesAddress: true },
  email: { routing: "email", emailed: true },
  email_unsure: { routing: "email", emailFailed: true },
  nothing: { routing: "thread" },
} as const satisfies Record<string, Partial<EnquiryListItem>>;
type ClosedAfter = keyof typeof CLOSED;
const closedRow = (closedAfter: ClosedAfter, vendorName = "Rosewood Barn") =>
  enquiryRow({
    vendorName,
    category: "venue",
    quotedMinor: null,
    lastMessageAt: Date.now() - 3 * 86_400_000,
    ...CLOSED[closedAfter],
    status: "closed",
    closedAfter,
  });

describe.each(WIDTHS)("a vendor who has left Cire, at %ipx", (width) => {
  it.each(Object.keys(CLOSED) as ClosedAfter[])("draws the thread closed-%s", async (after) => {
    inbox = [closedRow(after)];
    await show(width, { sub: "enquiries" });
    await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    const line = await screen.findByText(/left Cire/);
    await screen.findByText("Is the barn free on 14 February?");
    expect(screen.queryByRole("textbox")).toBeNull();
    const under = backdrop(line);
    expect(contrastRatio(over(getComputedStyle(line).color, under), under)).toBeGreaterThanOrEqual(
      WCAG_TEXT_MIN,
    );
    await shoot(`closed-${after}`, width);
  });

  it("breaks a long name inside the line", async () => {
    inbox = [closedRow("conversation", "Rosewood".repeat(12))];
    await show(width, { sub: "enquiries" });
    await userEvent.click(await screen.findByRole("button", { name: /^RosewoodRosewood/ }));
    const line = await screen.findByText(/left Cire/);
    await settle();
    expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it("draws No longer on Cire in My vendors", async () => {
    vendors = [
      vendorRow({
        name: "Rosewood Barn",
        category: "venue",
        directoryVendorId: "dv_1",
        listingGone: true,
        email: CONTACT.email,
        phone: CONTACT.phone,
      }),
      vendorRow({ id: "ven_2", name: "Halflight", category: "photography", quotedMinor: null }),
    ];
    await show(width, { sub: "index", tier: "crimson" });
    await screen.findByRole("button", { name: "Rosewood Barn" });
    openVendor("Rosewood Barn");
    expect(await screen.findByText("No longer on Cire")).toBeVisible();
    await shoot("my-vendors-left", width);
  });

  it("draws the locked card with a gold button", async () => {
    await show(width, { sub: "index" });
    const upgrade = await screen.findByRole("button", { name: "Upgrade to Crimson" });
    render(() => (
      <span class={buttonClass({ variant: "primary", size: "sm" })} data-testid="gold">
        Gold
      </span>
    ));
    const look = (el: Element) => {
      const { backgroundColor, color, height } = getComputedStyle(el);
      return { backgroundColor, color, height };
    };
    await settle();
    expect(look(upgrade)).toEqual(look(screen.getByTestId("gold")));
    screen.getByTestId("gold").remove();
    await shoot("locked-card", width);
  });
});
