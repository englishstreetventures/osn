import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache, type HostSeat } from "../../src/lib/hosts-store";
import {
  __resetTasksCache,
  readTaskList,
  setCachedTasks,
  type TaskRow,
} from "../../src/lib/tasks-store";
import { backdrop, over } from "../test-support/painted";

const row = (own: Partial<TaskRow> & { id: string; title: string }): TaskRow => ({
  weddingId: "wed_1",
  notes: null,
  timeframeBucket: "day_of",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
  runAt: null,
  runTimezone: null,
  eventId: null,
  runOffsetMinutes: null,
  anchored: false,
  eventRemoved: false,
  ...own,
});

const seat = (key: string, displayName: string, role: HostSeat["role"]): HostSeat => ({
  hostId: `whost_${key}`,
  osnProfileId: `usr_${key}`,
  handle: key,
  displayName,
  role,
});
const SEATS = [
  seat("ana", "Ana Okafor", "owner"),
  seat("ben", "Ben Okafor", "owner"),
  seat("priya", "Priya Raman", "editor"),
  seat("sam", "Sam Lee", "helper"),
  seat("kim", "Kim Park", "viewer"),
];

const NOTED = "Greet the celebrant";
const EMPTY = "Bring the rings";
const DUE = "Collect the flowers";
const WORDS = "Ask @[whost_ben] for the code.";
const LONG = "The knife and the stand are in the blue box. ".repeat(40).trim();

const SCREENS = [
  { name: "390", width: 390, height: 844 },
  { name: "1280", width: 1280, height: 800 },
  { name: "375x667", width: 375, height: 667 },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) => ({
  path: `__screenshots__/NotesEditor.browser.test.tsx/${name}.png`,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let patched: Record<string, unknown>[] = [];
let notes = WORDS;
let hosts: () => Response | Promise<Response>;

const tasks = () => [
  row({ id: "rings", title: EMPTY, sortOrder: 0 }),
  row({ id: "greet", title: NOTED, notes, sortOrder: 1 }),
  row({ id: "flowers", title: DUE, dueAt: "2099-06-19", sortOrder: 2 }),
];

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  patched = [];
  notes = WORDS;
  hosts = () => json({ hosts: SEATS, total: SEATS.length, peopleLimit: null });
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/hosts")) return hosts();
    if (url.endsWith("/events")) return json([]);
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      patched.push(body);
      const id = url.split("/").pop();
      return json({ task: { ...tasks().find((t) => t.id === id)!, ...body } });
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
  });
});

afterEach(async () => {
  cleanup();
  document.documentElement.scrollTop = 0;
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ forcedColors: "none" });
});

async function checklist(size: { width: number; height: number }, theme: string = "light") {
  await page.viewport(size.width, size.height);
  document.documentElement.dataset.theme = theme;
  setCachedTasks("wed_1", readTaskList("wed_1", { tasks: tasks(), viewerHostId: "whost_ana" }));
  render(() => (
    <div style={{ padding: "700px 16px" }}>
      <ChecklistView weddingId="wed_1" canEdit={true} />
    </div>
  ));
  await screen.findByTestId("tasks-day_of");
  await document.fonts.ready;
  scrollTo(NOTED, Math.round(size.height * 0.4));
}

const rowOf = (title: string) => screen.getByRole("checkbox", { name: title }).closest("li")!;
const triggerFor = (title: string) =>
  screen.getByRole("button", { name: new RegExp(`notes (to|for) ${title}`) });
const people = () => screen.queryByRole("listbox", { name: "Co-hosts" });

async function still() {
  await Promise.all(
    document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => {})),
  );
  await new Promise((done) => setTimeout(done, 80));
}

function scrollTo(title: string, top: number) {
  const trigger = triggerFor(title);
  document.documentElement.scrollTop += trigger.getBoundingClientRect().top - top;
  expect(trigger.getBoundingClientRect().top).toBeCloseTo(top, 0);
}

async function openFor(title: string) {
  triggerFor(title).click();
  const dialog = await screen.findByRole("dialog", { name: "Task notes" });
  const field = await within(dialog).findByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
  await still();
  return { dialog, field };
}

async function typeAtEnd(field: HTMLTextAreaElement, words: string) {
  field.focus({ preventScroll: true });
  field.setSelectionRange(field.value.length, field.value.length);
  await userEvent.keyboard(words);
  await still();
}

const inside = (outer: DOMRect, inner: DOMRect) =>
  inner.left >= outer.left - 0.5 &&
  inner.right <= outer.right + 0.5 &&
  inner.top >= outer.top - 0.5 &&
  inner.bottom <= outer.bottom + 0.5;

function expectOnScreen(dialog: HTMLElement, size: { width: number; height: number }) {
  const glass = new DOMRect(0, 0, size.width, size.height);
  const panel = dialog.getBoundingClientRect();
  expect(inside(glass, panel), `the panel at ${JSON.stringify(panel)} on the screen`).toBe(true);
  expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
  for (const name of ["Cancel", "Save"]) {
    const button = within(dialog).getByRole("button", { name }).getBoundingClientRect();
    expect(inside(panel, button), `${name} inside the panel`).toBe(true);
  }
  for (const list of screen.queryAllByRole("listbox", { name: "Co-hosts" })) {
    const box = list.getBoundingClientRect();
    expect(inside(glass, box), `the list at ${JSON.stringify(box)} on the screen`).toBe(true);
    for (const name of ["Cancel", "Save"]) {
      const button = within(dialog).getByRole("button", { name }).getBoundingClientRect();
      expect(
        box.bottom <= button.top || box.top >= button.bottom,
        `the list clear of ${name}`,
      ).toBe(true);
    }
  }
}

function expectReadable(root: Element) {
  for (const el of root.querySelectorAll<HTMLElement>("*")) {
    const words =
      el instanceof HTMLTextAreaElement
        ? el.value
        : [...el.childNodes]
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent)
            .join("")
            .trim();
    const box = el.getBoundingClientRect();
    if (!words || box.width <= 1 || box.height <= 1) continue;
    const ground = backdrop(el);
    const ratio = contrastRatio(over(getComputedStyle(el).color, ground), ground)!;
    expect(ratio, `"${words}" reads at ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
      WCAG_TEXT_MIN,
    );
  }
}

const place = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return [left, top, width, height].map(Math.round);
};

describe("the notes popover on the screen", () => {
  for (const size of SCREENS) {
    for (const theme of THEMES) {
      it(`is whole and readable, and holds still while the list opens and filters — ${size.name}, ${theme}`, async () => {
        await checklist(size, theme);
        scrollTo(NOTED, Math.round(size.height * 0.55));
        const { dialog, field } = await openFor(NOTED);
        expectOnScreen(dialog, size);
        expectReadable(dialog);
        await page.screenshot(shot(`editor-${size.name}-${theme}`));
        const at = [place(dialog), place(field)];

        await typeAtEnd(field, " @");
        expect(within(people()!).getAllByRole("option")).toHaveLength(5);
        expect([place(dialog), place(field)]).toEqual(at);
        expectOnScreen(dialog, size);
        expectReadable(people()!);
        await page.screenshot(shot(`list-${size.name}-${theme}`));

        await userEvent.keyboard("pr");
        await still();
        const lit = within(people()!).getByRole("option");
        expect(lit.id).toBe(field.getAttribute("aria-activedescendant"));
        expect([place(dialog), place(field)]).toEqual(at);
        expectReadable(people()!);
        await page.screenshot(shot(`match-${size.name}-${theme}`));

        await userEvent.keyboard("{Enter}");
        await still();
        expect(people()).toBeNull();
        expect(field.value).toBe("Ask @ben for the code. @priya ");
        expect(place(dialog).slice(0, 2)).toEqual(at[0]!.slice(0, 2));
        expect(dialog.textContent).toContain("Mentions Ben Okafor and Priya Raman.");
        await page.screenshot(shot(`picked-${size.name}-${theme}`));
      });
    }
  }

  for (const top of [20, 180, 320, 460, 600]) {
    it(`keeps long notes, the list and Save on a 375x667 screen, opened ${top}px down it`, async () => {
      const size = SCREENS[2];
      notes = LONG;
      await checklist(size);
      scrollTo(NOTED, top);
      const { dialog, field } = await openFor(NOTED);
      expectOnScreen(dialog, size);
      await typeAtEnd(field, " @");
      expect(within(people()!).getAllByRole("option")).toHaveLength(5);
      expectOnScreen(dialog, size);
      await page.screenshot(shot(`long-375x667-${top}`));
    });
  }
});

describe("the notes popover, by hand", () => {
  for (const size of SCREENS) {
    it(`saves on one press of Save while the list is open — ${size.name}`, async () => {
      await checklist(size);
      const { dialog, field } = await openFor(NOTED);
      await typeAtEnd(field, " @s");
      expect(people()).not.toBeNull();
      const box = within(dialog).getByRole("button", { name: "Save" }).getBoundingClientRect();
      const under = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      expect(under?.closest("button")?.textContent).toBe("Save");
      await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(patched).toEqual([{ notes: `${WORDS} @s` }]));
      await waitFor(() => expect(document.activeElement).toBe(triggerFor(NOTED)));
    });
  }

  it("picks the person pressed, and leaves the caret after their handle", async () => {
    await checklist(SCREENS[0]);
    const { field } = await openFor(NOTED);
    await typeAtEnd(field, " @");
    await userEvent.click(within(people()!).getByRole("option", { name: /Sam Lee/ }));
    expect(field.value).toBe("Ask @ben for the code. @sam ");
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(field.value.length);
    expect(people()).toBeNull();
  });

  it("closes the list alone on Escape, then the popover on the next", async () => {
    await checklist(SCREENS[0]);
    const { dialog, field } = await openFor(NOTED);
    await typeAtEnd(field, " @s");
    await userEvent.keyboard("{Escape}");
    await still();
    expect(people()).toBeNull();
    expect(dialog.isConnected).toBe(true);
    expect(document.activeElement).toBe(field);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Task notes" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(triggerFor(NOTED)));
  });

  for (const list of ["closed", "open"] as const) {
    it(`keeps Tab inside with the list ${list}`, async () => {
      await checklist(SCREENS[0]);
      const { dialog, field } = await openFor(NOTED);
      await typeAtEnd(field, list === "open" ? " @" : " ");
      expect(people() !== null).toBe(list === "open");
      for (let i = 0; i < 9; i++) {
        await userEvent.keyboard("{Tab}");
        expect(dialog.contains(document.activeElement), `Tab ${i + 1} stays inside`).toBe(true);
        expect(people()?.contains(document.activeElement) ?? false).toBe(false);
      }
    });
  }

  it("moves the mark at once under the keys, and fades it only under the pointer", async () => {
    await checklist(SCREENS[1]);
    const { field } = await openFor(NOTED);
    await typeAtEnd(field, " @");
    await userEvent.keyboard("{ArrowDown}");
    const options = within(people()!).getAllByRole("option");
    expect(options[0]!.getAttribute("aria-selected")).toBe("true");
    const fades = (el: Element) =>
      getComputedStyle(el)
        .transitionDuration.split(",")
        .some((t) => Number.parseFloat(t) > 0);
    expect(options.map(fades)).toEqual([false, false, false, false, false]);
    await userEvent.hover(options[2]!);
    expect(options[2]!.getAttribute("aria-selected")).toBe("true");
    expect(fades(options[2]!)).toBe(true);
  });

  it("outlines the person Enter will pick in a contrast theme", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    await checklist(SCREENS[0]);
    const { field } = await openFor(NOTED);
    await typeAtEnd(field, " @");
    await userEvent.keyboard("{ArrowDown}");
    const drawn = within(people()!)
      .getAllByRole("option")
      .map((el) => getComputedStyle(el).outlineStyle);
    expect(drawn).toEqual(["solid", "none", "none", "none", "none"]);
  });
});

describe("the popover's other states", () => {
  for (const theme of THEMES) {
    it(`reads while the people load, and when they or a save fail — ${theme}`, async () => {
      const size = SCREENS[0];
      hosts = () => new Promise<Response>(() => {});
      await checklist(size, theme);
      triggerFor(NOTED).click();
      const loading = await screen.findByRole("dialog", { name: "Task notes" });
      await still();
      expect(loading.textContent).toContain("Finding your co-hosts…");
      expect(within(loading).queryByRole("textbox")).toBeNull();
      expectOnScreen(loading, size);
      await page.screenshot(shot(`loading-${theme}`));
      cleanup();

      __resetHostsCache();
      hosts = () => json({}, 500);
      const answer = authFetch.getMockImplementation()!;
      authFetch.mockImplementation(async (url: string, init?: RequestInit) =>
        init?.method === "PATCH" ? json({}, 500) : answer(url, init),
      );
      await checklist(size, theme);
      const first = await openFor(NOTED);
      await typeAtEnd(first.field, " By 3 pm.");
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Task notes" })).toBeNull());
      const { dialog } = await openFor(NOTED);
      expect(dialog.textContent).toContain("You have unsaved changes.");
      expect(dialog.textContent).toContain("Close this and open it again");
      await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await within(dialog).findByRole("alert");
      await still();
      expectOnScreen(dialog, size);
      expectReadable(dialog);
      await page.screenshot(shot(`failed-${theme}`));
    });
  }
});

describe("a checklist row with notes", () => {
  for (const size of [SCREENS[0], SCREENS[1]]) {
    for (const theme of THEMES) {
      it(`keeps its marks on the title's first line and its date whole — ${size.name}, ${theme}`, async () => {
        await checklist(size, theme);
        await waitFor(() => expect(rowOf(NOTED).textContent).toContain("Ben Okafor"));
        await still();
        const li = rowOf(NOTED);
        const firstLine = within(li).getByText(NOTED).getClientRects()[0]!;
        const middle = firstLine.top + firstLine.height / 2;
        for (const mark of [
          within(li).getByRole("checkbox"),
          within(li).getByRole("button", { name: /^Reorder/ }),
        ]) {
          const box = mark.getBoundingClientRect();
          expect(Math.abs(box.top + box.height / 2 - middle)).toBeLessThanOrEqual(2.5);
        }
        expect(li.scrollWidth).toBeLessThanOrEqual(li.clientWidth);
        for (const words of li.querySelectorAll<HTMLElement>("[data-mention]")) {
          expect(words.getClientRects()).toHaveLength(1);
        }
        expect(
          within(rowOf(DUE))
            .getByText(/2099-06-19/)
            .getClientRects(),
        ).toHaveLength(1);

        const filled = triggerFor(NOTED);
        const box = filled.getBoundingClientRect();
        expect([Math.round(box.width), Math.round(box.height)]).toEqual([28, 28]);
        const ground = backdrop(filled);
        const ink = contrastRatio(over(getComputedStyle(filled).color, ground), ground)!;
        expect(ink).toBeGreaterThanOrEqual(WCAG_UI_MIN);
        await page.screenshot(shot(`rows-${size.name}-${theme}`));
      });
    }
  }
});
