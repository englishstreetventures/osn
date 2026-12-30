import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => null }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => (path.startsWith("data:") ? path : `https://api.test${path}`),
}));

import type { EventRow } from "../../src/lib/events-store";
import { cardButton, cardOf, eventForm } from "../test-support/event-page";
import { openInPortal, repliesTo, resetPortal } from "../test-support/event-portal";
import { eventRow, heldBack, json } from "../test-support/event-server";
import { topBar } from "../test-support/organiser-page";
import { settle } from "../test-support/picture-each";

const at = (id: string, name: string, day: string, given: Partial<EventRow> = {}) =>
  eventRow({
    id,
    name,
    startAt: `${day}T15:00:00+11:00`,
    endAt: `${day}T17:00:00+11:00`,
    venueName: "The Glasshouse",
    address: "124 Sample Avenue",
    ...given,
  });

const five = () => [
  at("evt_1", "Welcome drinks", "2026-11-12"),
  at("evt_2", "Haldi", "2026-11-13"),
  at("evt_3", "Ceremony", "2026-11-14"),
  at("evt_4", "Reception", "2026-11-15"),
  at("evt_5", "Farewell brunch", "2026-11-16"),
];

const TWICE = "Unbrokeneventnamethatrunsonandonwithoutasinglebreakinituntilitreachestheeightieth";

const PHONE = [390, 844] as const;
const LAPTOP = [1280, 800] as const;
const STALE = () => json({ error: "State changed", reason: "stale_draft" }, 409);

const box = (el: Element) => el.getBoundingClientRect();
const tabBar = () => document.body.querySelector("[data-tab-bar]");
const topEdge = () => Math.max(0, box(topBar()).bottom);

const footEdge = () => {
  const bar = tabBar();
  const top = bar?.checkVisibility() ? box(bar).top : innerHeight;
  return Math.min(top, innerHeight);
};

function expectInView(el: Element, what: string) {
  const { top, bottom } = box(el);
  const seen = {
    what,
    clearOfTheBar: top >= topEdge() - 0.5,
    aboveTheFoot: bottom <= footEdge() + 0.5,
  };
  expect(seen).toEqual({ what, clearOfTheBar: true, aboveTheFoot: true });
}

async function openCard(name: string) {
  await userEvent.click(cardButton(name));
  const form = await eventForm();
  await settle();
  return form;
}

const press = (form: HTMLElement, name: string | RegExp) =>
  userEvent.click(within(form).getByRole("button", { name }));

afterEach(async () => {
  cleanup();
  resetPortal(authFetch);
  await commands.emulateMedia({ forcedColors: "none" });
});

describe.each([PHONE, LAPTOP])("what the page says is in view, at %i by %i", (...size) => {
  it("when a reload finds the new event added elsewhere too", async () => {
    const server = await openInPortal(authFetch, five(), size);
    await userEvent.click(screen.getByRole("button", { name: "Add event" }));
    const form = await eventForm();
    await userEvent.fill(within(form).getByLabelText("Name"), TWICE);
    await userEvent.click(within(form).getByLabelText(/^Date/));
    await userEvent.click(await screen.findByRole("gridcell", { name: /14 November 2026/ }));
    await userEvent.fill(within(form).getByLabelText(/^Starts/), "12:00");
    server.on.preview = STALE;
    await press(form, "Save");
    server.coHost((events) => [...events, at("evt_9", TWICE, "2026-11-14")]);
    await press(form, "Reload and keep my edits");
    const note = await screen.findByText(/was also added elsewhere/);
    const save = await within(form).findByRole("button", { name: "Save" });
    await waitFor(() => expect(document.activeElement).toBe(save));
    await settle();
    expectInView(note, "the note");
    expectInView(save, "Save");
  });

  it("when someone else deleted the open event", async () => {
    const server = await openInPortal(authFetch, five(), size);
    const form = await openCard("Farewell brunch");
    await userEvent.fill(within(form).getByLabelText("Note"), "No gifts, please");
    server.on.preview = STALE;
    await press(form, "Save");
    server.coHost((events) => events.filter((event) => event.id !== "evt_5"));
    await press(form, "Reload and keep my edits");
    const said = await screen.findByText(/Someone else deleted Farewell brunch/);
    await settle();
    expectInView(said, "the reason");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: /^4 events/ }));
  });

  it("when the open event is deleted here", async () => {
    await openInPortal(authFetch, five(), size);
    const form = await openCard("Farewell brunch");
    within(form).getByLabelText("Note").focus();
    await press(form, "Delete");
    await userEvent.click(await screen.findByRole("button", { name: "Delete event" }));
    const heading = await screen.findByRole("heading", { name: /^4 events/ });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await settle();
    expectInView(heading, "the count");
  });
});

it("draws the saved line out of sight, so no card moves for it", async () => {
  const server = await openInPortal(authFetch, five(), PHONE);
  const top = () => box(cardOf("Welcome drinks")).top + scrollY;
  const before = top();
  const form = await openCard("Welcome drinks");
  await userEvent.fill(within(form).getByLabelText("Address"), "9 Harbour Street");
  await press(form, "Save");
  await waitFor(() => expect(server.applies()).toHaveLength(1));
  await waitFor(() => expect(screen.getByText("Welcome drinks saved")).toBeTruthy());
  await settle();
  expect(box(screen.getByText("Welcome drinks saved")).height).toBeLessThanOrEqual(1);
  expect(top()).toBe(before);
});

it("starts the list at the top of the page where nothing rests above it", async () => {
  const done = {
    dressCodeDescription: "Black tie",
    imageUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
  };
  await openInPortal(authFetch, [at("evt_1", "Ceremony", "2026-11-14", done)], PHONE);
  const bench = document.querySelector(".bench")!;
  expect(box(bench.querySelector("h3")!).top - box(bench).top).toBeLessThan(12);
});

describe("a control the keyboard reaches stands clear of the bars", () => {
  it("up the form and into the list, at 390 by 844", async () => {
    await openInPortal(authFetch, five(), PHONE);
    const form = await openCard("Ceremony");
    within(form).getByRole("button", { name: "Save" }).focus();
    const reached = () => document.activeElement === cardButton("Welcome drinks");
    for (let i = 0; i < 60 && !reached(); i += 1) {
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      const here = document.activeElement!;
      const what = here.outerHTML.slice(0, 160);
      expectInView(here, what);
    }
    expect(reached()).toBe(true);
  });

  it("where Save takes focus back up to the name", async () => {
    await openInPortal(authFetch, five(), PHONE);
    const form = await openCard("Ceremony");
    const name = within(form).getByLabelText<HTMLInputElement>("Name");
    await userEvent.fill(name, "");
    within(form).getByLabelText("Note").focus();
    await press(form, "Save");
    await waitFor(() => expect(document.activeElement).toBe(name));
    await settle();
    expectInView(name, "Name");
    expectInView(form.querySelector(`label[for="${name.id}"]`)!, "its label");
  });
});

describe("the form's foot on a window with little height", () => {
  const isLoose = (form: HTMLElement) =>
    getComputedStyle(form.querySelector("[data-event-foot]")!).position === "static";

  it.each([
    [320, 256, true],
    [640, 360, true],
    [1280, 400, true],
    [1280, 600, false],
    [390, 844, false],
  ])("at %i by %i leaves the form room: in the page's flow, %s", async (width, height, loose) => {
    const server = await openInPortal(authFetch, five(), [width, height]);
    const form = await openCard("Ceremony");
    expect(isLoose(form)).toBe(loose);
    await userEvent.fill(within(form).getByLabelText("Address"), "9 Harbour Street");
    server.on.preview = STALE;
    await press(form, "Save");
    await screen.findByRole("button", { name: "Reload and keep my edits" });
    await settle();
    const foot = box(form.querySelector("[data-event-foot]")!);
    const side = form.closest("[data-bench-side]");
    const from = side ? box(side).top : topEdge();
    const left = (loose ? footEdge() : foot.top) - from;
    expect(left).toBeGreaterThanOrEqual(height * 0.25);
  });

  it("lets go, and says so to the toasts, as an open window is made short", async () => {
    await openInPortal(authFetch, five(), LAPTOP);
    const form = await openCard("Ceremony");
    const lift = () => document.documentElement.style.getPropertyValue("--toast-lift");
    await waitFor(() => expect(parseFloat(lift())).toBeGreaterThan(0));
    await page.viewport(1280, 400);
    await waitFor(() => expect(isLoose(form)).toBe(true));
    await waitFor(() => expect(lift()).toBe("0px"));
  });
});

describe("the replies", () => {
  const COUNTS = {
    evt_1: [140, 96, 12, 6],
    evt_2: [48, 31, 4, 3],
    evt_3: [152, 104, 9, 14],
    evt_4: [90, 40, 20, 5],
    evt_5: [64, 20, 8, 5],
  } as const;

  it.each([
    [320, 700],
    [390, 844],
    [1280, 800],
    [1920, 1080],
  ])("arrive without moving a card, at %i by %i", async (...size) => {
    const events = five();
    const { wait, release } = heldBack<unknown>();
    await openInPortal(authFetch, events, size, { rsvps: () => wait, waiting: true });
    const heights = () => events.map(({ name }) => box(cardOf(name)).height);
    expect(document.querySelectorAll("[data-replies='waiting']")).toHaveLength(5);
    const before = heights();
    release(repliesTo(events, COUNTS));
    await waitFor(() =>
      expect(document.querySelectorAll("[data-replies='counted']")).toHaveLength(5),
    );
    await settle();
    expect(heights()).toEqual(before);
  });

  it("stand apart in the bar, and one with nobody in it leaves no gap", async () => {
    const events = five().slice(0, 2);
    await openInPortal(authFetch, events, PHONE, {
      rsvps: repliesTo(events, { evt_1: [140, 96, 12, 6], evt_2: [1000, 999, 0, 1] }),
    });
    const parts = (name: string) =>
      [...cardOf(name).querySelectorAll("[data-replies] [data-part]")].map(box);
    const four = parts("Welcome drinks");
    expect(four).toHaveLength(4);
    const gaps = four.slice(1).map((part, i) => Math.round((part.left - four[i]!.right) * 10) / 10);
    expect(gaps).toEqual([1, 1, 1]);
    const two = parts("Haldi");
    expect(two).toHaveLength(2);
    expect(two[1]!.width).toBeGreaterThanOrEqual(2);
  });
});

describe("the open card in forced colours", () => {
  it("has an edge of its own, and a shut one none", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    await openInPortal(authFetch, five(), LAPTOP);
    const outline = (name: string) => getComputedStyle(cardOf(name)).outlineStyle;
    expect(outline("Ceremony")).toBe("none");
    await openCard("Ceremony");
    expect(outline("Ceremony")).toBe("solid");
    expect(outline("Reception")).toBe("none");
  });

  it("is marked by its tint alone in the portal's own colours", async () => {
    await openInPortal(authFetch, five(), LAPTOP);
    await openCard("Ceremony");
    expect(getComputedStyle(cardOf("Ceremony")).outlineStyle).toBe("none");
  });
});
