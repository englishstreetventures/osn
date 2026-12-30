import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => "t", error: () => "t", info: () => "t", remove: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));
vi.mock("@cire/invite-designs", () => ({
  DESIGNS: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_DESIGN_ID: "classic",
}));

import { __resetEventsCache } from "../../src/lib/events-store";
import type { RsvpAnswersView, RsvpAnswerRow } from "../../src/lib/rsvp-answers-api";
import type { QuestionOption, RsvpQuestion } from "../../src/lib/rsvp-questions-api";
import { EVENTS_300, RSVPS_300 } from "../test-support/guests-300";
import { LIMIT, panelTo, rect, SIZES, whenStill } from "../test-support/guests-stack";
import { type PageRoutes, renderOrganiserPage, routeFetch } from "../test-support/organiser-page";

const EVENT = EVENTS_300[0]!.id;
const FIRST_DRAW_MS = 10_000;
const LONG = "Barramundi".repeat(8);

const option = (label: string, retired = false): QuestionOption => ({
  id: label,
  label,
  sortOrder: 0,
  retired,
  chosen: true,
  shownCount: 1,
});
const question = (id: string, over: Partial<RsvpQuestion>): RsvpQuestion => ({
  id,
  eventId: EVENT,
  kind: "text",
  scope: "person",
  prompt: id,
  sortOrder: 0,
  rev: 0,
  retired: false,
  answerCount: 1,
  retiredSelections: 0,
  options: [],
  ...over,
});
const QUESTIONS = [
  question("dinner", {
    kind: "meal",
    prompt: "What would you like for dinner?",
    options: [option("Slow-roast lamb"), option("Pumpkin pie"), option(LONG, true)],
  }),
  question("bus", { kind: "yes_no", scope: "household", prompt: "Do you need the bus?" }),
  question("song", { prompt: `Which song? ${LONG}` }),
  question("hotel", { prompt: "Which hotel?", retired: true }),
];

const guest = (n: number, familyName = `Household ${n}`) => ({
  guestId: `gst_${n}`,
  firstName: `Guest ${n}`,
  lastName: "Sampleton",
  familyName,
});
const answer = (questionId: string, n: number, over: Partial<RsvpAnswerRow>): RsvpAnswerRow => ({
  ...guest(n),
  questionId,
  familyId: `fam_${n}`,
  optionId: null,
  textValue: null,
  boolValue: null,
  optionRetired: false,
  answeredBy: "guest",
  ...over,
});
const ofHousehold = { guestId: null, firstName: null, lastName: null } as const;
const VIEW: RsvpAnswersView = {
  answers: [
    ...Array.from({ length: 70 }, (_, n) => answer("dinner", n, { optionId: "Slow-roast lamb" })),
    answer("bus", 1, { ...ofHousehold, boolValue: true }),
    answer("bus", 2, { ...ofHousehold, boolValue: false }),
    answer("song", 1, { textValue: `Stars, please. ${LONG}` }),
    answer("hotel", 2, { textValue: "The one by the river" }),
  ],
  complete: true,
  meal: {
    questionId: "dinner",
    attending: 73,
    confirmed: [
      { optionId: "Slow-roast lamb", label: "Slow-roast lamb", count: 70 },
      { optionId: "Pumpkin pie", label: "Pumpkin pie", count: 0 },
    ],
    needsReview: [{ ...guest(80, LONG), optionId: LONG, label: LONG }],
    noChoice: [guest(81), guest(82)],
  },
};

const read = {
  name: "Guest 81 Sampleton",
  plusOne: false,
  reply: { status: "attending", dietary: "", dietaryPresets: [], consentSource: "guest" },
  canAsk: true,
  questions: [
    {
      id: "dinner",
      kind: "meal",
      scope: "person",
      prompt: "What would you like for dinner?",
      rev: 0,
      options: ["Slow-roast lamb", "Pumpkin pie"].map((label) => ({ id: label, label })),
    },
  ],
  answers: [],
  hidden: [],
  removedBy: { declined: [], maybe: [] },
  basis: "basis-1",
};

const ROUTES: PageRoutes = {
  events: EVENTS_300,
  rsvps: RSVPS_300,
  questions: { questions: QUESTIONS },
  answers: VIEW,
  reply: read,
};

const open = (sub = "answers") => {
  routeFetch(authFetch, ROUTES);
  renderOrganiserPage({ module: "guests", sub, pageEvent: EVENT });
};
const settled = async () => {
  await document.fonts.ready;
  await whenStill();
};
const fits = () => document.documentElement.scrollWidth <= document.documentElement.clientWidth;
const shoot = async (name: string) => {
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.dataset.theme = theme;
    // oxlint-disable-next-line no-await-in-loop -- one page, one theme at a time
    await whenStill();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.screenshot({ path: `../../.vitest/answers/${name}-${theme}.png` });
  }
  delete document.documentElement.dataset.theme;
};
const pressFor = (name: string) =>
  screen.findByRole(
    "button",
    { name: `Edit reply for ${name} Sampleton` },
    { timeout: FIRST_DRAW_MS },
  );

describe("the Answers page, laid out", () => {
  afterEach(() => {
    cleanup();
    __resetEventsCache();
    authFetch.mockReset();
  });

  it.each(SIZES)(
    "keeps the longest words on the page at %ipx, form open",
    async (width, height) => {
      await page.viewport(width, height);
      open();
      const button = await pressFor("Guest 81");
      await settled();
      await shoot(`${width}-top`);
      expect(fits()).toBe(true);
      const bar = rect(document.querySelector("[data-view-bar]")!);
      for (const el of document.querySelectorAll("[data-view-bar] :is(input, select)")) {
        expect(rect(el).right).toBeLessThanOrEqual(bar.right);
      }
      const boxOf = (dish: string) => {
        const label = screen.getAllByText(dish, { selector: "span[dir]" })[0]!;
        const box = label.closest<HTMLElement>("details, [data-empty-choice]")!;
        const frame = rect(box);
        const { borderRadius } = getComputedStyle(box);
        return [
          frame.height,
          frame.left,
          frame.right,
          borderRadius,
          getComputedStyle(label).fontSize,
          getComputedStyle(label).fontFamily,
        ];
      };
      expect(boxOf("Pumpkin pie")).toEqual(boxOf("Slow-roast lamb"));
      const labels = ["Slow-roast lamb", "Pumpkin pie"].map(
        (dish) => rect(screen.getAllByText(dish, { selector: "span[dir]" })[0]!).left,
      );
      expect(labels[1]).toBe(labels[0]);
      for (const el of document.querySelectorAll("[role=tabpanel] :is(h3, h4, p, span, button)")) {
        expect(rect(el).right).toBeLessThanOrEqual(window.innerWidth);
      }
      await userEvent.click(button);
      const group = await screen.findByRole("group", { name: "Reply for Guest 81 Sampleton" });
      const status = () => within(group).getByRole("combobox", { name: "Status" });
      await vi.waitFor(() => expect(status()).toHaveFocus());
      await settled();
      expect(fits()).toBe(true);
      await shoot(`${width}-form`);
      screen.getByRole("heading", { name: "No longer asked" }).scrollIntoView({ block: "end" });
      await shoot(`${width}-foot`);
    },
  );

  it("holds the form's height while the reply is read", async () => {
    await page.viewport(1280, 800);
    routeFetch(authFetch, ROUTES);
    const routed = authFetch.getMockImplementation()!;
    let land = () => {};
    const reading = new Promise<void>((resolve) => (land = resolve));
    authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (/\/guests\/[^/]+\/rsvps\//.test(url)) await reading;
      return routed(url, init);
    });
    renderOrganiserPage({ module: "guests", sub: "answers", pageEvent: EVENT });
    await userEvent.click(await pressFor("Guest 81"));
    const group = await screen.findByRole("group", { name: "Reply for Guest 81 Sampleton" });
    expect(group).toHaveFocus();
    const waiting = rect(group).height;
    land();
    await within(group).findByRole("combobox", { name: "Status" });
    await settled();
    expect(Math.abs(rect(group).height - waiting)).toBeLessThanOrEqual(40);
  });

  it("gives each Edit reply 44px on a phone, and no neighbour's", async () => {
    await page.viewport(390, 844);
    open();
    await pressFor("Guest 81");
    await settled();
    const buttons = [...document.querySelectorAll<HTMLElement>("[data-answer-edit]")];
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      button.scrollIntoView({ block: "center" });
      const box = rect(button);
      for (const dy of [-21, 21]) {
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2 + dy);
        expect(hit?.closest("[data-answer-edit]")).toBe(button);
      }
    }
  });

  it("keeps a control reached backwards clear of the bar, and a search at the top", async () => {
    await page.viewport(390, 844);
    open();
    const last = await pressFor("Guest 82");
    await settled();
    const foot = () => rect(document.querySelector("[data-view-bar]")!).bottom;
    last.focus({ preventScroll: true });
    window.scrollTo(0, scrollY + rect(last).bottom);
    for (let i = 0; i < 3; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one key after another
      await userEvent.tab({ shift: true });
      expect(rect(document.activeElement!).top).toBeGreaterThanOrEqual(foot());
    }
    window.scrollTo(0, document.documentElement.scrollHeight);
    await userEvent.fill(screen.getByRole("searchbox"), "Guest 81");
    await vi.waitFor(() =>
      expect(rect(document.querySelector("[data-answer-section]")!).top).toBeGreaterThanOrEqual(
        foot() - 1,
      ),
    );
    await vi.waitFor(() =>
      expect(screen.getAllByRole("status").map((el) => el.textContent)).toContain("1 match."),
    );
  });

  it.each(SIZES)("keeps what holds at the top inside its limit at %ipx", async (width, height) => {
    await page.viewport(width, height);
    open();
    await pressFor("Guest 81");
    await settled();
    window.scrollTo(0, (document.documentElement.scrollHeight - height) / 2);
    await settled();
    expect(scrollY).toBeGreaterThan(200);
    const panel = rect(document.querySelector("[data-view-bar]")!);
    const held = [...document.querySelectorAll("body *")].filter(
      (el) =>
        getComputedStyle(el).position === "sticky" &&
        rect(el).top < LIMIT[width] &&
        rect(el).right > panel.left,
    );
    expect(held).toContain(document.querySelector("[data-view-bar]"));
    const foot = Math.max(...held.map((el) => rect(el).bottom));
    expect(foot).toBeLessThanOrEqual(LIMIT[width]);
  });

  it("holds the page still when a read lands, and brings a new event to its top", async () => {
    await page.viewport(390, 844);
    open();
    await pressFor("Guest 81");
    await settled();
    const reads = (event: string) =>
      authFetch.mock.calls.filter(([url]) => String(url).includes(`/rsvp-answers?event=${event}`))
        .length;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await settled();
    const deep = scrollY;
    expect(deep).toBeGreaterThan(200);
    vi.setSystemTime(epochMilliseconds() + 60_000);
    onTestFinished(() => {
      vi.useRealTimers();
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(reads(EVENT)).toBe(2));
    await settled();
    expect(scrollY).toBe(deep);

    const next = EVENTS_300[1]!;
    await userEvent.click(screen.getByRole("tab", { name: next.name }));
    await vi.waitFor(() => expect(reads(next.id)).toBe(1));
    await settled();
    const top = rect(document.querySelector("[role=tabpanel]")!).top;
    const foot = rect(document.querySelector("[data-view-bar]")!).bottom;
    expect(top).toBeGreaterThanOrEqual(foot - 1);
  });

  it("shows sixty names under a dish, then all of them", async () => {
    await page.viewport(1280, 800);
    open();
    await pressFor("Guest 81");
    await userEvent.click(screen.getByText("Slow-roast lamb", { selector: "summary *" }));
    const names = () => screen.getByRole("list", { name: "Slow-roast lamb" }).children.length;
    expect(names()).toBe(60);
    await userEvent.click(screen.getByRole("button", { name: "Show all 70: Slow-roast lamb" }));
    await vi.waitFor(() => expect(names()).toBe(70));
    expect(document.activeElement).toBe(
      screen.getByRole("list", { name: "Slow-roast lamb" }).children[60],
    );
  });

  it("opens the menu under its button, whole on the page", async () => {
    for (const [width, height] of SIZES) {
      // oxlint-disable-next-line no-await-in-loop -- one page, one size at a time
      await page.viewport(width, height);
      open();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await userEvent.click(await screen.findByRole("button", { name: "Download" }));
      // oxlint-disable-next-line no-await-in-loop -- as above
      const menu = await screen.findByRole("menu");
      // oxlint-disable-next-line no-await-in-loop -- as above
      await settled();
      expect(rect(menu).left).toBeGreaterThanOrEqual(0);
      expect(rect(menu).right).toBeLessThanOrEqual(window.innerWidth);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await shoot(`${width}-menu`);
      cleanup();
      __resetEventsCache();
    }
  });

  it.each(["rsvps", "questions", "answers"])(
    "leaves the events of %s what a phone has beside five icons",
    async (sub) => {
      for (const [width, room] of [
        [320, 62],
        [375, 112],
        [390, 128],
      ] as const) {
        // oxlint-disable-next-line no-await-in-loop -- one page, one size at a time
        await page.viewport(width, 844);
        open(sub);
        // oxlint-disable-next-line no-await-in-loop -- as above
        const strip = await screen.findByRole("tablist", { name: "Events" });
        // oxlint-disable-next-line no-await-in-loop -- as above
        await whenStill();
        expect(rect(strip.parentElement!).width, `${sub} at ${width}`).toBeGreaterThanOrEqual(room);
        cleanup();
        __resetEventsCache();
      }
    },
  );

  it.each(["rsvps", "questions", "answers"])(
    "leaves the events of %s 8rem of the bar beside five tabs, at each fold",
    async (sub) => {
      await page.viewport(1439, 800);
      open(sub);
      await screen.findByRole("tablist", { name: "Events" });
      for (const rem of [61, 56, 50, 48, 47, 41, 37, 36]) {
        for (const px of [rem * 16 + 1, rem * 16 - 1]) {
          // oxlint-disable-next-line no-await-in-loop -- one panel, one width at a time
          await panelTo(px);
          // oxlint-disable-next-line no-await-in-loop -- as above
          await whenStill();
          const bar = document.querySelector("[data-view-bar]")!;
          const strip = rect(screen.getByRole("tablist", { name: "Events" }).parentElement!);
          const after = [...bar.querySelectorAll("button:not([role=tab])")]
            .map(rect)
            .filter((box) => box.top < strip.bottom && box.left > strip.left)
            .map((box) => box.left);
          const right = Math.min(strip.right, rect(bar).right, ...after);
          expect(right - strip.left, `${sub} at ${px}`).toBeGreaterThanOrEqual(8 * 16);
        }
      }
    },
  );
});
