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
import { __resetSettingsCache } from "../../src/lib/settings-store";
import {
  __resetTasksCache,
  readTaskList,
  setCachedTasks,
  type TaskRow,
} from "../../src/lib/tasks-store";
import { taskRow } from "../test-support/checklist-server";
import { expectReadable } from "../test-support/painted";
import { PanelShell } from "../test-support/panel-shell";
import { frames } from "../test-support/reveal";

const row = (over: Partial<TaskRow>) => taskRow({ timeframeBucket: "day_of", ...over });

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
  path: `__screenshots__/NotesField.browser.test.tsx/${name}.png`,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let patched: Record<string, unknown>[] = [];
let notes = WORDS;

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
  __resetSettingsCache();
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/hosts"))
      return json({ hosts: SEATS, total: SEATS.length, peopleLimit: null });
    if (url.endsWith("/settings")) return json({}, 500);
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
      <PanelShell>
        <ChecklistView weddingId="wed_1" canEdit={true} />
      </PanelShell>
    </div>
  ));
  await screen.findByRole("button", { name: NOTED });
  await document.fonts.ready;
}

const people = () => screen.queryByRole("listbox", { name: "Co-hosts" });

async function still() {
  await Promise.all(
    document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => {})),
  );
  await new Promise((done) => setTimeout(done, 80));
  // WARNING: a popover takes its place on the frame after it opens, and a busy machine may draw none in that time.
  await frames(2);
}

async function openFor(title: string, top: number) {
  screen.getByRole("button", { name: title }).click();
  const field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
  await waitFor(() => expect(field.closest("[inert]")).toBeNull());
  await still();
  document.documentElement.scrollTop += field.getBoundingClientRect().top - top;
  await still();
  expect(field.getBoundingClientRect().top).toBeCloseTo(top, 0);
  return field;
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

function expectListClear(field: HTMLElement, size: { width: number; height: number }) {
  const list = people()!.getBoundingClientRect();
  const at = field.getBoundingClientRect();
  expect(
    inside(new DOMRect(0, 0, size.width, size.height), list),
    `the list at ${JSON.stringify(list)} on the screen`,
  ).toBe(true);
  expect(
    list.bottom <= at.top + 0.5 || list.top >= at.bottom - 0.5,
    `${JSON.stringify(list)} clear of the field at ${JSON.stringify(at)}`,
  ).toBe(true);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(size.width);
}

const place = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return [left, top, width, height].map(Math.round);
};

describe("the list of people, on the screen", () => {
  for (const size of SCREENS) {
    for (const theme of THEMES) {
      it(`is whole and readable, and moves nothing as it opens and filters — ${size.name}, ${theme}`, async () => {
        await checklist(size, theme);
        const field = await openFor(NOTED, Math.round(size.height * 0.55));
        const at = place(field);

        await typeAtEnd(field, " @");
        expect(within(people()!).getAllByRole("option")).toHaveLength(5);
        expect(place(field)).toEqual(at);
        expectListClear(field, size);
        expectReadable(people()!);
        await page.screenshot(shot(`list-${size.name}-${theme}`));

        await userEvent.keyboard("pr");
        await still();
        const lit = within(people()!).getByRole("option");
        expect(lit.id).toBe(field.getAttribute("aria-activedescendant"));
        expect(place(field)).toEqual(at);
        expectReadable(people()!);

        await userEvent.keyboard("{Enter}");
        await still();
        expect(people()).toBeNull();
        expect(field.value).toBe("Ask @ben for the code. @priya ");
        expect(screen.getByText("Mentions Ben Okafor and Priya Raman.")).toBeTruthy();
        await page.screenshot(shot(`picked-${size.name}-${theme}`));
      });
    }
  }

  for (const top of [20, 180, 320, 460]) {
    it(`stays whole beside long notes on a 375x667 screen, the field ${top}px down it`, async () => {
      const size = SCREENS[2];
      notes = LONG;
      await checklist(size);
      const field = await openFor(NOTED, top);
      expect(field.getBoundingClientRect().height).toBeLessThanOrEqual(241);
      await typeAtEnd(field, " @");
      expect(within(people()!).getAllByRole("option")).toHaveLength(5);
      expectListClear(field, size);
      await page.screenshot(shot(`long-375x667-${top}`));
    });
  }
});

describe("a refusal, in the task's details", () => {
  it.each(THEMES)("reads, whether the people or a save failed, in %s", async (theme) => {
    const answer = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith("/hosts") || init?.method === "PATCH"
        ? json({}, 500)
        : url.endsWith("/tasks")
          ? json({ tasks: tasks(), viewerHostId: "whost_ana" })
          : answer(url, init),
    );
    await checklist(SCREENS[1], theme);
    const field = await openFor(NOTED, 400);
    await typeAtEnd(field, " Now");
    await userEvent.click(screen.getByLabelText("Task"));
    const refusal = await screen.findByText("Couldn't save those changes. Try again.");
    await still();
    expect(refusal.checkVisibility()).toBe(true);
    expectReadable(screen.getByRole("complementary"));
    await page.screenshot(shot(`refused-${theme}`));
  });
});

describe("the notes, by hand", () => {
  it("picks the person pressed, and leaves the caret after their handle", async () => {
    await checklist(SCREENS[0]);
    const field = await openFor(NOTED, 400);
    await typeAtEnd(field, " @");
    await userEvent.click(within(people()!).getByRole("option", { name: /Sam Lee/ }));
    expect(field.value).toBe("Ask @ben for the code. @sam ");
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(field.value.length);
    expect(people()).toBeNull();
    expect(patched).toEqual([]);
  });

  for (const list of ["closed", "open"] as const) {
    it(`goes on to Delete task on Tab with the list ${list}, and saves once`, async () => {
      await checklist(SCREENS[0]);
      const field = await openFor(NOTED, 400);
      await typeAtEnd(field, list === "open" ? " @s" : " Now");
      expect(people() !== null).toBe(list === "open");
      await userEvent.keyboard("{Tab}");
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete task" }));
      expect(people()).toBeNull();
      await waitFor(() =>
        expect(patched).toEqual([{ notes: `${WORDS} ${list === "open" ? "@s" : "Now"}` }]),
      );
    });
  }

  it("moves the mark at once under the keys, and fades it only under the pointer", async () => {
    await checklist(SCREENS[1]);
    const field = await openFor(NOTED, 400);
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
    const field = await openFor(NOTED, 400);
    await typeAtEnd(field, " @");
    await userEvent.keyboard("{ArrowDown}");
    const drawn = within(people()!)
      .getAllByRole("option")
      .map((el) => getComputedStyle(el).outlineStyle);
    expect(drawn).toEqual(["solid", "none", "none", "none", "none"]);
  });
});
