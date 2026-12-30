import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));

import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetDeletedEnquiries } from "../../src/lib/deleted-enquiries";
import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { __resetEnquiriesCache, type EnquiryListItem } from "../../src/lib/enquiries-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { setBrowserText } from "../test-support/browser-text";
import { lettersOf, lettersShown, pastTheScreen } from "../test-support/cut-text";
import { useFallbackFonts } from "../test-support/fonts";
import { type PageOptions, renderOrganiserPage } from "../test-support/organiser-page";
import { backdrop, over } from "../test-support/painted";
import { usePhoneScrollbar } from "../test-support/phone-scrollbar";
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
  enquired: false,
  availability: listings()[0]!.availability,
};
const QUARTET = {
  ...LISTING,
  id: "LB",
  name: "Quiet Quartet",
  description: "Two violins, a viola and a cello, for the ceremony and the drinks after.",
  categories: ["music_entertainment"],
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
  lastMessageAt: epochMilliseconds() - 86_400_000,
});

const CONTACT = { email: "hello@rosewood-barn.example", phone: "02 5550 0101" };

let send: () => Response;
let move: () => Response;
let contact: () => Response | Promise<Response>;
let mustWait: object | null;
let enquired: "can_move" | "sender_left";
let inbox: EnquiryListItem[];
let firstMessageId: string;

beforeEach(() => {
  firstMessageId = "a";
  mustWait = null;
  enquired = "can_move";
  inbox = [BY_EMAIL];
  contact = () => json({ contact: CONTACT });
  const root = document.documentElement;
  root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
  root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
  send = () => json({ enquiry: enquiryRow({ directoryVendorId: "LA" }), created: true }, 201);
  move = () =>
    json(
      { enquiry: { ...BY_EMAIL, routing: "thread", zapChatId: "chat_1" }, outcome: "moved" },
      201,
    );
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = new URL(url, location.href).pathname.split("/wed_1")[1] ?? "";
    if (path === "/directory") return json({ listings: [BARN, QUARTET], total: 2 });
    if (path.endsWith("/availability")) return json({ availability: calendar() });
    if (path.endsWith("/contact")) return contact();
    if (init?.method === "DELETE") return json({ ok: true });
    if (path.endsWith("/reach"))
      return json({
        listing: { repliesByEmail: false, canReceive: true },
        mustWait,
        sharing: {
          enquired: path.includes("/dv_1/") ? enquired : null,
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
    if (path === "/enquiries") return json({ enquiries: inbox, nextCursor: null });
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
afterEach(async () => {
  resetToasts();
  __resetDeletedEnquiries();
  cleanup();
  __resetBudgetCache();
  __resetDirectoryCache();
  __resetEnquiriesCache();
  __resetVendorsCache();
  authFetch.mockReset();
  delete document.documentElement.dataset.theme;
  document.documentElement.removeAttribute("style");
  await setBrowserText(16);
});

async function open(look: Look, opts: Partial<PageOptions> = {}) {
  await page.viewport(look.viewport.width, look.viewport.height);
  document.documentElement.dataset.theme = look.theme;
  render(() => <Toaster position="bottom-right" topLayer />);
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
// WARNING: `page.screenshot` puts the browser's text back to 16px, so a page at larger text is shot over CDP.
async function shootAtTextSize(name: string) {
  await atRest();
  const { data } = await cdp().send("Page.captureScreenshot", { format: "png" });
  await commands.writeFile(`../../e2e-artifacts/vendor-tiers/${name}.png`, data, {
    encoding: "base64",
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
    const nextAt = epochMillisecondsToIso(epochMilliseconds() + 5 * 3_600_000);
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
      /^This wedding has sent 20 enquiries in the last 24 hours\. You can send the next one (today|tomorrow) at \d{1,2}:\d\d [ap]m\.$/,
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
    move = () => json({ enquiry: waiting, outcome: "moved" }, 201);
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

describe("an enquiry deleted from its thread", () => {
  it.each(LOOKS)("leaves the list and its toast, $viewport.name $theme", async (look) => {
    await open(look, { sub: "enquiries" });
    await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    const remove = await screen.findByRole("button", {
      name: "Delete enquiry with Rosewood Barn",
    });
    await screen.findByRole("button", { name: "Move to a conversation" });
    await atRest();
    const [back, end] = [screen.getByRole("button", { name: "Back" }), remove].map((el) =>
      el.getBoundingClientRect(),
    );
    expect(Math.abs(back!.top + back!.bottom - end!.top - end!.bottom)).toBeLessThan(4);
    expect(onScreen(remove)).toBe(true);
    expectRead(remove);
    await picture("delete-offer", look);
    await userEvent.click(remove);
    const said = await screen.findByText(/^Deleted your enquiry with “Rosewood Barn”/);
    expect(await screen.findByText("No enquiries yet")).toBeTruthy();
    await settle();
    expect(onScreen(said)).toBe(true);
    expectRead(said);
    await picture("deleted", look);
    await userEvent.click(
      screen.getByRole("button", { name: "Undo deleting your enquiry with “Rosewood Barn”" }),
    );
    expect(await screen.findByRole("button", { name: /^Rosewood Barn/ })).toBeTruthy();
  });
});

describe("a move that changed nothing", () => {
  it.each(
    LOOKS.flatMap((look) =>
      (
        [
          ["by_email", /^Nothing changed: this enquiry is still an email\.$/],
          ["sender_left", /^Nothing changed: the person who wrote this enquiry/],
        ] as const
      ).map(([outcome, words]) => ({ look, outcome, words })),
    ),
  )(
    "says why in the thread, $outcome, $look.viewport.name $look.theme",
    async ({ look, outcome, words }) => {
      move = () => json({ enquiry: BY_EMAIL, outcome }, 201);
      await open(look, { sub: "enquiries" });
      await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
      await userEvent.click(await screen.findByRole("button", { name: "Move to a conversation" }));
      const note = await screen.findByText(words);
      await atRest();
      expect(onScreen(note)).toBe(true);
      expectRead(note);
      await picture(`move-${outcome}`, look);
    },
  );

  it.each(LOOKS)("keeps the offer when nobody can say yet, $viewport.name $theme", async (look) => {
    move = () => json({ error: "move_undecided" }, 503);
    await open(look, { sub: "enquiries" });
    await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Move to a conversation" }));
    expect(await screen.findByText(/^We couldn't move your enquiry just now\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move to a conversation" })).toBeTruthy();
    await picture("move-undecided", look);
  });
});

describe("an enquiry whose sender may not read enquiries, painted", () => {
  const ADVICE = /person who wrote this enquiry can't read this wedding's enquiries any more\./;

  it.each(
    LOOKS.flatMap((look) =>
      (
        [
          ["email", { routing: "email" }],
          ["waiting", { routing: "thread", zapChatId: null }],
        ] as const
      ).map(([state, given]) => ({ look, state, given })),
    ),
  )("says what to do, $state, $look.viewport.name $look.theme", async ({ look, state, given }) => {
    enquired = "sender_left";
    inbox = [{ ...BY_EMAIL, ...given, senderLeft: true }];
    firstMessageId = "pending";
    await open(look, { sub: "enquiries" });
    await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    const note = await screen.findByText(ADVICE);
    await atRest();
    expect(screen.queryByText(/within a day|once they subscribe/)).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onScreen(note)).toBe(true);
    expectRead(note);
    await picture(`sender-left-${state}`, look);
  });
});

describe("a listing's contact details, painted", () => {
  it.each(LOOKS)("while they load and when they fail, $viewport.name $theme", async (look) => {
    let land: (res: Response) => void = () => {};
    contact = () => new Promise((resolve) => (land = resolve));
    await open(look);
    const barn = await openListing("Rosewood Barn");
    await barn.findByRole("grid");
    const wait = await barn.findByText("Loading contact details…");
    await waitFor(() => expect(getComputedStyle(wait).opacity).toBe("1"));
    await picture("contact-loading", look);
    land(json({ error: "x" }, 500));
    const failed = await barn.findByText("The rest of this listing didn't load.");
    const again = barn.getByRole("button", { name: "Try again" });
    expectRead(failed, again);
    await picture("contact-failed", look);
    contact = () => json({ contact: CONTACT });
    await userEvent.click(again);
    const email = await barn.findByText(CONTACT.email);
    expectRead(email, barn.getByText(CONTACT.phone));
    await picture("contact", look);
  });
});

describe("a composer that must wait, painted", () => {
  it.each(LOOKS)("says so as it opens, $viewport.name $theme", async (look) => {
    const nextAt = epochMillisecondsToIso(epochMilliseconds() + 5 * 3_600_000);
    mustWait = { error: "enquired_recently", nextAt };
    await open(look);
    const barn = await card("Rosewood Barn");
    await userEvent.click(barn.getByRole("button", { name: "Enquire with Rosewood Barn" }));
    const dialog = await composer();
    const said = dialog.getByText(/^It's too soon to write to this vendor again\./);
    expect(onScreen(said)).toBe(true);
    expectRead(said);
    await picture("must-wait", look);
  });
});

describe("the days beside a listing's events in the narrow frame", () => {
  it.each([
    [390, 20],
    [320, 32],
    [320, 20],
    [280, 16],
  ])("each stand on a line of their own, at %i px and %i px text", async (width, text) => {
    await page.viewport(width, 844);
    await setBrowserText(text);
    useFallbackFonts();
    renderOrganiserPage({ module: "vendors", sub: "browse", tier: "ivory" });
    await document.fonts.ready;
    const barn = await card("Rosewood Barn");
    const under = (list: HTMLElement) =>
      [...list.querySelectorAll("li [data-status]")].map((mark) => {
        const day = mark.previousElementSibling!.getBoundingClientRect();
        const at = mark.getBoundingClientRect();
        const edge = mark.closest("li")!.getBoundingClientRect();
        return at.top >= day.bottom - 0.5 && at.right <= edge.right + 0.5;
      });
    const onCard = under(barn.getByRole("list", { name: "Your events" }));
    expect(onCard.length).toBeGreaterThan(1);
    expect(onCard).toEqual(onCard.map(() => true));
    barn.getByRole("list", { name: "Your events" }).scrollIntoView({ block: "center" });
    await shootAtTextSize(`marks-card-${width}-${text}`);
    const dialog = await openListing("Rosewood Barn");
    const list = await dialog.findByRole("list", { name: "Your events" });
    const inDialog = under(list);
    expect(inDialog.length).toBeGreaterThan(1);
    expect(inDialog).toEqual(inDialog.map(() => true));
    list.scrollIntoView({ block: "center" });
    await shootAtTextSize(`marks-listing-${width}-${text}`);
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
    const nextAt = epochMillisecondsToIso(epochMilliseconds() + 5 * 3_600_000);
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

describe("an enquiry whose events changed, to a vendor who replies by email", () => {
  it("says so over Send, under the email line, and leaves focus on Send", async () => {
    const rest = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      const answer = await rest(url, init);
      if (!url.endsWith("/reach")) return answer;
      const { sharing } = (await answer.json()) as { sharing: unknown };
      return json({ listing: { repliesByEmail: true, canReceive: true }, sharing });
    });
    send = () => json({ error: "event_details_changed" }, 409);
    await open({ viewport: VIEWPORTS[0], theme: "light" });
    const barn = await card("Rosewood Barn");
    await userEvent.click(barn.getByRole("button", { name: "Enquire with Rosewood Barn" }));
    const dialog = await composer();
    const standing = dialog.getByText(/^This vendor replies by email/);
    await userEvent.fill(dialog.getByRole("textbox", { name: "Your message" }), MESSAGE);
    const button = dialog.getByRole("button", { name: "Send" });
    await userEvent.click(button);
    const alert = await dialog.findByRole("alert");
    expect(alert.textContent).toMatch(/^Your events changed\./);
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect([alert, button].map(onScreen)).toEqual([true, true]);
    expect(standing.getBoundingClientRect().bottom).toBeLessThan(alert.getBoundingClientRect().top);
    expectRead(standing, alert);
  });
});

describe("vendors on Ivory at 320 px wide and 32 px text", () => {
  const NARROW = { name: "large-text", width: 320, height: 844 } as const;
  const shoot = (state: string) => shootAtTextSize(`${state}-${NARROW.name}`);
  const openNarrow = async (sub: string) => {
    await page.viewport(NARROW.width, NARROW.height);
    await setBrowserText(32);
    useFallbackFonts();
    usePhoneScrollbar();
    renderOrganiserPage({ module: "vendors", sub, tier: "ivory" });
    await document.fonts.ready;
  };
  const cutIn = (root: Element, ...words: Element[]): string[] => {
    const text = getComputedStyle(document.documentElement).fontSize;
    const { right } = root.getBoundingClientRect();
    return [
      ...(text === "32px" ? [] : [`the text is ${text}`]),
      ...pastTheScreen(root),
      ...words
        .filter((el) => {
          const box = el.getBoundingClientRect();
          const whole = lettersShown(el) === lettersOf(el.textContent);
          return !whole || box.left < 0 || box.right > right + 0.5;
        })
        .map((el) => el.textContent),
    ];
  };
  const cutDays = (list: HTMLElement): string[] => {
    const marks = [...list.querySelectorAll("li [data-status]")];
    if (marks.length === 0) return ["no day is marked"];
    return marks.flatMap((mark) => {
      const words = [...mark.previousElementSibling!.children];
      const at = mark.getBoundingClientRect();
      const under = words.filter((word) => {
        const range = document.createRange();
        range.selectNodeContents(word);
        const drawn = range.getBoundingClientRect();
        return drawn.right > at.left && drawn.bottom > at.top;
      });
      return cutIn(
        mark.closest("li")!,
        ...words,
        mark.querySelector("[data-status-label]")!,
      ).concat(under.map((word) => `${word.textContent} under its mark`));
    });
  };
  it("shows the locked card whole", async () => {
    await openNarrow("index");
    const panel = screen.getByRole("tabpanel");
    const parts = within(panel);
    expect(
      cutIn(
        panel,
        parts.getByRole("heading", { name: "My vendors" }),
        parts.getByText("Included with Crimson"),
        parts.getByText(/^Keep the vendors/),
        parts.getByRole("button", { name: "Upgrade to Crimson" }),
      ),
    ).toEqual([]);
    await shoot("locked-card");
  });

  it("shows each listing's actions whole, on its card and in its dialog", async () => {
    await openNarrow("browse");
    const barn = await card("Rosewood Barn");
    const enquire = barn.getByRole("button", { name: "Enquire with Rosewood Barn" });
    expect(
      cutIn(enquire.closest("li")!, enquire, barn.getByRole("button", { name: "View" })),
    ).toEqual([]);
    expect(cutDays(barn.getByRole("list", { name: "Your events" }))).toEqual([]);
    const quartet = await card("Quiet Quartet");
    const link = quartet.getByRole("link", { name: "See your enquiry with Quiet Quartet" });
    expect(cutIn(link.closest("li")!, link, quartet.getByText("Enquired"))).toEqual([]);
    enquire.scrollIntoView({ block: "end" });
    await shoot("browse");
    const theirs = await openListing("Quiet Quartet");
    const inside = theirs.getByRole("link", { name: "See your enquiry with Quiet Quartet" });
    expect(cutIn(inside.closest("dialog")!, inside, theirs.getByText("Enquired"))).toEqual([]);
    expect(cutDays(await theirs.findByRole("list", { name: "Your events" }))).toEqual([]);
    inside.scrollIntoView({ block: "center" });
    await shoot("listing-enquired");
  });

  it("shows the refusal whole, over Send", async () => {
    const nextAt = epochMillisecondsToIso(epochMilliseconds() + 5 * 3_600_000);
    send = () => json({ error: "enquiry_limit", limit: 5, nextAt }, 429);
    await openNarrow("browse");
    const barn = await card("Rosewood Barn");
    await userEvent.click(barn.getByRole("button", { name: "Enquire with Rosewood Barn" }));
    const dialog = await composer();
    await userEvent.fill(dialog.getByRole("textbox", { name: "Your message" }), MESSAGE);
    const button = dialog.getByRole("button", { name: "Send" });
    await userEvent.click(button);
    const alert = await dialog.findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(cutIn(alert.closest("dialog")!, alert, button)).toEqual([]);
    expect(onScreen(button)).toBe(true);
    await shoot("refusal");
  });

  it("shows the move to a conversation whole", async () => {
    await openNarrow("enquiries");
    await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    const button = await screen.findByRole("button", { name: "Move to a conversation" });
    expect(
      cutIn(
        screen.getByRole("tabpanel"),
        button,
        screen.getByText("Rosewood Barn now takes enquiries in Cire."),
      ),
    ).toEqual([]);
    button.scrollIntoView({ block: "center" });
    await shoot("move-offer");
  });

  it("gives the vendor's name the whole of its own line in the thread, under Back and Delete", async () => {
    await openNarrow("enquiries");
    await userEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    const back = await screen.findByRole("button", { name: "Back" });
    const remove = screen.getByRole("button", { name: "Delete enquiry with Rosewood Barn" });
    const panel = screen.getByRole("tabpanel");
    const name = within(panel.querySelector<HTMLElement>("[data-enquiry-thread]")!).getByText(
      "Rosewood Barn",
    );
    expect(cutIn(panel, back, remove, name)).toEqual([]);
    const under = Math.max(
      back.getBoundingClientRect().bottom,
      remove.getBoundingClientRect().bottom,
    );
    expect(name.getBoundingClientRect().top).toBeGreaterThanOrEqual(under);
    back.scrollIntoView({ block: "center" });
    await shoot("thread-head");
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
    ] as const;
    for (const [mine, rails] of pairs) expect(look(mine)).toEqual(look(rails));
    const { color: _gold, ...word } = look(
      ours.getByRole("button", { name: "Upgrade to Crimson" }),
    );
    expect(look(theirs.getByRole("button", { name: "Upgrade to Gold" }))).toMatchObject(word);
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

  it("draws the ring on the tab panel and on the list of enquiries when focus is sent there", async () => {
    const ring = (el: Element) => {
      const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(el);
      return { outlineStyle, outlineWidth, outlineColor };
    };
    const shown = await open(DESKTOP, { sub: "enquiries" });
    await screen.findByRole("button", { name: /^Rosewood Barn/ });
    screen.getByRole("tab", { name: "Enquiries" }).focus();
    await userEvent.keyboard("{Tab}");
    const panel = screen.getByRole("tabpanel");
    expect(document.activeElement).toBe(panel);
    expect(ring(panel)).toMatchObject({ outlineStyle: "solid", outlineWidth: "2px" });
    const theirs = ring(panel);
    move = () => json({ error: "enquiry_not_found" }, 404);
    screen.getByRole("button", { name: /^Rosewood Barn/ }).focus();
    await userEvent.keyboard("{Enter}");
    (await screen.findByRole("button", { name: "Move to a conversation" })).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Move to a conversation" })).toBeNull(),
    );
    const list = document.activeElement!;
    expect(list).not.toBe(document.body);
    expect(panel.contains(list)).toBe(true);
    expect(ring(list)).toEqual(theirs);
    expect(shown.sub()).toBe("enquiries");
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

  it("opens with no error in the console", async () => {
    const logged = vi.spyOn(console, "error");
    await open(DESKTOP);
    await card("Rosewood Barn");
    const errors = logged.mock.calls.flat().filter((said) => said instanceof Error);
    logged.mockRestore();
    expect(errors.map(String)).toEqual([]);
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
