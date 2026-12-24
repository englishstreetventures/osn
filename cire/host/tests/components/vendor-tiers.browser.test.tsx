import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));

import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { __resetEnquiriesCache } from "../../src/lib/enquiries-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { type PageOptions, renderOrganiserPage } from "../test-support/organiser-page";
import { backdrop, over } from "../test-support/painted";
import { enquiryRow, NO_BUDGET } from "../test-support/vendor-budget-server";
import { calendar, EVENTS, json, LISTING, listings } from "../test-support/vendor-days";

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;
const LOOKS = VIEWPORTS.flatMap((viewport) => THEMES.map((theme) => ({ viewport, theme })));
type Look = (typeof LOOKS)[number];
const DESKTOP: Look = { viewport: VIEWPORTS[1], theme: "light" };

const MESSAGE = "Is the barn free on Sunday 14 February? We'd be about 120 guests.";
const BARN = {
  ...LISTING,
  name: "Rosewood Barn",
  description: "A timber barn with a walled garden, for up to 160 guests.",
  locationText: "Southern Highlands",
  email: "hello@rosewood-barn.example",
  enquired: false,
  availability: listings()[0]!.availability,
};
const QUARTET = {
  ...LISTING,
  id: "LB",
  name: "Quiet Quartet",
  description: "Two violins, a viola and a cello, for the ceremony and the drinks after.",
  categories: ["music_entertainment"],
  email: "play@quiet-quartet.example",
  inWedding: true,
  enquired: true,
  availability: [],
};
const BY_EMAIL = enquiryRow({
  vendorName: "Rosewood Barn",
  category: "venue",
  routing: "email",
  status: "open",
  emailed: true,
  quotedMinor: null,
  lastMessageAt: Date.now() - 86_400_000,
});

let send: () => Response;
let move: () => Response;
let firstMessageId: string;

beforeEach(() => {
  firstMessageId = "a";
  const root = document.documentElement;
  root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
  root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
  send = () => json({ enquiry: enquiryRow({ directoryVendorId: "LA" }), created: true }, 201);
  move = () =>
    json({ enquiry: { ...BY_EMAIL, routing: "thread", zapChatId: "chat_1" }, created: false }, 201);
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = new URL(url, location.href).pathname.split("/wed_1")[1] ?? "";
    if (path === "/directory") return json({ listings: [BARN, QUARTET], total: 2 });
    if (path.endsWith("/availability")) return json({ availability: calendar() });
    if (path.endsWith("/reach"))
      return json({
        listing: { repliesByEmail: false, canReceive: true },
        sharing: {
          enquired: path.includes("/dv_1/") ? "can_move" : null,
          events: EVENTS.slice(0, 2).map((event) => ({
            id: event.eventId,
            name: event.eventName,
            date: event.day,
            canSendName: true,
          })),
          guestCountEstimate: 120,
        },
      });
    if (path === "/enquiries" && init?.method === "POST") return send();
    if (path === "/enquiries") return json({ enquiries: [BY_EMAIL], nextCursor: null });
    if (path.endsWith("/move")) return move();
    if (path.endsWith("/messages"))
      return json({
        messages: [
          {
            id: firstMessageId,
            side: "couple",
            mine: true,
            senderName: null,
            body: MESSAGE,
            createdAt: BY_EMAIL.lastMessageAt,
          },
        ],
        ended: false,
      });
    if (path === "/budget") return json(NO_BUDGET);
    if (path === "/vendors") return json({ vendors: [] });
    if (path === "/tasks") return json({ tasks: [] });
    if (path === "/rsvps") return json({ events: [] });
    if (path === "/events" || path === "/guests") return json([]);
    if (path === "/settings") return json({ wedding: { id: "wed_1", currency: "AUD" } });
    return json({});
  });
});
afterEach(() => {
  cleanup();
  __resetBudgetCache();
  __resetDirectoryCache();
  __resetEnquiriesCache();
  __resetVendorsCache();
  authFetch.mockReset();
  delete document.documentElement.dataset.theme;
  document.documentElement.removeAttribute("style");
});

async function open(look: Look, opts: Partial<PageOptions> = {}) {
  await page.viewport(look.viewport.width, look.viewport.height);
  document.documentElement.dataset.theme = look.theme;
  return renderOrganiserPage({ module: "vendors", sub: "browse", tier: "ivory", ...opts });
}
const settle = () =>
  Promise.all(
    document
      .getAnimations()
      .filter(
        (a) =>
          a.timeline === document.timeline && a.effect?.getComputedTiming().iterations !== Infinity,
      )
      .map((a) => a.finished.catch(() => undefined)),
  );
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const atRest = async () => {
  await frame();
  await frame();
  await waitFor(() => expect(screen.getByRole("tabpanel", { hidden: true }).style.height).toBe(""));
  await settle();
};
async function picture(state: string, { viewport, theme }: Look) {
  await atRest();
  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  await page.screenshot({
    path: `../../../../e2e-artifacts/vendor-tiers/${state}-${viewport.name}-${theme}.png`,
  });
}
const read = (el: Element) => {
  const under = backdrop(el);
  return contrastRatio(over(getComputedStyle(el).color, under), under)!;
};
const expectRead = (...els: Element[]) => {
  for (const el of els) {
    const measured = read(el);
    expect(
      measured,
      `"${el.textContent}" reads at ${measured.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
  }
};
const onScreen = (el: Element) => {
  const { top, bottom, left, right } = el.getBoundingClientRect();
  const scroller = el.closest("dialog")?.getBoundingClientRect();
  return (
    top >= Math.max(0, scroller?.top ?? 0) &&
    left >= 0 &&
    bottom <= Math.min(innerHeight, scroller?.bottom ?? innerHeight) &&
    right <= innerWidth
  );
};
const card = async (name: string) =>
  within((await screen.findByText(name, { selector: "li *" })).closest("li")!);
const openListing = async (name: string) => {
  await userEvent.click((await card(name)).getByRole("button", { name: "View" }));
  const dialog = await screen.findByRole("dialog", { name });
  await settle();
  return within(dialog);
};
const composer = async () => {
  const dialog = await screen.findByRole("dialog", { name: "Enquire with Rosewood Barn" });
  await within(dialog).findByRole("textbox", { name: /^Area/ });
  await settle();
  return within(dialog);
};

describe.each(LOOKS)("vendors on Ivory, $viewport.name $theme", (look) => {
  it("shows what My vendors adds, in one card that reads", async () => {
    await open(look, { sub: "index" });
    const panel = within(screen.getByRole("tabpanel"));
    const title = panel.getByRole("heading", { name: "My vendors" });
    const upgrade = panel.getByRole("button", { name: "Upgrade to Crimson" });
    expectRead(
      title,
      upgrade,
      panel.getByText("Included with Crimson"),
      panel.getByText(/^Keep the vendors/),
    );
    expect(onScreen(upgrade)).toBe(true);
    await picture("locked-card", look);
  });

  it("offers Enquire on one listing and the enquiry on the other, on one line each", async () => {
    await open(look);
    const barn = await card("Rosewood Barn");
    const quartet = await card("Quiet Quartet");
    const view = barn.getByRole("button", { name: "View" });
    const enquire = barn.getByRole("button", { name: "Enquire with Rosewood Barn" });
    const said = quartet.getByText("Enquired");
    const link = quartet.getByRole("link", { name: "See your enquiry with Quiet Quartet" });
    expectRead(view, enquire, said, link);
    const middle = (el: Element) => {
      const { top, bottom } = el.getBoundingClientRect();
      return (top + bottom) / 2;
    };
    expect(Math.abs(middle(view) - middle(enquire))).toBeLessThan(2);
    expect(Math.abs(middle(said) - middle(link))).toBeLessThan(2);
    await picture("browse", look);
  });

  it("offers the same in the listing's own dialog", async () => {
    await open(look);
    const barn = await openListing("Rosewood Barn");
    const enquire = barn.getByRole("button", { name: "Enquire with Rosewood Barn" });
    expect(barn.queryByRole("button", { name: /Add to wedding/ })).toBeNull();
    expectRead(enquire);
    await barn.findByRole("grid");
    await picture("listing", look);
    await userEvent.click(barn.getByRole("button", { name: "Close" }));
    const quartet = await openListing("Quiet Quartet");
    expectRead(
      quartet.getByText("Enquired"),
      quartet.getByRole("link", { name: "See your enquiry with Quiet Quartet" }),
    );
    await picture("listing-enquired", look);
  });

  it("says a refusal where the person pressed Send, with the message still there", async () => {
    const nextAt = new Date(Date.now() + 5 * 3_600_000).toISOString();
    send = () => json({ error: "enquiry_limit", limit: 20, nextAt }, 429);
    await open(look);
    const barn = await card("Rosewood Barn");
    await userEvent.click(barn.getByRole("button", { name: "Enquire with Rosewood Barn" }));
    const dialog = await composer();
    const box = dialog.getByRole<HTMLTextAreaElement>("textbox", { name: "Your message" });
    await userEvent.fill(box, MESSAGE);
    await userEvent.click(dialog.getByRole("button", { name: "Send" }));
    const alert = await dialog.findByRole("alert");
    expect(alert.textContent).toMatch(
      /^You've sent 20 enquiries in the last 24 hours\. You can send the next one (today|tomorrow) at \d{1,2}:\d\d [ap]m\.$/,
    );
    expect(box.value).toBe(MESSAGE);
    await waitFor(() =>
      expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Send" })),
    );
    expect([alert, dialog.getByRole("button", { name: "Send" })].map(onScreen)).toEqual([
      true,
      true,
    ]);
    expectRead(alert);
    await picture("refusal", look);
  });

  it("offers the move under an email thread, then shows a conversation to reply in", async () => {
    await open(look, { sub: "enquiries" });
    await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    const button = await screen.findByRole("button", { name: "Move to a conversation" });
    expectRead(button, screen.getByText("Rosewood Barn now takes enquiries in Cire."));
    await atRest();
    expect(onScreen(button)).toBe(true);
    await picture("move-offer", look);
    await userEvent.click(button);
    const reply = await screen.findByRole("textbox");
    await waitFor(() => expect(document.activeElement).toBe(reply));
    await picture("moved", look);
  });

  it("says the vendor has the message when the conversation is still to open", async () => {
    const waiting = { ...BY_EMAIL, routing: "thread", zapChatId: null };
    move = () => json({ enquiry: waiting, created: false }, 201);
    firstMessageId = "pending";
    await open(look, { sub: "enquiries" });
    await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    const button = await screen.findByRole("button", { name: "Move to a conversation" });
    await atRest();
    await userEvent.click(button);
    const note = await screen.findByText(/^We've emailed your message to Rosewood Barn\./);
    expect(screen.queryByRole("textbox")).toBeNull();
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expectRead(note);
    expect(onScreen(note)).toBe(true);
    await picture("moved-waiting", look);
  });
});

describe("a refusal from a vendor who replies by email", () => {
  it.each(LOOKS)("shows over Send with the email line, $viewport.name $theme", async (look) => {
    const rest = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith("/reach")
        ? json({ listing: { repliesByEmail: true, canReceive: true } })
        : rest(url, init),
    );
    const nextAt = new Date(Date.now() + 5 * 3_600_000).toISOString();
    send = () => json({ error: "enquired_recently", nextAt }, 409);
    await open(look);
    const barn = await card("Rosewood Barn");
    await userEvent.click(barn.getByRole("button", { name: "Enquire with Rosewood Barn" }));
    const dialog = within(
      await screen.findByRole("dialog", { name: "Enquire with Rosewood Barn" }),
    );
    const standing = await dialog.findByText(/^This vendor replies by email/);
    await userEvent.fill(dialog.getByRole("textbox", { name: "Your message" }), MESSAGE);
    const button = dialog.getByRole("button", { name: "Send" });
    await userEvent.click(button);
    const alert = await dialog.findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect([alert, button].map(onScreen)).toEqual([true, true]);
    expect(standing.getBoundingClientRect().bottom).toBeLessThan(alert.getBoundingClientRect().top);
    expectRead(standing, alert);
    await picture("refusal-by-email", look);
  });
});

describe("the keyboard and the page around the vendors", () => {
  it("draws the locked list's words as the rail's locked card draws its own", async () => {
    await open(DESKTOP, { sub: "index" });
    const rail = within(screen.getByRole("navigation", { name: "Wedding modules" }));
    await userEvent.click(rail.getByRole("button", { name: /^Checklist — locked/ }));
    const theirs = within(await screen.findByRole("dialog", { name: "Planning checklist" }));
    const ours = within(screen.getByRole("tabpanel"));
    const look = (el: Element) => {
      const { fontFamily, fontSize, fontWeight, lineHeight, color, letterSpacing } =
        getComputedStyle(el);
      return { fontFamily, fontSize, fontWeight, lineHeight, color, letterSpacing };
    };
    const pairs = [
      [ours.getByText("My vendors"), theirs.getByText("Planning checklist")],
      [ours.getByText("Included with Crimson"), theirs.getByText("Included with Gold")],
      [
        ours.getByRole("button", { name: "Upgrade to Crimson" }),
        theirs.getByRole("button", { name: "Upgrade to Gold" }),
      ],
    ] as const;
    for (const [mine, rails] of pairs) expect(look(mine)).toEqual(look(rails));
  });

  it("gives focus back to Enquire in the listing when the composer is dismissed", async () => {
    await open(DESKTOP);
    const barn = await openListing("Rosewood Barn");
    const enquire = barn.getByRole("button", { name: "Enquire with Rosewood Barn" });
    enquire.focus();
    await userEvent.keyboard("{Enter}");
    await composer();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(enquire));
    expect(screen.getByRole("dialog", { name: "Rosewood Barn" })).toBeTruthy();
  });

  it("puts focus on the listing's Close once the enquiry has gone and Enquire with it", async () => {
    await open(DESKTOP);
    const barn = await openListing("Rosewood Barn");
    await userEvent.click(barn.getByRole("button", { name: "Enquire with Rosewood Barn" }));
    const dialog = await composer();
    await userEvent.fill(dialog.getByRole("textbox", { name: "Your message" }), MESSAGE);
    await userEvent.click(dialog.getByRole("button", { name: "Send" }));
    expect(await barn.findByText("Enquired")).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(barn.getByRole("button", { name: "Close" })),
    );
  });

  it("goes from the listing's dialog to Enquiries by keyboard, with no dialog left open", async () => {
    const shown = await open(DESKTOP);
    const quartet = await openListing("Quiet Quartet");
    quartet.getByRole("link", { name: "See your enquiry with Quiet Quartet" }).focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("button", { name: /^Rosewood Barn/ });
    expect(shown.sub()).toBe("enquiries");
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement?.tagName).toBe("H2");
  });

  it("asks for no vendor list and no budget anywhere in Vendors on Ivory", async () => {
    const shown = await open(DESKTOP);
    await card("Rosewood Barn");
    shown.setSub("enquiries");
    await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    await screen.findByRole("button", { name: "Move to a conversation" });
    shown.setSub("index");
    await screen.findByText("Included with Crimson");
    const asked = authFetch.mock.calls.map(([url]) => new URL(url, location.href).pathname);
    expect(asked.filter((path) => /\/(vendors|budget)$/.test(path))).toEqual([]);
  });

  it("puts the list in the card's place when the plan rises, with focus still in the panel", async () => {
    const shown = await open(DESKTOP, { sub: "index", tier: "gold" });
    screen.getByRole("button", { name: "Upgrade to Crimson" }).focus();
    shown.setTier("crimson");
    await waitFor(() => expect(screen.queryByText("Included with Crimson")).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("tabpanel"));
  });

  it("puts the card in the list's place when the plan falls, with focus still in the panel", async () => {
    const shown = await open(DESKTOP, { sub: "index", tier: "crimson" });
    (await screen.findByRole("button", { name: "Add vendor" })).focus();
    shown.setTier("gold");
    expect(await screen.findByText("Included with Crimson")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tabpanel")));
  });

  it("takes no focus when the plan changes and none was in the panel", async () => {
    const shown = await open(DESKTOP, { sub: "index", tier: "crimson" });
    await screen.findByRole("button", { name: "Add vendor" });
    expect(document.activeElement).toBe(document.body);
    shown.setTier("gold");
    expect(await screen.findByText("Included with Crimson")).toBeTruthy();
    await settle();
    expect(document.activeElement).toBe(document.body);
    const settings = screen.getByRole("button", { name: "Settings" });
    settings.focus();
    shown.setTier("crimson");
    await waitFor(() => expect(screen.queryByText("Included with Crimson")).toBeNull());
    expect(document.activeElement).toBe(settings);
  });
});
