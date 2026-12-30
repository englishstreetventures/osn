import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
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
import { __resetHostsCache, type HostSeat } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import {
  __resetTasksCache,
  readTaskList,
  setCachedTasks,
  type TaskRow,
} from "../../src/lib/tasks-store";
import { chosenDay, dateButton } from "../test-support/date-picker";
import { pickerButton } from "../test-support/people-picker";

const SYDNEY = "Australia/Sydney";

const row = (over: Partial<TaskRow> & { id: string; title: string }): TaskRow => ({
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
  ...over,
});

const EVENTS = [
  {
    id: "evt_ceremony",
    name: "Ceremony",
    sortOrder: 0,
    startAt: "2099-06-20T14:00:00+10:00",
    endAt: "2099-06-20T14:45:00+10:00",
    timezone: SYDNEY,
  },
  {
    id: "evt_reception",
    name: "Reception",
    sortOrder: 1,
    startAt: "2099-06-20T17:30:00+10:00",
    endAt: "",
    timezone: SYDNEY,
  },
] as EventRow[];

const SEATS: HostSeat[] = [
  { hostId: "whost_ana", osnProfileId: "usr_ana", displayName: "Ana Okafor", role: "owner" },
  { hostId: "whost_ben", osnProfileId: "usr_ben", displayName: "Ben Okafor", role: "editor" },
];

const TASKS = [
  row({
    id: "rings",
    title: "Bring the rings",
    assigneeHostIds: ["whost_ana"],
    sortOrder: 0,
  }),
  row({
    id: "greet",
    title: "Greet the celebrant and walk them down to the arbour",
    runAt: "2099-06-20T13:30:00+10:00",
    runTimezone: SYDNEY,
    eventId: "evt_ceremony",
    runOffsetMinutes: -30,
    anchored: true,
    assigneeHostIds: ["whost_ben"],
    sortOrder: 1,
  }),
  row({
    id: "cake",
    title: "Set up the cake table",
    runAt: "2099-06-20T15:00:00+10:00",
    runTimezone: SYDNEY,
    eventRemoved: true,
    sortOrder: 2,
  }),
  row({
    id: "flowers",
    title: "Collect the flowers",
    runAt: "2099-06-20T10:00:00+05:30",
    runTimezone: "Asia/Kolkata",
    sortOrder: 3,
  }),
];

const VIEWPORTS = [
  { name: "390", width: 390, height: 1100 },
  { name: "1280", width: 1280, height: 800 },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) => `__screenshots__/RunTimeEditor.browser.test.tsx/${name}.png`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function answering() {
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/events")) return json(EVENTS);
    if (url.endsWith("/settings")) return json({}, 500);
    if (url.endsWith("/hosts"))
      return json({ hosts: SEATS, total: SEATS.length, peopleLimit: null });
    const write = /\/tasks\/([^/]+)$/.exec(url);
    if (write && init?.method === "PATCH") {
      const task = TASKS.find((t) => t.id === write[1])!;
      const { runTime } = JSON.parse(String(init.body)) as {
        runTime: { kind: string; at?: string; timezone?: string } | null;
      };
      const fixed = runTime?.kind === "fixed";
      return json({
        task: {
          ...task,
          runAt: fixed ? `${runTime!.at}:00+10:00` : null,
          runTimezone: fixed ? runTime!.timezone : null,
          eventId: null,
          runOffsetMinutes: null,
          anchored: false,
          eventRemoved: false,
        },
      });
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
  });
}

function checklist(canEdit = true) {
  setCachedTasks("wed_1", readTaskList("wed_1", { tasks: TASKS, viewerHostId: "whost_ana" }));
  render(() => (
    <div style={{ padding: "16px" }}>
      <ChecklistView weddingId="wed_1" canEdit={canEdit} />
    </div>
  ));
}

const titled = (title: string) => new RegExp(`^${title}`);
const rowOf = (title: string) => screen.getByRole("button", { name: titled(title) }).closest("li")!;
async function openTask(title: string) {
  (await screen.findByRole("button", { name: titled(title) })).click();
  await waitFor(() => expect(pickerButton("Who")).toBeTruthy());
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
  return triggerFor(title);
}
const triggerFor = (title: string) =>
  screen.getByRole("button", { name: new RegExp(`time for ${title}`) });

const contains = (outer: DOMRect, inner: DOMRect) =>
  inner.left >= outer.left - 0.5 &&
  inner.right <= outer.right + 0.5 &&
  inner.top >= outer.top - 0.5 &&
  inner.bottom <= outer.bottom + 0.5;

function composite(layers: readonly string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function alphaOf(colour: string): number {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data[3]! / 255;
}

function backdropOf(element: Element): string {
  const layers: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (alphaOf(bg) > 0) layers.push(bg);
  }
  const ground = getComputedStyle(document.documentElement).getPropertyValue("--bg");
  return composite([ground, ...layers.toReversed()]);
}

function ratioOn(element: Element, colour: string): number {
  const backdrop = backdropOf(element);
  return contrastRatio(composite([backdrop, colour]), backdrop)!;
}

function wordsIn(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("*")].filter((el) => {
    const own = [...el.childNodes].some(
      (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "",
    );
    const box = el.getBoundingClientRect();
    return own && box.width > 1 && box.height > 1 && el.tagName !== "OPTION";
  });
}

async function openFor(title: string) {
  (
    screen.queryByRole("button", { name: new RegExp(`time for ${title}`) }) ??
    (await openTask(title))
  ).click();
  const dialog = await screen.findByRole("dialog", { name: "Set task time" });
  await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})));
  return dialog;
}

function expectPanelWhole(dialog: HTMLElement, viewport: { width: number; height: number }) {
  const panel = dialog.getBoundingClientRect();
  expect(panel.left).toBeGreaterThanOrEqual(0);
  expect(panel.right).toBeLessThanOrEqual(viewport.width);
  expect(panel.bottom).toBeLessThanOrEqual(viewport.height);
  expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
  for (const control of dialog.querySelectorAll("input, select, button")) {
    expect(
      contains(panel, control.getBoundingClientRect()),
      `${control.outerHTML.slice(0, 60)} inside the panel`,
    ).toBe(true);
  }
  for (const el of wordsIn(dialog)) {
    const measured = ratioOn(el, getComputedStyle(el).color);
    expect(
      measured,
      `"${el.textContent}" reads at ${measured.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
  }
}

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  authFetch.mockReset();
  answering();
});

afterEach(async () => {
  cleanup();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ reducedMotion: "no-preference", forcedColors: "none" });
});

function paint(colour: string) {
  const probe = document.createElement("span");
  probe.style.setProperty("border-top-style", "solid");
  probe.style.setProperty("border-top-color", colour);
  document.body.append(probe);
  const painted = getComputedStyle(probe).borderTopColor;
  probe.remove();
  return painted;
}

async function pointerAway() {
  const away = document.createElement("div");
  away.style.cssText = "position: fixed; left: 0; bottom: 0; width: 4px; height: 4px";
  document.body.append(away);
  await userEvent.hover(away);
  away.remove();
}

describe("the time popover on a short screen", () => {
  for (const [name, width, height] of [
    ["a phone", 375, 667],
    ["a phone on its side", 667, 375],
  ] as const) {
    it(`stays on ${name}, scrolls its fields and keeps Save in view`, async () => {
      await page.viewport(width, height);
      checklist();
      const trigger = await openTask("Bring the rings");
      document.documentElement.scrollTop += trigger.getBoundingClientRect().top - height / 2;
      const dialog = await openFor("Bring the rings");
      const panel = dialog.getBoundingClientRect();
      expect(
        contains(new DOMRect(0, 0, width, height), panel),
        `the panel at ${JSON.stringify(panel)}`,
      ).toBe(true);
      for (const button of ["Cancel", "Save"]) {
        expect(
          contains(
            panel,
            within(dialog).getByRole("button", { name: button }).getBoundingClientRect(),
          ),
          `${button} inside the panel`,
        ).toBe(true);
      }
      const last = within(dialog).getByLabelText("Time zone");
      last.scrollIntoView({ block: "nearest" });
      expect(contains(panel, last.getBoundingClientRect())).toBe(true);
    });
  }
});

describe("a task's time in its details, painted", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`is whole and readable on its button and its row — ${viewport.name}px, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        checklist();
        await screen.findByTestId("tasks-undated");
        await document.fonts.ready;
        expect(rowOf("Collect the flowers").textContent).toMatch(/runs at 10:00\sam GMT\+5:30/);
        expect(rowOf("Greet the celebrant").textContent).toMatch(/runs at 1:30\spm/);
        expect(rowOf("Set up the cake table").textContent).toContain(", its event removed");
        expect(rowOf("Bring the rings").textContent).not.toMatch(/runs at/);

        for (const [title, shown] of [
          ["Bring the rings", /^Set a time/],
          ["Greet the celebrant", /^1:30\spm/],
          ["Set up the cake table", /^3:00\spm/],
          ["Collect the flowers", /^10:00\samGMT\+5:30,/],
        ] as const) {
          const trigger = await openTask(title);
          expect(trigger.textContent).toMatch(shown);
          expect(
            contains(rowOf(title).getBoundingClientRect(), trigger.getBoundingClientRect()),
            `${title}'s time inside its row`,
          ).toBe(true);
          expect(trigger.scrollWidth).toBeLessThanOrEqual(trigger.clientWidth);
          for (const words of wordsIn(trigger)) {
            const measured = ratioOn(words, getComputedStyle(words).color);
            expect(measured, `${title} at ${measured.toFixed(2)}:1`).toBeGreaterThanOrEqual(
              WCAG_TEXT_MIN,
            );
          }
        }
        await page.screenshot({ path: shot(`rows-${viewport.name}-${theme}`) });
      });

      it(`opens a linked time on its event, with no zone to pick — ${viewport.name}px, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        checklist();
        await screen.findByTestId("tasks-undated");
        const dialog = await openFor("Greet the celebrant");
        expect(within(dialog).queryByLabelText("Time zone")).toBeNull();
        await waitFor(() =>
          expect((within(dialog).getByLabelText("Event") as HTMLSelectElement).value).toBe(
            "evt_ceremony",
          ),
        );

        expect(
          (
            within(dialog).getByRole("radio", {
              name: "Before or after the start",
            }) as HTMLInputElement
          ).checked,
        ).toBe(true);
        expect((within(dialog).getByLabelText("Minutes") as HTMLInputElement).value).toBe("30");
        expect((within(dialog).getByLabelText("Before or after") as HTMLSelectElement).value).toBe(
          "before",
        );
        expect(within(dialog).queryByLabelText("Time zone")).toBeNull();
        await waitFor(() =>
          expect(dialog.textContent).toContain("Sat 20 Jun, 1:30 pm, on Ceremony's clock"),
        );
        expect(getComputedStyle(dialog).transitionProperty).toBe(
          "transform, opacity, border-radius",
        );
        expect(
          getComputedStyle(dialog).transitionTimingFunction.startsWith(
            "cubic-bezier(0.23, 1, 0.32, 1)",
          ),
        ).toBe(true);

        expectPanelWhole(dialog, viewport);
        await page.screenshot({ path: shot(`editor-linked-${viewport.name}-${theme}`) });
      });

      it(`opens an untimed task on a fixed time in the wedding's zone — ${viewport.name}px, ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        checklist();
        await screen.findByTestId("tasks-undated");
        const dialog = await openFor("Bring the rings");
        await waitFor(() =>
          expect((within(dialog).getByLabelText("Time zone") as HTMLSelectElement).value).toBe(
            SYDNEY,
          ),
        );
        expect(chosenDay(dateButton("Date", dialog))).toBe("2099-06-20");
        expect((within(dialog).getByLabelText("Event") as HTMLSelectElement).value).toBe("");
        expect(within(dialog).queryByRole("button", { name: "Clear time" })).toBeNull();

        expectPanelWhole(dialog, viewport);
        await page.screenshot({ path: shot(`editor-unlinked-${viewport.name}-${theme}`) });
      });
    }
  }
});

describe("the event picker", () => {
  it("shows the event a task is linked to, not the first one", async () => {
    await page.viewport(390, 1100);
    setCachedTasks(
      "wed_1",
      readTaskList("wed_1", {
        tasks: [
          row({
            id: "dance",
            title: "Cue the first dance",
            runAt: "2099-06-20T19:30:00+10:00",
            runTimezone: SYDNEY,
            eventId: "evt_reception",
            runOffsetMinutes: 120,
            anchored: true,
          }),
        ],
        viewerHostId: "whost_ana",
      }),
    );
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByTestId("tasks-undated");
    const dialog = await openFor("Cue the first dance");
    await waitFor(() =>
      expect(dialog.textContent).toContain("Sat 20 Jun, 7:30 pm, on Reception's clock"),
    );
    const picker = within(dialog).getByLabelText("Event") as HTMLSelectElement;
    expect(picker.value).toBe("evt_reception");
    expect(picker.selectedOptions[0]?.textContent).toMatch(/^Reception/);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Set task time" })).toBeNull());
    const again = await openFor("Cue the first dance");
    const reopened = within(again).getByLabelText("Event") as HTMLSelectElement;
    expect(reopened.value).toBe("evt_reception");
    expect(reopened.selectedOptions[0]?.textContent).toMatch(/^Reception/);
  });
});

describe("the popover, from the keyboard", () => {
  for (const [name, key] of [
    ["Enter", "{Enter}"],
    ["Space", " "],
  ] as const) {
    it(`opens on ${name}, keeps Tab inside while open, and Escape hands the focus back`, async () => {
      await page.viewport(390, 1100);
      checklist();
      await screen.findByTestId("tasks-undated");
      (await openTask("Bring the rings")).focus();
      await userEvent.keyboard(key);
      const dialog = await screen.findByRole("dialog", { name: "Set task time" });
      expect(dialog.hasAttribute("data-instant")).toBe(true);
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
      const stops = dialog.querySelectorAll("input, select, button").length;
      for (let i = 0; i < stops * 3; i++) {
        await userEvent.keyboard("{Tab}");
        expect(dialog.contains(document.activeElement), `Tab ${i + 1} stays in the popover`).toBe(
          true,
        );
      }
      await userEvent.keyboard("{Escape}");
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Set task time" })).toBeNull(),
      );
      await waitFor(() => expect(document.activeElement).toBe(triggerFor("Bring the rings")));
    });
  }

  it("turns its button's edge gold while its popover is open, and back once it closes", async () => {
    await page.viewport(390, 1100);
    checklist();
    await screen.findByTestId("tasks-undated");
    const button = await openTask("Bring the rings");
    await pointerAway();
    const look = () => getComputedStyle(button).borderTopColor;
    const rest = look();
    const open = paint("var(--gold-mark)");
    expect(open).not.toBe(rest);

    button.focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Set task time" });
    await waitFor(() => expect(look()).toBe(open));

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Set task time" })).toBeNull());
    await waitFor(() => expect(look()).toBe(rest));
  });

  it("draws a focus outline on its panel in a contrast theme", async () => {
    await page.viewport(390, 1100);
    await commands.emulateMedia({ forcedColors: "active" });
    checklist();
    await screen.findByTestId("tasks-undated");
    (await openTask("Bring the rings")).focus();
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Set task time" });
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    const style = getComputedStyle(dialog);
    expect(style.outlineStyle).toBe("solid");
    expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
  });

  it("saves from the keyboard and leaves the focus on the trigger, now showing the time", async () => {
    await page.viewport(390, 1100);
    checklist();
    await screen.findByTestId("tasks-undated");
    (await openTask("Bring the rings")).focus();
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Set task time" });
    await waitFor(() => expect(chosenDay(dateButton("Date", dialog))).toBe("2099-06-20"));
    await userEvent.fill(within(dialog).getByLabelText("Time"), "12:00");
    (within(dialog).getByLabelText("Time") as HTMLInputElement).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Set task time" })).toBeNull());
    const trigger = triggerFor("Bring the rings");
    expect(trigger.textContent).toMatch(/^12:00\spm/);
    expect(document.activeElement).toBe(trigger);
    const patch = authFetch.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === "PATCH",
    )!;
    expect(JSON.parse(String((patch[1] as RequestInit).body))).toEqual({
      runTime: { kind: "fixed", at: "2099-06-20T12:00", timezone: SYDNEY },
    });
  });
});

describe("where the popover sits", () => {
  it("hangs from the trigger's end where there is room, in the list right after its trigger", async () => {
    await page.viewport(1280, 800);
    setCachedTasks("wed_1", readTaskList("wed_1", { tasks: TASKS, viewerHostId: "whost_ana" }));
    render(() => (
      <div style={{ width: "700px", "margin-left": "200px", padding: "16px" }}>
        <ChecklistView weddingId="wed_1" canEdit={true} />
      </div>
    ));
    const list = await screen.findByTestId("tasks-undated");
    const trigger = await openTask("Bring the rings");
    const { left, right } = trigger.getBoundingClientRect();
    expect(right - 320).toBeGreaterThan(8);
    expect(left + 320).toBeLessThan(1280 - 8);
    await userEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Set task time" });
    await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));

    expect(dialog.getAttribute("data-align")).toBe("end");
    expect(dialog.getBoundingClientRect().right).toBeCloseTo(
      trigger.getBoundingClientRect().right,
      0,
    );
    expect(list.contains(dialog)).toBe(true);
    expect(trigger.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("a viewer's checklist", () => {
  for (const theme of THEMES) {
    it(`shows each time as words, with nothing to press — 390px, ${theme}`, async () => {
      await page.viewport(390, 1100);
      document.documentElement.dataset.theme = theme;
      checklist(false);
      await screen.findByTestId("tasks-undated");
      expect(screen.queryAllByRole("button", { name: /time for/ })).toHaveLength(0);
      const away = Intl.DateTimeFormat().resolvedOptions().timeZone !== SYDNEY;
      const words = new RegExp(`runs at 1:30\\spm${away ? " AEST" : ""}`);
      expect(rowOf("Greet the celebrant").textContent).toMatch(words);
      expect(rowOf("Bring the rings").textContent).not.toMatch(/runs at/);
      screen.getByRole("button", { name: titled("Greet the celebrant") }).click();
      const told = await screen.findByText("Run sheet", { selector: "dt" });
      expect(told.nextElementSibling!.textContent).toMatch(words);
      expect(screen.queryAllByRole("button", { name: /time for/ })).toHaveLength(0);
      await page.screenshot({ path: shot(`rows-viewer-390-${theme}`) });
    });
  }
});
