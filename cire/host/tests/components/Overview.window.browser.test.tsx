import { cleanup, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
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

import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import type { Tier } from "../../src/lib/tiers";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { renderOrganiserPage } from "../test-support/organiser-page";
import { usePhoneScrollbar } from "../test-support/phone-scrollbar";
import { resetViewCaches } from "../test-support/view-caches";

const SHOTS = "../../../../e2e-artifacts/cire-host/window-shell";

const SMALL_WINDOWS = [
  ["folded", 382, 580],
  ["half a split screen", 385, 571],
  ["folded, on its side", 594, 368],
] as const;

function dayKey(days: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const longTask = (id: string, days: number) => ({
  id,
  title: "Look into travel and places to stay for guests coming from afar",
  notes: null,
  dueAt: dayKey(days),
  status: "open",
  sortOrder: 0,
  assigneeIds: [],
});
const payment = (id: string, days: number) => ({
  id,
  budgetItemId: "b_1",
  label: "Second instalment for the marquee",
  amountMinor: 1_250_000,
  dueAt: dayKey(days),
  paidAt: null,
  createdAt: 1,
});
const event = (id: string, name: string, days: number) => ({
  id,
  name,
  slug: id,
  sortOrder: 0,
  startAt: `${dayKey(days)}T03:00:00.000Z`,
  endAt: `${dayKey(days)}T09:00:00.000Z`,
  timezone: "Australia/Sydney",
  address: null,
  description: "",
});

interface Wedding {
  tier?: Tier;
  canManage?: boolean;
  tasks?: readonly unknown[];
  payments?: readonly unknown[];
  events?: readonly unknown[];
  month?: string | null;
  replies?: boolean;
  counts?: { invited: number; attending: number; responded: number };
  repliesAfter?: Promise<void>;
  settingsFail?: boolean;
}

function route(wedding: Wedding = {}) {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const events = wedding.events ?? [event("ev_1", "Ceremony", 135)];
  authFetch.mockImplementation(async (input: unknown) => {
    const path = String(input).split("?")[0]!;
    if (path.endsWith("/settings")) {
      if (wedding.settingsFail) return json({ error: "internal" }, 500);
      return json({
        wedding: {
          id: "wed_1",
          slug: "rosa-and-viktor",
          displayName: "Rosa & Viktor",
          weddingMonth: wedding.month === undefined ? dayKey(135).slice(0, 7) : wedding.month,
          guestCountEstimate: 220,
          currency: "AUD",
          budgetTotalMinor: 5_000_000,
          rsvpDeadline: null,
          rsvpDeadlineTimezone: null,
        },
      });
    }
    if (path.endsWith("/rsvps")) {
      await wedding.repliesAfter;
      if (wedding.replies === false) return json({ events: [] });
      return json({
        events: [
          {
            id: "ev_1",
            name: "Ceremony",
            invited: 240,
            attending: 128,
            declined: 24,
            maybe: 8,
            responded: 160,
            noResponse: 80,
            guests: [],
            unresponded: [],
            ...wedding.counts,
          },
        ],
      });
    }
    if (path.endsWith("/events")) return json(events);
    if (path.endsWith("/guests")) {
      return json([
        {
          guestId: "g_1",
          familyId: "f_1",
          publicId: "p_1",
          familyName: "Okafor",
          firstName: "Ada",
          lastName: "Okafor",
          nickname: null,
        },
      ]);
    }
    if (path.endsWith("/tasks")) return json({ tasks: wedding.tasks ?? [] });
    if (path.endsWith("/vendors")) return json({ vendors: [] });
    if (path.endsWith("/budget")) {
      return json({
        items: [],
        payments: wedding.payments ?? [],
        budgetTotalMinor: 5_000_000,
        currency: "AUD",
      });
    }
    return json({});
  });
}

const strip = () => document.querySelector<HTMLElement>("[data-overview-strip]")!;
const bodyParts = () =>
  [...document.querySelector(".overview-body")!.children].flatMap((el) =>
    getComputedStyle(el).display === "contents" ? Array.from(el.children) : [el],
  );
const stripWords = () => strip().textContent!.replaceAll(/\s+/g, " ").trim();
const footOfPage = () =>
  document.querySelector("nav[data-tab-bar]")?.getBoundingClientRect().top ?? innerHeight;

async function open(width: number, height: number, wedding?: Wedding) {
  await page.viewport(width, height);
  if (width < 1000) usePhoneScrollbar();
  route(wedding);
  renderOrganiserPage({
    module: "overview",
    sub: "",
    canManage: wedding?.canManage,
    tier: wedding?.tier,
  });
  await vi.waitFor(() => {
    const brief = document.querySelector(".overview-brief");
    if (!brief || brief.closest("[data-skeleton-outline]")) throw new Error("still the outline");
  });
  await screen.findByText("What’s next");
  await document.fonts.ready;
}

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("style");
  authFetch.mockReset();
  __resetBudgetCache();
  __resetEventsCache();
  __resetGuestsCache();
  __resetTasksCache();
  __resetVendorsCache();
  resetViewCaches();
});

const LATE = {
  tasks: { tasks: [longTask("t_1", -9), longTask("t_2", -6), longTask("t_3", -3)] },
  payments: { payments: [payment("p_1", -9), payment("p_2", -6), payment("p_3", -3)] },
} as const;

describe("a small window opens on what is late", () => {
  for (const [name, width, height] of SMALL_WINDOWS) {
    for (const kind of ["tasks", "payments"] as const) {
      it(`shows the first three late ${kind} before any scroll, ${name}`, async () => {
        await open(width, height, LATE[kind]);
        const rows = within(await screen.findByRole("list", { name: "Overdue" })).getAllByRole(
          "listitem",
        );
        await page.screenshot({ path: `${SHOTS}/overview-${width}x${height}-${kind}.png` });
        expect(rows).toHaveLength(3);
        expect(window.scrollY).toBe(0);
        expect(rows[2]!.getBoundingClientRect().bottom).toBeLessThanOrEqual(footOfPage());
      });
    }
  }
});

it("stands what is late, and nothing else, on the error ground under an error heading", async () => {
  await open(1280, 900, {
    tasks: [longTask("t_1", -3), longTask("t_2", 1), longTask("t_3", 30)],
    events: [event("ev_1", "Ceremony", 200)],
  });
  const looks = within(document.querySelector<HTMLElement>(".overview-agenda")!)
    .getAllByRole("list")
    .map((list) => {
      const heading = document.getElementById(list.getAttribute("aria-labelledby")!)!;
      let ground: Element | null = list;
      while (ground && getComputedStyle(ground).backgroundColor === "rgba(0, 0, 0, 0)") {
        ground = ground.parentElement;
      }
      return {
        name: heading.textContent!.trim(),
        ground: getComputedStyle(ground!).backgroundColor,
        ink: getComputedStyle(heading).color,
      };
    });
  expect(looks[0]!.name).toBe("Overdue");
  expect(looks.length).toBeGreaterThan(1);
  for (const other of looks.slice(1)) {
    expect(other.ground, `${other.name}`).not.toBe(looks[0]!.ground);
    expect(other.ink, `${other.name}`).not.toBe(looks[0]!.ink);
  }
});

describe("later tasks on a small window", () => {
  const wedding = {
    tasks: [longTask("t_1", -3), longTask("t_2", 20), longTask("t_3", 30)],
    events: [event("ev_1", "Ceremony", 200)],
  };

  for (const [name, width, height] of SMALL_WINDOWS) {
    it(`wait behind a count and take focus when shown, ${name}`, async () => {
      await open(width, height, wedding);
      const more = await screen.findByRole("button", { name: "2 more later" });
      expect(screen.queryByRole("list", { name: "Later" })).toBeNull();
      await userEvent.click(more);
      const rows = within(await screen.findByRole("list", { name: "Later" })).getAllByRole(
        "button",
      );
      expect(rows).toHaveLength(2);
      expect(document.activeElement).toBe(rows[0]);
      expect(screen.queryByRole("button", { name: "2 more later" })).toBeNull();
    });
  }

  it("show at once when nothing stands above them", async () => {
    await open(382, 580, { ...wedding, tasks: wedding.tasks.slice(1) });
    const later = await screen.findByRole("list", { name: "Later" });
    expect(within(later).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /more later/ })).toBeNull();
  });

  it("show at once where there is room", async () => {
    await open(1280, 900, wedding);
    expect(await screen.findByRole("list", { name: "Later" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /more later/ })).toBeNull();
  });
});

describe("the summary strip", () => {
  const states: readonly (readonly [string, Wedding, string])[] = [
    ["days to go", {}, "135 days to Ceremony"],
    ["the day before", { events: [event("ev_1", "Ceremony", 1)] }, "Ceremony is tomorrow"],
    ["the day", { events: [event("ev_1", "Ceremony", 0)] }, "Ceremony is today"],
    ["a month alone", { events: [], month: "2099-03" }, "Wedding month: March 2099"],
    ["no month", { events: [], month: null }, "No wedding month yet"],
    ["a failed read", { events: [], settingsFail: true }, "Couldn't load your wedding month"],
  ];
  for (const [name, wedding, words] of states) {
    it(`says the countdown in one line: ${name}`, async () => {
      await open(382, 580, wedding);
      await expect.poll(stripWords).toContain(words);
      expect(strip().offsetHeight).toBeGreaterThan(0);
      expect(strip().offsetHeight).toBeLessThanOrEqual(80);
      expect(strip().scrollWidth).toBeLessThanOrEqual(strip().clientWidth);
    });
  }

  it("counts the replies, and leaves them out when there are none", async () => {
    await open(382, 580);
    await expect.poll(stripWords).toContain("128 attending");
    expect(stripWords()).toContain("160 of 240 replied");
    cleanup();
    resetViewCaches();
    await open(382, 580, { replies: false });
    await expect.poll(stripWords).toContain("days to Ceremony");
    expect(stripWords()).not.toContain("replied");
  });

  it("opens the replies from their count", async () => {
    await open(382, 580);
    const count = "160 of 240 replied. See replies per event";
    await userEvent.click(await within(strip()).findByRole("button", { name: count }));
    await expect
      .poll(() => screen.queryByRole("tab", { name: "RSVPs" })?.getAttribute("aria-selected"))
      .toBe("true");
  });

  it("offers an owner the month setting", async () => {
    await open(382, 580, { events: [], month: null });
    await userEvent.click(await screen.findByRole("link", { name: "Set the month" }));
    await expect
      .poll(() => screen.queryByRole("heading", { level: 2, name: "Settings" }))
      .not.toBeNull();
  });

  it("gives way to the card in a wide panel, so nothing is read twice", async () => {
    await open(382, 580);
    expect(screen.getAllByRole("progressbar", { name: "RSVP responses" })).toHaveLength(1);
    expect(screen.queryByText("Countdown")?.offsetHeight ?? 0).toBe(0);
    await page.viewport(1440, 900);
    await expect.poll(() => strip().offsetHeight).toBe(0);
    expect(screen.getAllByRole("progressbar", { name: "RSVP responses" })).toHaveLength(1);
    expect(screen.getByText("Countdown").offsetHeight).toBeGreaterThan(0);
  });
});

describe("an unfolded phone", () => {
  for (const [width, height] of [
    [951, 585],
    [669, 867],
  ] as const) {
    it(`leaves the middle of the screen between the two columns, ${width} by ${height}`, async () => {
      await open(width, height, LATE.tasks);
      await screen.findByRole("list", { name: "Overdue" });
      await page.screenshot({ path: `${SHOTS}/overview-${width}x${height}.png` });
      const middle = document.documentElement.clientWidth / 2;
      const boxes = bodyParts()
        .filter((el) => !el.matches(".overview-brief") || width === 951)
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.width > 1);
      expect(boxes.length).toBeGreaterThan(2);
      const across = boxes.filter((box) => box.left < middle && box.right > middle);
      expect(across).toEqual([]);
      expect(boxes.some((box) => box.right <= middle)).toBe(true);
      expect(boxes.some((box) => box.left >= middle)).toBe(true);
    });
  }
});

it("starts every card of a column on one line on an unfolded phone", async () => {
  await open(951, 585, LATE.tasks);
  const left = (words: string) =>
    within(document.querySelector<HTMLElement>(".overview-body")!)
      .getByText(words)
      .getBoundingClientRect().left;
  expect(left("Attending by event")).toBeCloseTo(left("Checklist"), 1);
  expect(left("Guests & events")).toBeCloseTo(left("Checklist"), 1);
});

function wordsBox(el: HTMLElement, words: string) {
  const text = el.firstChild!;
  const from = text.textContent!.indexOf(words);
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, from + words.length);
  return range.getBoundingClientRect();
}

function whatClips(el: HTMLElement, box: DOMRect): string[] {
  const cut: string[] = [];
  for (let up = el.parentElement; up; up = up.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(up);
    if (overflowX === "visible" && overflowY === "visible") continue;
    const at = up.getBoundingClientRect();
    if (up === document.documentElement || up === document.body) continue;
    if (box.left < at.left || box.right > at.right || box.top < at.top || box.bottom > at.bottom) {
      cut.push(up.className);
    }
  }
  return cut;
}

const LONG_NAME = "Ceremony and blessing at the old boathouse by the river bend";
const BIG_COUNTS = { invited: 5000, attending: 1000, responded: 1000 } as const;

describe("what gives way in the strip", () => {
  it("shows the whole of a short name on a folded phone held sideways", async () => {
    await open(594, 368);
    const name = await within(strip()).findByText("Ceremony");
    expect(name.clientWidth).toBeGreaterThan(0);
    expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
    expect(stripWords()).toContain("160 of 240 replied");
  });

  for (const [width, height] of [
    [320, 640],
    [382, 580],
    [594, 368],
    [951, 585],
  ] as const) {
    it(`cuts a long name and never the day, ${width} by ${height}`, async () => {
      await open(width, height, { events: [event("ev_1", LONG_NAME, 1)] });
      const day = await within(strip()).findByText("tomorrow");
      const at = day.getBoundingClientRect();
      const box = strip().getBoundingClientRect();
      expect(at.width).toBeGreaterThan(40);
      expect(at.right).toBeLessThanOrEqual(box.right);
      expect(whatClips(day, at)).toEqual([]);
      const name = within(strip()).getByText(LONG_NAME);
      expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
      expect(name.clientWidth).toBeGreaterThan(40);
    });
  }

  const stripHeight = () => strip().getBoundingClientRect().height;

  it("stays one line on a small phone held sideways, the name giving way", async () => {
    await open(568, 320, { events: [event("ev_1", LONG_NAME, 135)], counts: BIG_COUNTS });
    await expect.poll(stripWords).toContain("1000 of 5000 replied");
    expect(stripHeight()).toBeLessThan(48);
    expect(within(strip()).getByText(LONG_NAME).clientWidth).toBeGreaterThan(40);
  });

  it("takes a second line where one would leave the name no room", async () => {
    await open(480, 320, { events: [event("ev_1", LONG_NAME, 1234)], counts: BIG_COUNTS });
    await expect.poll(stripWords).toContain("1000 of 5000 replied");
    expect(within(strip()).getByText(LONG_NAME).clientWidth).toBeGreaterThan(56);
    expect(stripHeight()).toBeLessThanOrEqual(81);
  });

  it("shows the way to the month and the replies whole on a small phone held sideways", async () => {
    await open(568, 320, { events: [], month: null, counts: BIG_COUNTS });
    await expect.poll(stripWords).toContain("1000 of 5000 replied");
    for (const width of [480, 500, 510, 520, 530, 540, 568]) {
      await page.viewport(width, 320);
      const box = strip().getBoundingClientRect();
      for (const fact of [
        within(strip()).getByRole("link", { name: "Set the month" }),
        within(strip()).getByRole("button", { name: /replied/ }),
      ]) {
        const words = document.createRange();
        words.selectNodeContents(fact);
        const at = words.getBoundingClientRect();
        expect(at.right, `${width}px: ${fact.textContent}`).toBeLessThanOrEqual(box.right - 8);
        expect(whatClips(fact, at), `${width}px: ${fact.textContent}`).toEqual([]);
        expect(fact.offsetHeight, `${width}px: ${fact.textContent}`).toBeGreaterThanOrEqual(24);
      }
    }
  });

  it("keeps the first word of a name written from right to left", async () => {
    const arabic = "حفل الاستقبال الكبير في القاعة الملكية على ضفاف النهر الجميل";
    await open(382, 580, { events: [event("ev_1", arabic, 135)] });
    const name = await within(strip()).findByText(arabic);
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    const first = wordsBox(name, "حفل");
    const box = name.getBoundingClientRect();
    expect(first.width).toBeGreaterThan(0);
    expect(first.right).toBeLessThanOrEqual(box.right + 0.5);
    expect(first.left).toBeGreaterThanOrEqual(box.left);
  });

  it("shows the whole way to the month, focus ring and all, beside the replies", async () => {
    for (const [width, height] of [
      [382, 580],
      [594, 368],
    ] as const) {
      await open(width, height, { events: [], month: null });
      const way = await within(strip()).findByRole("link", { name: "Set the month" });
      expect(stripWords()).toContain("160 of 240 replied");
      way.focus();
      const at = way.getBoundingClientRect();
      const ring = new DOMRect(at.x - 4, at.y - 4, at.width + 8, at.height + 8);
      expect(way.scrollWidth).toBeLessThanOrEqual(way.clientWidth);
      expect(whatClips(way, ring), `the ring at ${width}px`).toEqual([]);
      cleanup();
      resetViewCaches();
    }
  });

  it("does not offer a co-host the month setting", async () => {
    await open(382, 580, { events: [], month: null, canManage: false });
    await expect.poll(stripWords).toContain("No wedding month yet");
    expect(strip().offsetHeight).toBeGreaterThan(0);
    expect(within(strip()).queryByText("Set the month")).toBeNull();
  });

  it("shows the whole of a short name wherever the replies can take a second line", async () => {
    await open(382, 580);
    const name = await within(strip()).findByText("Ceremony");
    for (const width of [320, 382, 490, 500, 560, 600, 669, 951]) {
      await page.viewport(width, 800);
      await expect.poll(() => name.clientWidth, { message: `${width}px` }).toBeGreaterThan(0);
      expect(name.scrollWidth, `${width}px`).toBeLessThanOrEqual(name.clientWidth);
    }
  });

  const named = (name: string, days: number): Wedding => ({ events: [event("ev_1", name, days)] });
  for (const [state, says, wedding] of [
    ["a short name", "135 days to Ceremony", {}],
    [
      "a name of 28 letters",
      "days to Ceremony at the river chapel",
      named("Ceremony at the river chapel", 135),
    ],
    ["a long name", `135 days to ${LONG_NAME}`, named(LONG_NAME, 135)],
    ["a long name tomorrow", `${LONG_NAME} is tomorrow`, named(LONG_NAME, 1)],
    [
      "four-figure counts",
      "1000 of 5000 replied",
      { ...named("Ceremony and tea too", 135), counts: BIG_COUNTS },
    ],
    [
      "four-figure counts, far off",
      "1234 days to",
      { ...named(LONG_NAME, 1234), counts: BIG_COUNTS },
    ],
    ["a month", "Wedding month: September 2099", { events: [], month: "2099-09" }],
    ["no month", "No wedding month yet", { events: [], month: null }],
    [
      "settings that failed",
      "Couldn't load your wedding month",
      { events: [], settingsFail: true },
    ],
  ] as const satisfies readonly (readonly [string, string, Wedding])[]) {
    it(`shows every fact whole on two lines at most: ${state}`, async () => {
      await open(382, 580, wedding);
      await expect.poll(stripWords).toContain("replied");
      expect(stripWords()).toContain(says);
      for (const [width, height] of [
        [320, 640],
        [360, 740],
        [382, 580],
        [490, 800],
        [500, 800],
        [560, 800],
        [594, 368],
        [600, 900],
        [669, 867],
        [700, 900],
        [951, 585],
      ] as const) {
        await page.viewport(width, height);
        await expect.poll(() => strip().getBoundingClientRect().height).toBeGreaterThan(0);
        const at = `${state}, ${width}px`;
        const box = strip().getBoundingClientRect();
        expect.soft(box.height, `${at}: its height`).toBeLessThanOrEqual(81);
        const whole = [
          within(strip()).getByRole("button", { name: /replied/ }),
          within(strip()).getByText(/^\d+$/, { selector: "p.shrink-0 > span" }).parentElement!,
          ...strip().querySelectorAll<HTMLElement>("p > .shrink-0, p.text-error"),
        ];
        for (const fact of whole) {
          const words = document.createRange();
          words.selectNodeContents(fact);
          const { left, right } = words.getBoundingClientRect();
          expect.soft(right, `${at}: ${fact.textContent}`).toBeLessThanOrEqual(box.right - 8);
          expect.soft(left, `${at}: ${fact.textContent}`).toBeGreaterThanOrEqual(box.left + 8);
          expect.soft(fact.scrollWidth, `${at}: cut`).toBeLessThanOrEqual(fact.clientWidth + 1);
        }
        const name = strip().querySelector<HTMLElement>("p > [dir=auto]");
        const room = Math.min(name?.scrollWidth ?? 0, 56);
        expect.soft(name?.clientWidth ?? 0, `${at}: the name`).toBeGreaterThanOrEqual(room);
        const meter = within(strip()).getByRole("progressbar", { hidden: true });
        const seen =
          meter.checkVisibility() && whatClips(meter, meter.getBoundingClientRect()).length === 0;
        expect.soft(seen ? meter.offsetWidth : 48, `${at}: the bar`).toBeGreaterThanOrEqual(48);
      }
    });
  }
});

describe("the Overview of a plan with no module cards", () => {
  for (const [width, height, rows] of [
    [382, 580, "brief / agenda / side"],
    [594, 368, "brief / agenda, side"],
    [669, 867, "brief / agenda, side"],
    [951, 585, "brief, agenda / side"],
    [1280, 800, "brief, side / agenda"],
    [1920, 1080, "brief, side / agenda"],
    [3440, 1440, "brief, side / agenda"],
  ] as const) {
    it(`leaves no room for them, ${width} by ${height}`, async () => {
      await open(width, height, { tier: "ivory" });
      const at = ["brief", "agenda", "side"].map((name) => ({
        name,
        box: document.querySelector(`.overview-${name}`)!.getBoundingClientRect(),
      }));
      const drawn = [...new Set(at.map(({ box }) => Math.round(box.top)))]
        .toSorted((a, b) => a - b)
        .map((top) =>
          at
            .filter(({ box }) => Math.round(box.top) === top)
            .toSorted((a, b) => a.box.left - b.box.left)
            .map(({ name }) => name)
            .join(", "),
        );
      expect(drawn.join(" / ")).toBe(rows);
      const body = document.querySelector(".overview-body")!;
      const gaps = getComputedStyle(body);
      const [brief, agenda, side] = at.map(({ box }) => box) as [DOMRect, DOMRect, DOMRect];
      const across =
        agenda.left === side.left
          ? agenda.width
          : agenda.width + Number.parseFloat(gaps.columnGap) + side.width;
      expect(across, "the width the columns take").toBeCloseTo(body.clientWidth, 0);
      const under = side.left === brief.left && agenda.left > brief.left ? side : agenda;
      expect(under.top - brief.bottom, "the gap under the briefing").toBeCloseTo(
        Number.parseFloat(gaps.rowGap),
        0,
      );
    });
  }
});

describe("the outline of the Overview", () => {
  for (const [width, height] of [
    [951, 585],
    [1280, 800],
    [1440, 900],
    [1920, 1080],
  ] as const) {
    it(`stands every card where it lands, ${width} by ${height}`, async () => {
      let answer = () => {};
      const repliesAfter = new Promise<void>((resolve) => {
        answer = resolve;
      });
      await page.viewport(width, height);
      route({ ...LATE.tasks, repliesAfter });
      renderOrganiserPage({ module: "overview", sub: "" });
      const parts = [".overview-brief", ".overview-agenda", ".overview-modules", ".overview-side"];
      const places = (hollow: boolean) =>
        vi.waitFor(() =>
          parts.map((part) => {
            const at = [...document.querySelectorAll(part)].find(
              (el) => (el.closest("[data-skeleton-outline]") !== null) === hollow,
            );
            if (!at) throw new Error(`no ${part}`);
            const { left, top, width: wide } = at.getBoundingClientRect();
            return { part, left, top, wide };
          }),
        );
      await document.fonts.ready;
      const outline = await places(true);
      answer();
      const loaded = await places(false);
      for (const [i, { part, left, top, wide }] of loaded.entries()) {
        expect.soft(outline[i]!.left, `${part} left`).toBeCloseTo(left, 0);
        expect.soft(outline[i]!.wide, `${part} width`).toBeCloseTo(wide, 0);
        expect.soft(Math.abs(outline[i]!.top - top), `${part} top`).toBeLessThan(16);
      }
    });
  }
});

const moduleCard = async (name: RegExp) => {
  const cards = await vi.waitFor(() => {
    const at = document.querySelector<HTMLElement>(".overview-modules");
    if (!at) throw new Error("no module cards yet");
    return at;
  });
  return within(cards).findByRole("button", { name });
};

describe("the order of the Overview", () => {
  for (const [width, height] of [
    [382, 580],
    [594, 368],
    [951, 585],
    [1280, 800],
    [1920, 1080],
  ] as const) {
    it(`takes the Tab key down each column, never up, ${width} by ${height}`, async () => {
      await open(width, height, LATE.tasks);
      await screen.findByRole("list", { name: "Overdue" });
      await moduleCard(/^Budget/);
      const body = document.querySelector<HTMLElement>(".overview-body")!;
      body.tabIndex = -1;
      body.focus({ preventScroll: true });
      const stops: { name: string; box: DOMRect }[] = [];
      for (;;) {
        await userEvent.keyboard("{Tab}");
        const at = document.activeElement as HTMLElement;
        if (!body.contains(at) || at === body) break;
        const box = at.getBoundingClientRect();
        stops.push({
          name: at.textContent!.trim().slice(0, 24),
          box: new DOMRect(box.x + scrollX, box.y + scrollY, box.width, box.height),
        });
      }
      expect(stops.length).toBeGreaterThan(6);
      const upward = stops.flatMap((stop, i) =>
        stops
          .slice(0, i)
          .filter(
            (before) =>
              before.box.left < stop.box.right &&
              before.box.right > stop.box.left &&
              before.box.top > stop.box.top + 1,
          )
          .map((before) => `${stop.name} stands above ${before.name}`),
      );
      expect(upward).toEqual([]);
    });
  }

  it("leaves one gap between the cards beside the agenda on a laptop", async () => {
    await open(1280, 900);
    await moduleCard(/^Budget/);
    const cards = [...document.querySelectorAll(".overview-modules > *, .overview-side > *")].map(
      (el) => el.getBoundingClientRect(),
    );
    expect(cards.length).toBeGreaterThanOrEqual(5);
    const gaps = cards.slice(1).map((box, i) => Math.round(box.top - cards[i]!.bottom));
    expect(gaps).toEqual(gaps.map(() => 16));
  });

  it("fills the row under the module cards at half a tablet's width", async () => {
    for (const width of [340, 382, 490, 500, 519, 669, 951]) {
      await open(width, 900);
      const cards = [
        await moduleCard(/^Checklist/),
        await moduleCard(/^Vendors/),
        await moduleCard(/^Budget/),
      ];
      const boxes = cards.map((card) => card.getBoundingClientRect());
      expect(boxes).toHaveLength(3);
      const [first, second, last] = boxes as [DOMRect, DOMRect, DOMRect];
      const twoAcross = Math.abs(first.top - second.top) < 1;
      const row = { left: first.left, right: twoAcross ? second.right : first.right };
      expect(second.width, `at ${width}px`).toBeCloseTo(first.width, 0);
      expect(last.left, `the last card's start at ${width}px`).toBeCloseTo(row.left, 0);
      expect(last.right, `the last card's end at ${width}px`).toBeCloseTo(row.right, 0);
      cleanup();
      resetViewCaches();
    }
  });
});
