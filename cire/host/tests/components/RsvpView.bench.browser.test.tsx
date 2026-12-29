import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch, changeRows } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  changeRows: { value: null as null | { markSeq: number; rows: never[] } },
}));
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
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => changeRows.value,
  markRsvpChangesSeen: async () => {},
}));

import { BENCH_SIDE_REM } from "../../src/components/Bench";
import { writeRailChoice } from "../../src/lib/rail-preference";
import { RSVPS_300 } from "../test-support/guests-300";
import {
  cssPx,
  everyFrame,
  frames,
  panelTo,
  rect,
  viewBar,
  whenStill,
} from "../test-support/guests-stack";
import {
  type OrganiserPage,
  renderOrganiserPage,
  routeFetch,
} from "../test-support/organiser-page";
import { BASIS } from "../test-support/reply-read";
import { resetViewCaches } from "../test-support/view-caches";

const REM = 16;
const root = document.documentElement;
const EVENT = RSVPS_300.events[0]!;

interface Guest {
  guestId: string;
  firstName: string;
  lastName: string;
  status: "attending" | "maybe" | "declined";
  dietary?: string;
  dietaryPresets?: string[];
}

const person = (g: Guest) => ({
  dietary: "",
  dietaryPresets: [],
  toldToCaterer: g.status === "attending",
  consentSource: "guest",
  familyName: g.lastName,
  familyCode: `${g.lastName.toUpperCase()}-KITE-AB3K9`,
  plusOneOf: null,
  plusOneOfName: null,
  ...g,
});

const NOTES = "No nuts at all, please";
const PEOPLE: Guest[] = [
  { guestId: "ada", firstName: "Ada", lastName: "Rao", status: "attending", dietary: NOTES },
  {
    guestId: "bo",
    firstName: "Bo",
    lastName: "Shaw",
    status: "attending",
    dietaryPresets: ["vegan"],
  },
  { guestId: "cy", firstName: "Cy", lastName: "Teo", status: "maybe" },
  { guestId: "di", firstName: "Di", lastName: "Usman", status: "declined" },
];

const eventOf = (people: Guest[], id = "evt_1", name = "Reception") => {
  const count = (status: string) => people.filter((g) => g.status === status).length;
  return {
    id,
    name,
    invited: people.length,
    attending: count("attending"),
    maybe: count("maybe"),
    declined: count("declined"),
    responded: people.length,
    noResponse: 0,
    guests: people.map(person),
    unresponded: [],
  };
};

const few = (people = PEOPLE) => ({ events: [eventOf(people)] });

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  resetViewCaches();
  changeRows.value = null;
  writeRailChoice(null);
  root.style.removeProperty("font-size");
  root.style.removeProperty("scrollbar-gutter");
  window.scrollTo(0, 0);
  await commands.emulateMedia({ media: null, forcedColors: "none" });
});

const column = () => screen.queryByRole("complementary", { name: "Reply counts and details" });
const inColumn = () => within(column()!);
const table = () => document.querySelector("main table");
const list = () => table() ?? document.querySelector<HTMLElement>("ul[aria-label^='Replies']")!;
const rowOf = (name: string) => editButton(name).closest<HTMLElement>("[data-row-key]")!;
const editButton = (name: string) =>
  screen.getByRole("button", { name: new RegExp(`^(Edit|Record) reply for ${name}$`) });
const words = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else" });
const status = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Status" });
const saveButton = () => screen.queryByRole("button", { name: "Save reply" });

interface Options {
  rsvps?: unknown;
  canEdit?: boolean;
  reply?: () => unknown;
}

let puts: string[] = [];

async function open(width: number, height: number, o: Options = {}): Promise<OrganiserPage> {
  await page.viewport(width, height);
  routeFetch(authFetch, { rsvps: o.rsvps ?? few(), reply: o.reply });
  puts = [];
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const path = String(input);
    if (init?.method !== "PUT") return routed(input, init);
    puts.push(path);
    await putMayLand;
    const [, guestId] = /\/guests\/([^/]+)\/rsvps\//.exec(path)!;
    const body = JSON.parse(String(init.body)) as { status: string };
    return new Response(
      JSON.stringify({
        rsvp: {
          guestId,
          status: body.status,
          dietary: "",
          dietaryPresets: [],
          consentSource: "guest",
        },
      }),
    );
  });
  const shown = renderOrganiserPage({
    module: "guests",
    sub: "rsvps",
    canEdit: o.canEdit ?? true,
  });
  await waitFor(() => expect(document.querySelector("[data-row-key]")).not.toBeNull(), {
    timeout: 10_000,
  });
  await document.fonts.ready;
  await frames(3);
  return shown;
}

let putMayLand: Promise<void> = Promise.resolve();
function holdPuts() {
  let land = () => {};
  putMayLand = new Promise((done) => (land = done));
  return () => {
    putMayLand = Promise.resolve();
    land();
  };
}

const settle = () => frames(20);

const wheel = (deltaY: number) => {
  const frame = window.frameElement!.getBoundingClientRect();
  return cdp().send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: frame.left + frame.width / 2,
    y: frame.top + frame.height / 2,
    deltaX: 0,
    deltaY,
  });
};

async function resize(width: number, height: number) {
  await page.viewport(width, height);
  await frames(4);
}

const foot = () =>
  cssPx(
    `calc(var(--chrome-h) + var(--bar-h, 0px)${table() ? " + var(--rsvp-head-h, 0px)" : ""})`,
    list().closest("[role=tabpanel]")!,
  );
const inView = (el: Element) => {
  const box = rect(el);
  const bar = document.querySelector("nav[data-tab-bar]");
  const end = bar && rect(bar).height > 0 ? rect(bar).top : innerHeight;
  return box.top >= foot() - 1 && box.bottom <= end;
};
const atFoot = () => {
  const line = foot();
  const row = [...document.querySelectorAll<HTMLElement>("[data-row-key]")].find(
    (r) => rect(r).bottom > line + 1,
  )!;
  return row.querySelector("[data-name]")!.textContent!.trim();
};
const attending = () =>
  inColumn().getByText("Attending", { selector: "dt" }).nextElementSibling!.textContent;

const focused = () => {
  const el = document.activeElement;
  return el?.getAttribute("aria-label") ?? el?.textContent?.trim() ?? "";
};

describe("where the column stands", () => {
  it("is beside the guests from 48rem of panel, and gone just below it", async () => {
    await open(1280, 800);
    await panelTo(48 * REM);
    expect(rect(column()!).left).toBeGreaterThanOrEqual(rect(list()).right);
    await panelTo(48 * REM - 1);
    expect(column()).toBeNull();
    expect(screen.getByText("For the caterer")).toBeVisible();
  });

  it("goes when larger text leaves the page no room for two columns", async () => {
    root.style.setProperty("font-size", "32px");
    await open(1280, 800);
    expect(column()).toBeNull();
    expect(root.scrollWidth).toBeLessThanOrEqual(innerWidth);
  });

  it("gives a viewer the counts and the caterer's list, and nothing to edit", async () => {
    await open(1280, 800, { canEdit: false });
    expect(inColumn().getByText("For the caterer")).toBeVisible();
    expect(screen.queryByRole("button", { name: /reply for/ })).toBeNull();
  });
});

const cutIn = (scope: Element) =>
  [...scope.querySelectorAll<HTMLElement>("th, td")].flatMap((cell) => {
    const room = rect(cell);
    return [...cell.querySelectorAll("button, [data-status], [data-provenance]")]
      .filter((piece) => rect(piece).right > room.right + 0.5 || rect(piece).left < room.left - 0.5)
      .concat(cell.scrollWidth > cell.clientWidth ? [cell] : [])
      .map((piece) => piece.textContent!.trim());
  });

describe("the table, where the guests have room for it", () => {
  it.each([
    ["an editor", true, 42 + BENCH_SIDE_REM],
    ["a viewer", false, 35.5 + BENCH_SIDE_REM],
    ["a viewer, with no column,", false, 35.5],
  ] as const)("cuts nothing at the narrowest panel %s has it at", async (_, canEdit, rem) => {
    await open(1500, 900, { canEdit, rsvps: RSVPS_300 });
    await panelTo(rem * REM + 1);
    expect(table()).not.toBeNull();
    expect(cutIn(table()!)).toEqual([]);
    await panelTo(rem * REM - 1);
    expect(table()).toBeNull();
  });

  it.each([1366, 1351])("is what an editor has on a laptop %ipx wide", async (width) => {
    root.style.scrollbarGutter = "auto";
    await open(width, 768);
    expect(table()).not.toBeNull();
    expect(column()).not.toBeNull();
  });

  it("gives way to rows at 1280, with a sort choice in the bar", async () => {
    await open(1280, 800);
    expect(table()).toBeNull();
    const sort = within(viewBar()).getByRole("combobox", { name: "Sort guests" });
    await userEvent.selectOptions(sort, "Guest Z–A");
    await frames(3);
    expect(document.querySelector("[data-row-key] [data-name]")).toHaveTextContent("Di Usman");
  });

  it.each([48, 52, 58, 62, 66])("leaves the bar's second line one line at %irem", async (rem) => {
    await open(1500, 900, { rsvps: RSVPS_300 });
    await panelTo(rem * REM);
    const line = rect(within(viewBar()).getByRole("searchbox"));
    const others = [
      within(viewBar()).getByRole("radiogroup"),
      within(viewBar()).getByRole("button", { name: "What the reply icons mean" }),
    ];
    const below = others.filter((el) => rect(el).top >= line.bottom);
    expect(below).toEqual([]);
  });

  it("shows each reply's word, on one line, in a 1280px window with room for a scrollbar", async () => {
    await open(1500, 900, { rsvps: RSVPS_300 });
    const replies = () => within(viewBar()).getByRole("radiogroup");
    const worded = () =>
      within(replies())
        .getAllByRole("radio")
        .map((reply) => rect(reply.querySelector("[data-label]")!).width > 1);
    const oneLine = () =>
      rect(replies()).top < rect(within(viewBar()).getByRole("searchbox")).bottom;
    await panelTo(58.5 * REM);
    expect([oneLine(), worded()]).toEqual([true, [true, true, true, true, true]]);
    await panelTo(52 * REM);
    expect([oneLine(), worded()]).toEqual([true, [true, false, false, false, false]]);
    await panelTo(59.5 * REM);
    expect([oneLine(), worded()]).toEqual([true, [true, true, true, true, true]]);
  });
});

describe("opening a reply beside the guests", () => {
  it("leaves the guests and the pointer's focus where they were", async () => {
    await open(1280, 800, { rsvps: RSVPS_300 });
    window.scrollTo(0, 4000);
    await settle();
    const row = [...document.querySelectorAll<HTMLElement>("[data-row-key]")].find(
      (r) => rect(r).top > 300,
    )!;
    const edit = row.querySelector<HTMLElement>("[data-reply]")!;
    const before = [scrollY, rect(row).top, rect(row).height];
    await userEvent.click(edit);
    await settle();
    expect(column()!.contains(status())).toBe(true);
    expect([scrollY, rect(row).top, rect(row).height]).toEqual(before);
    expect(document.activeElement).toBe(edit);
    expect(edit).toHaveAttribute("aria-current", "true");
  });

  it("names the guest and the event over the form", async () => {
    await open(1280, 800);
    await userEvent.click(editButton("Ada Rao"));
    expect(inColumn().getByRole("heading", { name: "Ada Rao" })).toBeVisible();
    expect(inColumn().getByText("Reception")).toBeVisible();
    expect(inColumn().queryByText(/^Recording for/)).toBeNull();
  });

  it("takes the keyboard to the form, and again from the same guest", async () => {
    await open(1280, 800);
    editButton("Ada Rao").focus();
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(inColumn().getByRole("heading", { name: "Ada Rao" }));
    await userEvent.tab();
    await userEvent.tab();
    expect(document.activeElement).toBe(status());
    await userEvent.fill(words(), "No onions");
    editButton("Ada Rao").focus();
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(inColumn().getByRole("heading", { name: "Ada Rao" }));
    expect(words().value).toBe("No onions");
  });

  it.each(["Close", "Cancel"])("%s gives the counts back, and focus to the guest", async (name) => {
    await open(1280, 800);
    await userEvent.click(editButton("Cy Teo"));
    await userEvent.click(inColumn().getByRole("button", { name }));
    await waitFor(() => expect(document.activeElement).toBe(editButton("Cy Teo")));
    expect(inColumn().getByText("For the caterer")).toBeVisible();
    expect(editButton("Cy Teo")).not.toHaveAttribute("aria-current");
  });

  it("Save changes the counts, and gives focus to the guest", async () => {
    await open(1280, 800);
    expect(attending()).toBe("2");
    await userEvent.click(editButton("Cy Teo"));
    await userEvent.selectOptions(status(), "attending");
    await userEvent.click(saveButton()!);
    await waitFor(() => expect(document.activeElement).toBe(editButton("Cy Teo")));
    expect(attending()).toBe("3");
  });
});

const FOLDS = [
  ["from beside the guests to under one", 1280, 700],
  ["from under a guest to beside them", 700, 1280],
  ["from beside a table to under a guest", 1400, 700],
] as const;

async function typeForAda() {
  await userEvent.click(editButton("Ada Rao"));
  words().focus();
  words().setSelectionRange(3, 3);
}

describe.each(FOLDS)("a window changing width, %s", (_, from, to) => {
  const beside = (width: number) => width >= 1280;

  it("keeps the words, the place in them and the keyboard", async () => {
    await open(from, 700);
    await typeForAda();
    expect(column()?.contains(words()) ?? false).toBe(beside(from));
    await resize(to, 700);
    expect(column()?.contains(words()) ?? false).toBe(beside(to));
    expect(document.activeElement).toBe(words());
    await userEvent.keyboard("tree");
    expect(words().value).toBe("No treenuts at all, please");
    await settle();
    expect(inView(words())).toBe(true);
    expect(puts).toEqual([]);
  });

  it("keeps a confirmation in front, and the form behind it", async () => {
    const guest = person(PEOPLE[0]!);
    await open(from, 700, {
      reply: () => ({
        name: "Ada Rao",
        plusOne: false,
        reply: guest,
        canAsk: true,
        questions: [],
        answers: [],
        hidden: [],
        removedBy: { declined: ["dietary"], maybe: [] },
        basis: BASIS,
      }),
    });
    await userEvent.click(editButton("Ada Rao"));
    await userEvent.selectOptions(status(), "declined");
    await userEvent.click(saveButton()!);
    const dialog = await screen.findByRole("dialog", { name: /^Record a no/ });
    expect(dialog.matches(":modal")).toBe(true);
    await resize(to, 700);
    expect(dialog.matches(":modal")).toBe(true);
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(status().form!.contains(document.activeElement)).toBe(true));
    expect(status().value).toBe("declined");
    expect(puts).toEqual([]);
  });

  it("lands a save made just before once, and rests on the guest", async () => {
    await open(from, 700);
    const land = holdPuts();
    await userEvent.click(editButton("Cy Teo"));
    await userEvent.selectOptions(status(), "attending");
    await userEvent.click(saveButton()!);
    await waitFor(() => expect(puts).toHaveLength(1));
    await resize(to, 700);
    land();
    await waitFor(() => expect(document.activeElement).toBe(editButton("Cy Teo")));
    const still = everyFrame(() => scrollY);
    await settle();
    expect(new Set(still()).size).toBe(1);
    expect(saveButton()).toBeNull();
    expect(puts).toHaveLength(1);
  });
});

describe("the guest whose reply is open", () => {
  const edge = (name: string) => getComputedStyle(rowOf(name)).outlineStyle;

  it.each([
    [1440, true],
    [1280, false],
    [390, false],
  ])("has an edge in forced colours at %ipx, where the tint is gone", async (width, tabled) => {
    await commands.emulateMedia({ forcedColors: "active" });
    await open(width, 800);
    expect(table() !== null).toBe(tabled);
    expect(edge("Ada Rao")).toBe("none");
    await userEvent.click(editButton("Ada Rao"));
    expect(edge("Ada Rao")).toBe("solid");
    expect(edge("Bo Shaw")).toBe("none");
  });

  it("has the tint alone in the portal's own colours", async () => {
    await open(1440, 800);
    await userEvent.click(editButton("Ada Rao"));
    expect(edge("Ada Rao")).toBe("none");
  });
});

describe("a phone folding", () => {
  it.each(["heading", "Close"])("hands focus from the column's %s to the guest", async (held) => {
    await open(1280, 700);
    await userEvent.click(editButton("Ada Rao"));
    (held === "Close"
      ? inColumn().getByRole("button", { name: "Close" })
      : inColumn().getByRole("heading", { name: "Ada Rao" })
    ).focus();
    await resize(700, 700);
    expect(focused()).toBe("Edit reply for Ada Rao");
  });

  it("never drops the keyboard for a frame, so a key typed then is not lost", async () => {
    await open(1280, 700);
    await typeForAda();
    const field = words();
    const held = everyFrame(() => (document.activeElement === field ? 1 : 0));
    await resize(700, 700);
    await settle();
    expect(held()).not.toContain(0);
  });

  it("brings the last field into view when its guest was far above the screen", async () => {
    await open(1280, 700, { rsvps: RSVPS_300 });
    await userEvent.click(document.querySelector<HTMLElement>("[data-reply]")!);
    window.scrollTo(0, 5000);
    await settle();
    words().focus({ preventScroll: true });
    await resize(700, 700);
    await settle();
    expect(document.activeElement).toBe(words());
    expect(inView(words())).toBe(true);
  });

  it("leaves the page on the guest it was on, with the field already in view", async () => {
    await open(700, 900, { rsvps: RSVPS_300 });
    window.scrollTo(0, 4000);
    await settle();
    const row = [...document.querySelectorAll<HTMLElement>("[data-row-key]")].find(
      (r) => rect(r).top > 350,
    )!;
    await userEvent.click(row.querySelector<HTMLElement>("[data-reply]")!);
    words().focus({ preventScroll: true });
    await settle();
    const guest = atFoot();
    await resize(1280, 900);
    await settle();
    await resize(700, 900);
    await settle();
    expect(document.activeElement).toBe(words());
    expect(atFoot()).toBe(guest);
  });
});

describe("a fold with the page deep in the guests", () => {
  const rowsDrawn = () => [...document.querySelectorAll<HTMLElement>("[data-row-key]")];
  const underBar = () => rowsDrawn().find((r) => rect(r).bottom > foot() + 1)!.dataset.rowKey!;
  const shareGone = (key: string) => {
    const box = rect(rowsDrawn().find((r) => r.dataset.rowKey === key)!);
    return (foot() - box.top) / box.height;
  };

  it.each([
    [1280, 700, 4000, "nothing open"],
    [1280, 700, 9000, "nothing open"],
    [1280, 700, 4000, "a reply open"],
    [700, 1280, 3900, "nothing open"],
    [700, 1280, 9000, "nothing open"],
    [700, 1280, 9000, "a reply open"],
    [700, 1440, 3900, "nothing open"],
    [700, 1440, 4000, "nothing open"],
    [700, 1440, 9000, "nothing open"],
    [1440, 700, 3900, "nothing open"],
    [1440, 700, 9000, "nothing open"],
    [940, 880, 4000, "nothing open"],
    [940, 880, 9000, "nothing open"],
    [940, 880, 4000, "a reply open"],
    [880, 940, 4000, "nothing open"],
    [880, 940, 9000, "nothing open"],
  ] as const)(
    "keeps the guest under the bar from %i to %i, at %ipx with %s",
    async (from, to, deep, what) => {
      await open(from, 900, { rsvps: RSVPS_300 });
      window.scrollTo(0, deep);
      await settle();
      if (what === "a reply open") {
        const row = rowsDrawn().find(
          (r) => rect(r).top > 250 && r.querySelector('[data-status="attending"]'),
        )!;
        await userEvent.click(row.querySelector<HTMLElement>("[data-reply]")!);
        words().focus({ preventScroll: true });
        await settle();
      }
      const guest = underBar();
      const before = shareGone(guest);
      expect(column() === null).toBe(from < 940);
      await resize(to, 900);
      await settle();
      expect(column() === null).toBe(to < 940);
      expect(table() !== null).toBe(to === 1440);
      expect(Math.abs(shareGone(guest) - before)).toBeLessThan(0.05);
    },
  );
});

describe("a no that takes away what the guest gave", () => {
  it("rests on the guest once recorded, however fast the save", async () => {
    await open(1280, 800, {
      reply: () => ({
        name: "Ada Rao",
        plusOne: false,
        reply: person(PEOPLE[0]!),
        canAsk: true,
        questions: [],
        answers: [],
        hidden: [],
        removedBy: { declined: ["dietary"], maybe: [] },
        basis: BASIS,
      }),
    });
    await userEvent.click(editButton("Ada Rao"));
    await userEvent.selectOptions(status(), "declined");
    await userEvent.click(saveButton()!);
    await userEvent.click(await screen.findByRole("button", { name: "Record the no" }));
    await waitFor(() => expect(document.activeElement).toBe(editButton("Ada Rao")));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(puts).toHaveLength(1);
  });
});

describe("a fold the host does not wait for", () => {
  it("leaves the page where a wheel took it", async () => {
    await open(1280, 700, { rsvps: RSVPS_300 });
    await userEvent.click(document.querySelector<HTMLElement>("[data-reply]")!);
    window.scrollTo(0, 5000);
    await settle();
    words().focus({ preventScroll: true });
    await page.viewport(700, 700);
    await waitFor(() => expect(list().contains(words())).toBe(true));
    const from = scrollY;
    const seen = everyFrame(() => scrollY - from);
    await wheel(2000);
    await waitFor(() => expect(scrollY - from).toBeGreaterThan(innerHeight));
    await whenStill();
    expect(scrollY - from).toBeGreaterThanOrEqual(Math.max(...seen()) - 1);
    expect(inView(words())).toBe(false);
  });

  it("leaves focus, and the page, where the host took them", async () => {
    await open(1400, 700, { rsvps: RSVPS_300 });
    await userEvent.click(document.querySelector<HTMLElement>("[data-reply]")!);
    window.scrollTo(0, 5000);
    await settle();
    words().focus({ preventScroll: true });
    await page.viewport(700, 700);
    await waitFor(() => expect(list().contains(words())).toBe(true));
    const search = within(viewBar()).getByRole("searchbox");
    search.focus({ preventScroll: true });
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    const took = scrollY;
    const seen = everyFrame(() => Math.abs(scrollY - took));
    await settle();
    expect(document.activeElement).toBe(search);
    expect(Math.max(...seen())).toBeLessThanOrEqual(1);
  });
});

describe("the field in hand", () => {
  it("stays on screen on every frame of a fold into its guest's row", async () => {
    await open(700, 900, { rsvps: RSVPS_300 });
    window.scrollTo(0, 4000);
    await settle();
    const row = [...document.querySelectorAll<HTMLElement>("[data-row-key]")].find(
      (r) => rect(r).top > 350,
    )!;
    await userEvent.click(row.querySelector<HTMLElement>("[data-reply]")!);
    words().focus({ preventScroll: true });
    await settle();
    await resize(1280, 900);
    await settle();
    const field = words();
    const tops = everyFrame(() => rect(field).top);
    await page.viewport(700, 900);
    await waitFor(() => expect(list().contains(field)).toBe(true));
    await settle();
    const seen = tops();
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...seen)).toBeLessThanOrEqual(900);
  });

  it("is brought into a column too short for the form", async () => {
    await open(700, 700);
    await userEvent.click(editButton("Ada Rao"));
    saveButton()!.focus();
    await resize(1280, 420);
    await settle();
    expect(document.activeElement).toBe(saveButton());
    const side = rect(column()!);
    expect(side.height).toBeLessThan(column()!.scrollHeight);
    expect(rect(saveButton()!).top).toBeGreaterThanOrEqual(side.top - 1);
    expect(rect(saveButton()!).bottom).toBeLessThanOrEqual(side.bottom + 1);
  });
});

describe("a window changing width behind the question before a deletion", () => {
  it.each([
    ["a row far up the page", 1280, 700, 700],
    ["a column shorter than the form", 700, 1280, 420],
  ])("shows Save again once it is kept, in %s", async (_, from, to, height) => {
    await open(from, 700, {
      rsvps: RSVPS_300,
      reply: () => ({
        name: "Ada Rao",
        plusOne: false,
        reply: person(PEOPLE[0]!),
        canAsk: true,
        questions: [],
        answers: [],
        hidden: [],
        removedBy: { declined: ["dietary"], maybe: ["dietary"] },
        basis: BASIS,
      }),
    });
    await userEvent.click(document.querySelector<HTMLElement>("[data-reply]")!);
    if (from === 1280) window.scrollTo(0, 5000);
    await settle();
    await userEvent.selectOptions(status(), "declined");
    saveButton()!.focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: /^Record a no/ });
    await resize(to, height);
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(saveButton()));
    await settle();
    const save = rect(saveButton()!);
    const side = column() && rect(column()!);
    const shown = side ? save.top >= side.top && save.bottom <= side.bottom : inView(saveButton()!);
    expect(shown).toBe(true);
  });
});

describe("the list drawn another way", () => {
  it("keeps its place when the sidebar is closed and opened at 1280", async () => {
    await open(1280, 800, { rsvps: RSVPS_300 });
    window.scrollTo(0, 6000);
    await settle();
    const guest = atFoot();
    const toggle = () => screen.getByRole("button", { name: /^(Collapse|Expand) sidebar$/ });
    await userEvent.click(toggle());
    await waitFor(() => expect(table()).not.toBeNull());
    await settle();
    expect(atFoot()).toBe(guest);
    await userEvent.click(toggle());
    await waitFor(() => expect(table()).toBeNull());
    await settle();
    expect(atFoot()).toBe(guest);
  });

  it("keeps focus on the guest it was on", async () => {
    await open(1400, 800);
    editButton("Bo Shaw").focus();
    await resize(1280, 800);
    expect(table()).toBeNull();
    expect(focused()).toBe("Edit reply for Bo Shaw");
  });
});

describe("a guest renamed while their reply is being typed, on a phone", () => {
  it("keeps the words and the keyboard as their row is drawn again", async () => {
    changeRows.value = { markSeq: 1, rows: [] };
    let answer: unknown = few();
    let read = () => {};
    const shown = await open(390, 844, { rsvps: () => answer });
    const mayRead = new Promise<void>((done) => (read = done));
    answer = mayRead.then(() => few([{ ...PEOPLE[0]!, lastName: "Quill" }, ...PEOPLE.slice(1)]));
    const routed = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) =>
      String(input).endsWith("/rsvp-changes/rows")
        ? new Response(JSON.stringify(changeRows.value))
        : routed(input, init),
    );
    shown.setSub("questions");
    await frames(3);
    shown.setSub("rsvps");
    await waitFor(() => expect(rowOf("Ada Rao")).toBeVisible());
    await typeForAda();
    read();
    await waitFor(() => expect(rowOf("Ada Quill")).toBeVisible());
    await frames(3);
    expect(document.activeElement).toBe(words());
    expect([words().value, words().selectionStart]).toEqual([NOTES, 3]);
  });
});

const CROWD: Guest[] = Array.from({ length: 40 }, (_, i) => ({
  guestId: `g${i}`,
  firstName: `Guest${i}`,
  lastName: "Lindqvist",
  status: "attending" as const,
  dietary: `A note of some length about what guest ${i} can and cannot eat on the day`,
}));

describe("the caterer's list", () => {
  it("is one folded line on a phone, which opens to every need and note", async () => {
    await open(390, 844);
    const line = screen.getByText("For the caterer").closest("summary")!;
    expect(rect(line).height).toBeLessThanOrEqual(48);
    expect(screen.queryByText("Dietary needs of the 2 attending")).not.toBeVisible();
    await userEvent.click(line);
    await settle();
    const opened = within(line.closest("details")!);
    expect(opened.getByText("Dietary needs of the 2 attending")).toBeVisible();
    expect(opened.getByText("Vegan")).toBeVisible();
    expect(opened.getByText(NOTES)).toBeVisible();
  });

  it("scrolls from the keyboard when the notes are longer than the screen", async () => {
    await open(1280, 700, { rsvps: few(CROWD) });
    expect(column()!.scrollHeight).toBeGreaterThan(column()!.clientHeight);
    column()!.focus();
    expect(document.activeElement).toBe(column());
    await userEvent.keyboard("{End}");
    await waitFor(() => expect(column()!.scrollTop).toBeGreaterThan(0));
  });

  it("is printed whole, over the guests, on a page of one column", async () => {
    await open(1280, 700, { rsvps: few(CROWD) });
    await commands.emulateMedia({ media: "print" });
    await frames(3);
    const side = column()!;
    expect(getComputedStyle(side.parentElement!).gridTemplateColumns.split(" ")).toHaveLength(1);
    expect(side.scrollHeight).toBeLessThanOrEqual(side.clientHeight);
    expect(rect(side).bottom).toBeLessThanOrEqual(rect(list()).top);
  });

  it.each([
    ["the column", 1280, 800],
    ["the fold", 700, 800],
  ])("is left off the paper by %s while the guests are filtered", async (_, width, height) => {
    await open(width, height);
    const heading = () => screen.getByText("For the caterer");
    await commands.emulateMedia({ media: "print" });
    await frames(3);
    expect(heading()).toBeVisible();
    await userEvent.fill(within(viewBar()).getByRole("searchbox"), "Shaw");
    await waitFor(() => expect(heading()).not.toBeVisible());
    expect(screen.getAllByText("Attending", { selector: "dt" })[0]).toBeVisible();
    await commands.emulateMedia({ media: null });
    await frames(3);
    expect(heading()).toBeVisible();
  });

  it("gives its line of counts up on a phone held sideways, and keeps the fold", async () => {
    await open(700, 390);
    expect(screen.getByText("Attending", { selector: "dt" })).not.toBeVisible();
    expect(screen.getByText("For the caterer")).toBeVisible();
    await resize(700, 800);
    expect(screen.getByText("Attending", { selector: "dt" })).toBeVisible();
  });
});

describe("the bar of replies", () => {
  const bar = () => document.querySelector<HTMLElement>("[data-reply-bar]")!;
  const parts = () => [...bar().querySelectorAll<HTMLElement>("[data-part]")];
  const counts = (over: object) => ({ events: [{ ...eventOf(PEOPLE), ...over }] });

  it("runs from yes to no reply, each part at its share", async () => {
    await open(1280, 800, {
      rsvps: counts({ invited: 600, attending: 300, declined: 150, maybe: 60, noResponse: 90 }),
    });
    expect(parts().map((part) => part.dataset.part)).toEqual([
      "attending",
      "declined",
      "maybe",
      "noResponse",
    ]);
    const shares = parts().map((part) => rect(part).width / bar().clientWidth);
    for (const [i, share] of [0.5, 0.25, 0.1, 0.15].entries()) {
      expect(shares[i]).toBeCloseTo(share, 2);
    }
    expect(rect(parts()[0]!).height).toBeGreaterThanOrEqual(10);
  });

  it("still shows one guest among 600, and stands empty with nobody invited", async () => {
    await open(1280, 800, {
      rsvps: counts({ invited: 600, attending: 0, declined: 0, maybe: 1, noResponse: 599 }),
    });
    expect(rect(parts()[0]!).width).toBeGreaterThanOrEqual(6);
    cleanup();
    resetViewCaches();
    await open(1280, 800, {
      rsvps: counts({ invited: 0, attending: 0, declined: 0, maybe: 0, noResponse: 0 }),
    });
    expect(parts()).toEqual([]);
    expect(rect(bar()).height).toBeGreaterThanOrEqual(10);
    expect(getComputedStyle(bar()).borderTopWidth).toBe("1px");
  });

  it("tells its parts apart when the system picks the colours", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    await open(1280, 800, {
      rsvps: counts({ invited: 600, attending: 300, declined: 150, maybe: 60, noResponse: 90 }),
    });
    const looks = parts().map((part) => {
      const s = getComputedStyle(part);
      return `${s.backgroundColor} ${s.backgroundImage}`;
    });
    expect(new Set(looks).size).toBe(4);
  });
});

describe("an event with a long name and no space in it", () => {
  it.each([48, 62])("leaves the column nothing to scroll sideways at %irem", async (rem) => {
    const name = "Mehendi".repeat(9);
    await open(1500, 800, { rsvps: { events: [eventOf(PEOPLE, "evt_1", name)] } });
    await panelTo(rem * REM);
    await userEvent.click(editButton("Ada Rao"));
    expect(inColumn().getByText(name)).toBeVisible();
    expect(column()!.scrollWidth).toBeLessThanOrEqual(column()!.clientWidth);
  });
});

describe("the wait for the replies", () => {
  it.each([1280, 1400, 700])("stands as the page does, at %ipx", async (width) => {
    let answer: (body: unknown) => void = () => {};
    const held = new Promise((done) => (answer = done));
    await page.viewport(width, 800);
    routeFetch(authFetch, { rsvps: () => held });
    renderOrganiserPage({ module: "guests", sub: "rsvps" });
    const bench = () => document.querySelector("main .bench")!;
    await waitFor(() => expect(bench()).not.toBeNull());
    await document.fonts.ready;
    await frames(3);
    const places = () =>
      [...bench().children]
        .filter((el) => rect(el).height > 0)
        .map((el) => Math.round(rect(el).left));
    const waiting = places();
    expect(waiting).toHaveLength(2);
    answer(few());
    await waitFor(() => expect(document.querySelector("[data-row-key]")).not.toBeNull());
    await frames(3);
    expect(places()).toEqual(waiting);
  });
});

describe("an event with a form left open", () => {
  it("shows the other event's counts, and the form again on the way back", async () => {
    await open(1280, 800, { rsvps: { events: [EVENT, eventOf(PEOPLE, "evt_2", "Brunch")] } });
    await userEvent.click(document.querySelector<HTMLElement>("[data-reply]")!);
    await userEvent.fill(words(), "No onions");
    await userEvent.click(screen.getByRole("tab", { name: /^Brunch/ }));
    await frames(3);
    expect(saveButton()).toBeNull();
    expect(attending()).toBe("2");
    await userEvent.click(screen.getByRole("tab", { name: new RegExp(`^${EVENT.name}`) }));
    await frames(3);
    expect(column()!.contains(words())).toBe(true);
    expect(words().value).toBe("No onions");
  });
});
