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
import { __resetEventsCache, type EventRow } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache, readTaskList, setCachedTasks } from "../../src/lib/tasks-store";
import { taskRow } from "../test-support/checklist-server";
import { timeOpeningMs } from "../test-support/popover-pace";

const SYDNEY = "Australia/Sydney";

const TASKS = [
  taskRow({ id: "date", title: "Set the date and the guest-count ceiling", sortOrder: 0 }),
  taskRow({ id: "venue", title: "Book the venue", status: "done", completedAt: 2, sortOrder: 1 }),
];

const EVENTS = [
  {
    id: "evt_ceremony",
    name: "Ceremony",
    sortOrder: 0,
    startAt: "2099-06-20T14:00:00+10:00",
    endAt: "",
    timezone: SYDNEY,
  },
] as EventRow[];

const VIEWPORTS = [
  { name: "390", width: 390, height: 844 },
  { name: "1280", width: 1280, height: 800 },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) =>
  `__screenshots__/ChecklistView.popovers.browser.test.tsx/${name}.png`;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

function answering() {
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/events")) return json(EVENTS);
    if (url.endsWith("/hosts")) return json({ hosts: [], total: 0, peopleLimit: null });
    if (url.endsWith("/settings")) return new Response("{}", { status: 500 });
    if (url.endsWith("/tasks") && init?.method === "POST") {
      const { title } = JSON.parse(String(init.body)) as { title: string };
      return json({ task: taskRow({ id: "added", title, sortOrder: 9 }) });
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
  });
}

function checklist(width?: string) {
  setCachedTasks("wed_1", readTaskList("wed_1", { tasks: TASKS, viewerHostId: "whost_ana" }));
  render(() => (
    <div style={{ padding: "16px", width }}>
      <ChecklistView weddingId="wed_1" canEdit={true} />
    </div>
  ));
}

const TITLE = "Set the date and the guest-count ceiling";
const timeTrigger = () => screen.getByRole("button", { name: /^Set a time for/ });
const timeDialog = () => screen.findByRole("dialog", { name: "Set task time" });

async function openedTask(width?: string) {
  checklist(width);
  await userEvent.click(await screen.findByRole("button", { name: TITLE }));
  await screen.findByRole("combobox", { name: /^Who: / });
  return timeTrigger();
}

async function open(trigger: HTMLElement, how: "mouse" | "keyboard") {
  if (how === "mouse") {
    await userEvent.click(trigger);
  } else {
    trigger.focus();
    await userEvent.keyboard("{Enter}");
  }
}

async function settled(dialog: HTMLElement) {
  await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
  await new Promise((done) => setTimeout(done, 50));
}

function expectPanelFocused(dialog: HTMLElement) {
  expect(document.activeElement).toBe(dialog);
  expect(dialog.querySelector(":focus-visible")).toBeNull();
  expect(getComputedStyle(dialog).outlineStyle).toBe("none");
}

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  authFetch.mockReset();
  __resetSettingsCache();
  answering();
});

afterEach(async () => {
  cleanup();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.removeProperty("--motion-scale");
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

describe("the time popover opens with nothing in it focused", () => {
  for (const how of ["mouse", "keyboard"] as const) {
    it(`opened by ${how}: the panel holds the focus, headed "Set task time" with no sentence under it`, async () => {
      await page.viewport(1280, 800);
      await open(await openedTask(), how);
      const dialog = await timeDialog();
      await waitFor(() =>
        expect((within(dialog).getByLabelText("Date") as HTMLInputElement).value).toBe(
          "2099-06-20",
        ),
      );
      await settled(dialog);
      expectPanelFocused(dialog);

      const heading = within(dialog).getByText("Set task time");
      const description = document.getElementById(dialog.getAttribute("aria-describedby")!)!;
      expect(description.textContent).toBe(TITLE);
      expect(description.getBoundingClientRect().width).toBeLessThanOrEqual(1);
      const event = within(dialog).getByText("Event");
      const between = [...dialog.querySelectorAll<HTMLElement>("*")].filter((el) => {
        const box = el.getBoundingClientRect();
        return (
          box.width > 1 &&
          box.top >= heading.getBoundingClientRect().bottom &&
          box.bottom <= event.getBoundingClientRect().top &&
          (el.textContent ?? "").trim() !== ""
        );
      });
      expect(between).toEqual([]);

      await userEvent.keyboard("{Tab}");
      expect(document.activeElement).toBe(within(dialog).getByLabelText("Event"));
    });
  }

  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`is painted as it opens — ${viewport.name}px, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        await userEvent.click(await openedTask());
        const dialog = await timeDialog();
        await waitFor(() =>
          expect((within(dialog).getByLabelText("Date") as HTMLInputElement).value).not.toBe(""),
        );
        await settled(dialog);
        expectPanelFocused(dialog);
        const form = dialog.querySelector("form")!;
        const edge =
          form.getBoundingClientRect().right -
          Number.parseFloat(getComputedStyle(form).paddingRight);
        for (const field of form.querySelectorAll("select, input:not([type=radio])")) {
          expect(
            field.getBoundingClientRect().right,
            `${field.outerHTML.slice(0, 60)} inside the padding`,
          ).toBeLessThanOrEqual(edge + 0.5);
        }
        await page.screenshot({ path: shot(`open-time-${viewport.name}-${theme}`) });
      });
    }
  }
});

describe("the droplet, caught mid-flight", () => {
  const painted = (dialog: HTMLElement) => {
    const style = getComputedStyle(dialog);
    const matrix = style.transform === "none" ? 1 : new DOMMatrixReadOnly(style.transform).a;
    return { scale: matrix, opacity: Number(style.opacity) };
  };
  const frame = () => new Promise<number>((done) => requestAnimationFrame(done));
  const radiusPx = (el: HTMLElement) =>
    getComputedStyle(el)
      .borderTopLeftRadius.replace(/^calc\((.*)\)$/, "$1")
      .replace(/ - /g, " + -")
      .split(" + ")
      .reduce((sum, term) => {
        const n = Number.parseFloat(term);
        return sum + (term.trim().endsWith("%") ? (n / 100) * el.offsetWidth : n);
      }, 0);
  async function scales(dialog: HTMLElement, ms: number) {
    const seen: number[] = [];
    const end = performance.now() + ms;
    while ((performance.now() < end || seen.length < 5) && dialog.isConnected) {
      await frame();
      if (dialog.isConnected) seen.push(painted(dialog).scale);
    }
    return seen;
  }
  const startedInThePast = (animation: Animation) => {
    const behind = Number(animation.timeline?.currentTime) - Number(animation.startTime);
    return behind > 0 && behind < 0.01;
  };
  async function closedWhile(trigger: HTMLElement, ready: (dialog: HTMLElement) => Promise<void>) {
    for (;;) {
      await userEvent.click(trigger);
      const dialog = await timeDialog();
      await ready(dialog);
      const caught = painted(dialog).scale;
      const round = radiusPx(dialog);
      const running = dialog.getAnimations.bind(dialog);
      let misread = false;
      dialog.getAnimations = (options) => {
        const animations = running(options);
        misread ||= animations.some(startedInThePast);
        return animations;
      };
      await userEvent.keyboard("{Escape}");
      await frame();
      // DEFER: return on the first pass once englishstreetventures/osn#3160 lands.
      if (dialog.isConnected || !misread) return { dialog, caught, round };
    }
  }

  it("shrinks from the size it reached when closed while growing, and grows from there when opened again while closing", async () => {
    await page.viewport(1280, 800);
    const trigger = await openedTask();
    document.documentElement.style.setProperty("--motion-scale", "20");
    const { dialog, caught, round } = await closedWhile(trigger, async (panel) => {
      await waitFor(() => expect(painted(panel).scale).toBeGreaterThan(0.65), { interval: 16 });
    });
    expect(caught).toBeLessThan(0.97);
    expect(round).toBeGreaterThan(10.5);
    const radii = [radiusPx(dialog)];
    const closing = await scales(dialog, 300);
    expect(closing.length).toBeGreaterThan(3);
    expect(Math.max(...closing)).toBeLessThanOrEqual(caught + 0.05);
    expect(closing.at(-1)!).toBeLessThan(closing[0]!);
    expect(dialog.isConnected).toBe(true);

    expect(radii.at(0)!).toBeGreaterThan(10.5);

    const before = painted(dialog).scale;
    await userEvent.click(timeTrigger());
    const reopening = await scales(dialog, 300);
    expect(dialog.getAttribute("data-open")).toBe("");
    expect(Math.min(...reopening)).toBeGreaterThanOrEqual(before - 0.05);
    expect(reopening.at(-1)!).toBeGreaterThan(before);
  });

  it("hangs from the trigger's start where its end would push it off the window, and grows from that corner", async () => {
    await page.viewport(1280, 800);
    const trigger = await openedTask("300px");
    await userEvent.click(trigger);
    const dialog = await timeDialog();
    await settled(dialog);
    const box = dialog.getBoundingClientRect();
    const at = trigger.getBoundingClientRect();
    expect(at.right - box.width).toBeLessThan(8);
    expect(Math.abs(box.left - at.left)).toBeLessThan(1);
    const [x, y] = getComputedStyle(dialog).transformOrigin.split(" ").map(Number.parseFloat);
    expect(x).toBe(0);
    expect(y).toBeCloseTo(box.top >= at.bottom ? 0 : box.height, 0);
  });

  it("lets a press outside the time popover through to what it lands on, once, and closes it, the focus staying where the press put it", async () => {
    await page.viewport(1280, 800);
    const answer = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith("/tasks/date") && init?.method === "PATCH"
        ? json({ task: { ...TASKS[0], status: "done", completedAt: 3 } })
        : answer(url, init),
    );
    await userEvent.click(await openedTask());
    const dialog = await timeDialog();
    await settled(dialog);
    const box = screen.getByRole("checkbox", { name: TITLE });
    await userEvent.click(box);
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    const patches = () =>
      authFetch.mock.calls.filter(
        ([url, init]) =>
          String(url).endsWith("/tasks/date") &&
          (init as RequestInit | undefined)?.method === "PATCH",
      ).length;
    await waitFor(() =>
      expect((screen.getByRole("checkbox", { name: TITLE }) as HTMLInputElement).checked).toBe(
        true,
      ),
    );
    expect(patches()).toBe(1);

    await userEvent.click(timeTrigger());
    const again = await timeDialog();
    await settled(again);
    const field = screen.getByLabelText("Task");
    await userEvent.click(field);
    await waitFor(() => expect(again.isConnected).toBe(false));
    expect(document.activeElement).toBe(field);
    expect(patches()).toBe(1);
  });

  it("leaves by shrinking towards 60% and fading, drawn until its exit has run", async () => {
    await page.viewport(1280, 800);
    const trigger = await openedTask();
    document.documentElement.style.setProperty("--motion-scale", "10");
    const { dialog } = await closedWhile(trigger, async (panel) => {
      await waitFor(() => expect(painted(panel)).toEqual({ scale: 1, opacity: 1 }), {
        timeout: 10_000,
      });
    });
    const leaving: { scale: number; opacity: number }[] = [];
    while (dialog.isConnected && leaving.length < 1200) {
      await frame();
      if (dialog.isConnected) leaving.push(painted(dialog));
    }
    expect(dialog.isConnected).toBe(false);
    expect(leaving.length).toBeGreaterThan(3);
    const shrinking = leaving.map((f, i) => (i === 0 ? 0 : f.scale - leaving[i - 1]!.scale));
    expect(shrinking.every((step) => step <= 0.0005)).toBe(true);
    expect(leaving.at(-1)!.scale).toBeGreaterThanOrEqual(0.6);
    expect(leaving.at(-1)!.scale).toBeLessThan(0.7);
    expect(leaving.at(-1)!.opacity).toBeLessThan(0.2);
  });

  it("grows at full speed with no jump and no wobble, its corners squaring as it grows", async () => {
    await page.viewport(1280, 800);
    const trigger = await openedTask();
    const slowed = 20;
    document.documentElement.style.setProperty("--motion-scale", String(slowed));
    trigger.click();
    const dialog = await timeDialog();
    const runs = await waitFor(() => {
      const begun = dialog.getAnimations();
      expect(begun.map((run) => (run as CSSTransition).transitionProperty)).toEqual(
        expect.arrayContaining(["transform", "border-top-left-radius"]),
      );
      return begun;
    });
    for (const run of runs) run.pause();
    const lasts = Math.max(...runs.map((run) => Number(run.effect!.getComputedTiming().duration)));
    const step = (slowed * 1000) / 60;
    const frames: { scale: number; radius: number }[] = [];
    for (let at = 0; at < lasts + step; at += step) {
      for (const run of runs) run.currentTime = at;
      frames.push({ scale: painted(dialog).scale, radius: radiusPx(dialog) });
    }
    expect(frames[0]!.scale).toBeCloseTo(0.4, 2);
    expect(frames.at(-1)!.scale).toBe(1);
    const growth = frames.map((f, i) => (i === 0 ? 0 : f.scale - frames[i - 1]!.scale));
    expect(growth.every((g) => g >= -0.0005)).toBe(true);
    expect(Math.max(...frames.map((f) => f.scale))).toBeLessThanOrEqual(1);
    expect(Math.max(...growth)).toBeLessThanOrEqual(62 / 288);
    const round = 0.5 * dialog.offsetWidth;
    for (const f of frames) {
      const squared = (round - f.radius) / (round - 10);
      const grown = (f.scale - 0.4) / 0.6;
      expect(Math.abs(squared - grown), `at ${f.scale}: corners ${f.radius}px`).toBeLessThan(0.1);
    }
  });

  it("is whole on its first frame when the keyboard opened it, and grows again for a click", async () => {
    await page.viewport(1280, 800);
    (await openedTask()).focus();
    await userEvent.keyboard("{Enter}");
    const dialog = await timeDialog();
    expect(dialog.hasAttribute("data-instant")).toBe(true);
    expect(painted(dialog)).toEqual({ scale: 1, opacity: 1 });
    expect(radiusPx(dialog)).toBe(10);
    const body = dialog.querySelector(".droplet-popover-body")!;
    expect(getComputedStyle(body).animationName).toBe("none");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(dialog.isConnected).toBe(false));

    document.documentElement.style.setProperty("--motion-scale", "20");
    await userEvent.click(timeTrigger());
    const again = await timeDialog();
    expect(again.hasAttribute("data-instant")).toBe(false);
    expect(painted(again).scale).toBeLessThan(1);
  });

  it("simply appears and goes for a reader who asked for no motion", async () => {
    await page.viewport(1280, 800);
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await userEvent.click(await openedTask());
    const dialog = await timeDialog();
    expect(painted(dialog)).toEqual({ scale: 1, opacity: 1 });
    const moving = dialog
      .getAnimations()
      .filter((a) => a instanceof CSSTransition)
      .map((a) => (a as CSSTransition).transitionProperty);
    expect(moving.filter((p) => ["transform", "opacity", "border-radius"].includes(p))).toEqual([]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(dialog.isConnected).toBe(false));
  });
});

describe("the time popover's pace follows the input", () => {
  it("opens in 200ms with a mouse", async () => {
    await page.viewport(1280, 800);
    expect(matchMedia("(pointer: fine)").matches).toBe(true);
    expect(await timeOpeningMs(authFetch)).toBeLessThanOrEqual(200);
  });
});

describe("a task the organiser adds", () => {
  it("fades in where it lands, opacity alone, while the rows read before it arrive at once", async () => {
    await page.viewport(1280, 800);
    checklist();
    for (const li of (await screen.findByTestId("tasks-undated")).querySelectorAll("li")) {
      expect(getComputedStyle(li).animationName).toBe("none");
    }
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    const form = screen.getByRole("form", { name: "Add a task" });
    await userEvent.fill(within(form).getByLabelText("Task"), "Book the photographer");
    await userEvent.click(within(form).getByRole("button", { name: "Add task" }));
    const added = (await screen.findByRole("checkbox", { name: "Book the photographer" })).closest(
      "li",
    )!;
    expect(getComputedStyle(added).animationName).toBe("row-return");
    expect(Number(getComputedStyle(added).opacity)).toBeLessThan(1);
    expect(getComputedStyle(added).transform).toBe("none");
    await Promise.all(added.getAnimations().map((a) => a.finished));
    await waitFor(() => expect(getComputedStyle(added).animationName).toBe("none"));
    expect(Number(getComputedStyle(added).opacity)).toBe(1);
  });
});
