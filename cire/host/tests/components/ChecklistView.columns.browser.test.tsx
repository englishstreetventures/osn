import { epochMilliseconds } from "@shared/temporal/now";
import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import ChecklistView from "../../src/components/ChecklistView";
import { addDays, localDay } from "../../src/lib/days";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { createChecklistServer, seat, taskRow, WEDDING } from "../test-support/checklist-server";
import { dateButton, pickDay } from "../test-support/date-picker";
import { deferred } from "../test-support/deferred";
import { EASE_IN_OUT_PARTS, expectMovement, heldInTime, readHeld } from "../test-support/movement";
import { PanelShell } from "../test-support/panel-shell";
import { personIn } from "../test-support/people-picker";
import { pictureViewport, settle } from "../test-support/picture-each";

let server: ReturnType<typeof createChecklistServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

const TODAY = localDay(epochMilliseconds());
const inDays = (days: number) => addDays(TODAY, days);

const SAM = seat("Sam");
const LONG =
  "Ask the florist whether the long table wants one garland or three, and which of them the string quartet can see over";

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  server = createChecklistServer([
    taskRow({ id: "cake", title: "Order the cake", dueAt: inDays(70) }),
    taskRow({ id: "cars", title: "Hire the cars", dueAt: inDays(75) }),
    taskRow({ id: "seats", title: "Draw the seating", dueAt: inDays(140) }),
  ]);
  server.state.hosts = [seat("Ana", { role: "owner" }), SAM];
  document.documentElement.style.setProperty("--motion-scale", "3");
});

afterEach(async () => {
  resetToasts();
  cleanup();
  window.scrollTo(0, 0);
  document.documentElement.style.removeProperty("--motion-scale");
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

async function show(width = 1600, height = 900) {
  await page.viewport(width, height);
  render(() => (
    <>
      <PanelShell>
        <ChecklistView weddingId={WEDDING} canEdit />
      </PanelShell>
      <Toaster position="bottom-right" topLayer />
    </>
  ));
  await screen.findByRole("heading", { name: "Later" });
  await settle();
}

const group = (name: string) => document.querySelector<HTMLElement>(`[data-group="${name}"]`);
const later = () => screen.getByRole("heading", { name: "Later" }).closest("section")!;
const listWidth = () => {
  const list = document.querySelector<HTMLElement>(".bench > div")!;
  return list.getBoundingClientRect().width;
};
const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

function lineTops(el: Element): number[] {
  const words = document.createRange();
  words.selectNodeContents(el);
  return [...new Set([...words.getClientRects()].map((line) => Math.round(line.top)))];
}

interface Frame {
  later: { left: number; top: number; width: number };
  lines: string;
  focus: Element | null;
}

const SHUT_PARTS = [0, 0.4, 0.5, 0.6, 0.7];
const TRACKS = new Set(["grid-template-columns", "column-gap", "grid-template-rows", "row-gap"]);

function onSlide(started: (runs: Animation[]) => void) {
  const columns = document.querySelector("[data-columns]")!;
  const observer = new MutationObserver(() => {
    const runs = columns
      .getAnimations({ subtree: true })
      .filter((a) => a instanceof CSSTransition && TRACKS.has(a.transitionProperty));
    if (runs.length === 0) return;
    observer.disconnect();
    started(runs);
  });
  observer.observe(columns, { attributeFilter: ["data-open", "data-moving"] });
  onTestFinished(() => observer.disconnect());
}

function readFrame(): Frame {
  const at = later().getBoundingClientRect();
  const first = group("soon") ?? group("undated");
  return {
    later: { left: at.left, top: at.top, width: at.width },
    lines: first
      ? [...first.querySelectorAll("h3, button[data-pick], p")]
          .map((el) => lineTops(el).length)
          .join()
      : "",
    focus: document.activeElement,
  };
}

function expectSlide({ from, passed }: { from: Frame; passed: Frame[] }) {
  expectMovement(
    from.later.left,
    passed.map((f) => f.later.left),
    later().getBoundingClientRect().left,
  );
}

function record(parts = EASE_IN_OUT_PARTS) {
  const from = readFrame();
  const frames: Frame[] = [];
  const passed: Frame[] = [];
  onSlide((runs) => passed.push(...readHeld(runs, readFrame, parts)));
  let going = true;
  const look = () => {
    if (!going) return;
    frames.push(readFrame());
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  return async () => {
    await nextFrame();
    await settle();
    await nextFrame();
    going = false;
    return { from, passed, frames };
  };
}

async function add(title: string, days: number) {
  await userEvent.click(screen.getByRole("button", { name: "Add task", expanded: false }));
  const form = screen.getByRole("form", { name: "Add a task" });
  await userEvent.fill(within(form).getByLabelText("Task"), title);
  pickDay(dateButton("Due", form), inDays(days));
  await settle();
  const stop = record();
  await userEvent.click(within(form).getByRole("button", { name: "Add task" }));
  await screen.findByRole("button", { name: title });
  return stop();
}

const half = () => (listWidth() - 32) / 2;
const NOTHING = /^Nothing due in the next 30 days$/;

describe("Later, with nothing overdue, due soon or undated", () => {
  it("is as wide as the list, says so in its heading, and leaves nothing in the shut column", async () => {
    await show();
    expect(later().getBoundingClientRect().width).toBeCloseTo(listWidth(), 0);
    expect(within(later()).getByText(NOTHING)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Next 30 days" })).toBeNull();
    const shut = later().previousElementSibling!;
    expect(shut.textContent).toBe("");
    expect(shut.querySelector("*:not(div)")).toBeNull();
  });

  it("starts where the list starts on a phone, with no gap above it", async () => {
    await show(390, 844);
    const list = later().parentElement!;
    expect(later().getBoundingClientRect().top).toBeCloseTo(list.getBoundingClientRect().top, 0);
    expect(within(later()).getByText(NOTHING)).toBeTruthy();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });
});

describe("the first column", () => {
  it("slides open for a task due in 10 days, its text whole all along", async () => {
    await show();
    const slide = await add(LONG, 10);
    const { frames, passed } = slide;
    const lefts = frames.map((f) => f.later.left);
    const said = lefts.map((left) => left.toFixed(1)).join(", ");
    expect(lefts.at(-1)! - slide.from.later.left, `lefts: ${said}`).toBeCloseTo(half() + 32, 0);
    expectSlide(slide);
    lefts.slice(1).forEach((left, i) => {
      expect(left, `frame ${i + 1} of ${said}`).toBeGreaterThanOrEqual(lefts[i]! - 0.05);
    });
    const lines = new Set([...passed, ...frames].map((f) => f.lines).filter(Boolean));
    expect([...lines], "line counts of the column's text").toHaveLength(1);
    expect(lineTops(screen.getByRole("button", { name: LONG })).length).toBeGreaterThan(1);
    expect(group("soon")!.getBoundingClientRect().width).toBeCloseTo(half(), 0);
    expect(within(later()).queryByText(NOTHING)).toBeNull();
  });

  it("slides for a date changed under an open task, whose details and focus stay as they are", async () => {
    await show();
    await userEvent.click(document.querySelector<HTMLElement>("[data-fold]")!);
    await userEvent.click(screen.getByRole("button", { name: "Order the cake" }));
    await settle();
    const details = screen.getByRole("complementary").querySelector("textarea");
    const stop = record();
    pickDay(dateButton("Due"), inDays(5));
    const slide = await stop();
    expect(screen.getByTestId("tasks-soon").textContent).toContain("Order the cake");
    expectSlide(slide);
    expect(screen.getByRole("complementary").querySelector("textarea")).toBe(details);
    expect(document.activeElement).toBe(dateButton("Due"));
  });

  it("slides shut as its last task is deleted, and open again on Undo", async () => {
    server.state.tasks.push(taskRow({ id: "soon", title: "Ring the caterer", dueAt: inDays(4) }));
    await show();
    await userEvent.click(screen.getByRole("button", { name: "Ring the caterer" }));
    const shutting = record(SHUT_PARTS);
    await userEvent.click(screen.getByRole("button", { name: "Delete task" }));
    expectSlide(await shutting());
    expect(later().getBoundingClientRect().width).toBeCloseTo(listWidth(), 0);
    const opening = record();
    await userEvent.click(screen.getByRole("button", { name: /^Undo deleting/ }));
    expectSlide(await opening());
    expect(screen.getByRole("button", { name: "Ring the caterer" })).toBeTruthy();
    expect(later().getBoundingClientRect().width).toBeCloseTo(half(), 0);
  });

  it("turns where it is and opens again, when Undo is pressed while it is sliding shut", async () => {
    server.state.tasks.push(taskRow({ id: "soon", title: "Ring the caterer", dueAt: inDays(4) }));
    document.documentElement.style.setProperty("--motion-scale", "10");
    await show();
    const width = () => later().previousElementSibling!.getBoundingClientRect().width;
    const open = width();
    screen.getByRole("button", { name: "Ring the caterer" }).click();
    const held = deferred<void>();
    onSlide((runs) => {
      for (const run of runs) {
        run.pause();
        run.currentTime = Number(run.effect!.getComputedTiming().endTime) * 0.4;
      }
      held.resolve();
    });
    (await screen.findByRole("button", { name: "Delete task" })).click();
    const undo = await screen.findByRole("button", { name: /^Undo deleting/ });
    await heldInTime(held.promise, "the slide shut");
    expect(document.querySelector("[data-moving]"), "still sliding").not.toBeNull();
    const turn = width();
    expect(turn).toBeGreaterThan(open * 0.05);
    expect(turn).toBeLessThan(open * 0.95);
    let passed: number[] = [];
    onSlide((runs) => {
      passed = readHeld(runs, width, EASE_IN_OUT_PARTS);
    });
    undo.click();
    await nextFrame();
    const widths = [width()];
    while (document.querySelector("[data-moving]")) {
      await nextFrame();
      widths.push(width());
    }
    const said = widths.map((one) => one.toFixed(1)).join(", ");
    expect(widths[0]!, `from ${turn} of ${open}: ${said}`).toBeGreaterThanOrEqual(turn - 0.05);
    expectMovement(turn, passed, open);
    widths.slice(1).forEach((one, i) => {
      expect(one, `frame ${i + 1} of ${said}`).toBeGreaterThanOrEqual(widths[i]! - 0.05);
    });
    expect(widths.at(-1)!).toBeCloseTo(open, 0);
    await settle();
    expect(document.querySelector("[data-moving]")).toBeNull();
    expect(screen.getByRole("button", { name: "Ring the caterer" })).toBeTruthy();
  });

  it("is at rest on the first frame it is drawn, under reduced motion", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await show();
    const { frames } = await add("Hire the marquee", 10);
    const lefts = new Set(frames.map((f) => Math.round(f.later.left)));
    expect(lefts.size, `lefts: ${[...lefts].join()}`).toBe(2);
    expect(later().getBoundingClientRect().width).toBeCloseTo(half(), 0);
  });

  it("is set at once when another person is chosen", async () => {
    server.state.tasks.push(
      taskRow({
        id: "sams",
        title: "Ring the caterer",
        dueAt: inDays(4),
        assigneeHostIds: [SAM.hostId],
      }),
    );
    await show();
    await waitFor(() => expect(personIn("Whose tasks", "Nobody yet")).toBeTruthy());
    const stop = record();
    await userEvent.click(personIn("Whose tasks", "Nobody yet"));
    const { frames } = await stop();
    expect(new Set(frames.map((f) => Math.round(f.later.left))).size).toBe(2);
    expect(later().getBoundingClientRect().width).toBeCloseTo(listWidth(), 0);
  });

  it("opens downwards where the page has one column", async () => {
    await show(390, 844);
    await userEvent.click(document.querySelector<HTMLElement>("[data-fold]")!);
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "Add task", expanded: false }));
    const form = screen.getByRole("form", { name: "Add a task" });
    await userEvent.fill(within(form).getByLabelText("Task"), LONG);
    pickDay(dateButton("Due", form), inDays(10));
    await settle();
    const list = later().parentElement!;
    const gap = () => later().getBoundingClientRect().top - list.getBoundingClientRect().top;
    const from = gap();
    let passed: number[] = [];
    onSlide((runs) => {
      passed = readHeld(runs, gap);
    });
    await userEvent.click(within(form).getByRole("button", { name: "Add task" }));
    await screen.findByRole("button", { name: LONG });
    const gaps: number[] = [];
    do {
      gaps.push(gap());
      await nextFrame();
    } while (list.getAnimations({ subtree: true }).length > 0);
    const said = gaps.map((one) => one.toFixed(1)).join(", ");
    gaps.slice(1).forEach((one, i) => {
      expect(one, `frame ${i + 1} of ${said}`).toBeGreaterThanOrEqual(gaps[i]! - 0.05);
    });
    expectMovement(from, passed, gap());
  });

  it("closes the space above Later as its last task is deleted, where the page has one column", async () => {
    server.state.tasks.push(taskRow({ id: "soon", title: "Ring the caterer", dueAt: inDays(4) }));
    await show(390, 844);
    await userEvent.click(screen.getByRole("button", { name: "Ring the caterer" }));
    await settle();
    const list = later().parentElement!;
    const gap = () => later().getBoundingClientRect().top - list.getBoundingClientRect().top;
    const space = Number.parseFloat(getComputedStyle(list).rowGap);
    expect(space).toBeGreaterThan(20);
    let passed: number[] = [];
    onSlide((runs) => {
      passed = readHeld(runs, gap);
    });
    await userEvent.click(screen.getByRole("button", { name: "Delete task" }));
    await waitFor(() => expect(gap(), "Later's place at the end").toBe(0), { timeout: 10_000 });
    expect(screen.queryByRole("button", { name: "Ring the caterer" })).toBeNull();
    expectMovement(space, passed, 0);
  });

  it("does not slide as the window crosses into two columns", async () => {
    server.state.tasks.push(taskRow({ id: "soon", title: "Ring the caterer", dueAt: inDays(4) }));
    await show(1200);
    await page.viewport(1600, 900);
    await nextFrame();
    await nextFrame();
    expect(later().parentElement!.getAnimations()).toEqual([]);
    expect(later().getBoundingClientRect().width).toBeCloseTo(half(), 0);
  });
});

describe("a checklist with nothing for the person chosen", () => {
  it("says nothing is due, as it does now", async () => {
    server.state.tasks.push(
      taskRow({ id: "sams", title: "Ring the caterer", assigneeHostIds: [SAM.hostId] }),
    );
    server.state.tasks = server.state.tasks.filter((task) => task.id === "sams");
    await page.viewport(1600, 900);
    render(() => (
      <PanelShell>
        <ChecklistView weddingId={WEDDING} canEdit />
      </PanelShell>
    ));
    await screen.findByRole("button", { name: "Ring the caterer" });
    await waitFor(() => expect(personIn("Whose tasks", "Nobody yet")).toBeTruthy());
    await userEvent.click(personIn("Whose tasks", "Nobody yet"));
    expect(await screen.findByText("Nothing due in the next 30 days.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Later" })).toBeNull();
  });
});

it.each(
  [390, 1280, 1920].flatMap((width) =>
    (["light", "dark"] as const).map((theme) => [width, theme] as const),
  ),
)("is pictured alone, half open and open, %ipx, %s", async (width, theme) => {
  document.documentElement.dataset.theme = theme;
  await show(width, width === 390 ? 844 : 900);
  const picture = (state: string) =>
    pictureViewport(
      `../../../../e2e-artifacts/cire-host/checklist/later-${state}-${width}-${theme}.png`,
    );
  await picture("alone");
  await userEvent.click(screen.getByRole("button", { name: "Add task", expanded: false }));
  const form = screen.getByRole("form", { name: "Add a task" });
  await userEvent.fill(within(form).getByLabelText("Task"), LONG);
  pickDay(dateButton("Due", form), inDays(10));
  await settle();
  document.documentElement.style.setProperty("--motion-scale", "1000");
  await userEvent.click(within(form).getByRole("button", { name: "Add task" }));
  await screen.findByRole("button", { name: LONG });
  await screen.findByRole("combobox", { name: "Who: Nobody yet" });
  await nextFrame();
  const moving = later().parentElement!.getAnimations({ subtree: true });
  for (const run of moving) {
    run.pause();
    run.currentTime = Number(run.effect!.getComputedTiming().duration) / 2;
  }
  await picture("half-open");
  for (const run of moving) run.finish();
  document.documentElement.style.removeProperty("--motion-scale");
  await picture("beside");
  expect(within(later()).queryByText(NOTHING)).toBeNull();
});
