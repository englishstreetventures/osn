import { resetToasts } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import {
  createChecklistServer,
  eventRow,
  taskRow,
  WEDDING,
} from "../test-support/checklist-server";
import { dateButton, pickDay } from "../test-support/date-picker";
import { PanelShell } from "../test-support/panel-shell";
import { pictureViewport, settle } from "../test-support/picture-each";

let server: ReturnType<typeof createChecklistServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

const TODAY = new Date();
const inMonths = (months: number, day: number) => {
  const at = new Date(Date.UTC(TODAY.getFullYear(), TODAY.getMonth() + months, day));
  return { due: at.toISOString().slice(0, 10), key: at.toISOString().slice(0, 7) };
};
const nameOf = (months: number) =>
  new Intl.DateTimeFormat("en-AU", { month: "long" }).format(
    new Date(TODAY.getFullYear(), TODAY.getMonth() + months, 1),
  );

const HEIGHT = 700;
const OPEN = 3;
const DONE_FIRST = 4;
const DONE_NEXT = 5;
const EVENT_ONLY = 7;

const many = (months: number, title: string, over: Parameters<typeof taskRow>[0]) =>
  Array.from({ length: 12 }, (_, i) =>
    taskRow({
      id: `${title}-${i}`,
      title: `${title} ${i + 1}`,
      dueAt: inMonths(months, 10).due,
      ...over,
      sortOrder: i,
    }),
  );

beforeEach(async () => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  server = createChecklistServer([
    ...Array.from({ length: 12 }, (_, i) =>
      taskRow({ id: `now-${i}`, title: `Now ${i + 1}`, dueAt: inMonths(0, TODAY.getDate()).due }),
    ),
    ...many(OPEN, "Open", {}),
    ...many(DONE_FIRST, "Early", { status: "done", completedAt: 5 }),
    ...many(DONE_NEXT, "Late", { status: "done", completedAt: 4 }),
  ]);
  server.state.events = [
    eventRow("evt_1", "Ceremony", `${inMonths(EVENT_ONLY, 12).due}T14:00:00Z`),
  ];
  await page.viewport(1280, HEIGHT);
});

afterEach(() => {
  resetToasts();
  cleanup();
  window.scrollTo(0, 0);
  delete document.documentElement.dataset.theme;
});

async function show() {
  render(() => (
    <PanelShell>
      <ChecklistView weddingId={WEDDING} canEdit />
    </PanelShell>
  ));
  await screen.findByRole("heading", { name: "Tasks by month" });
  await settle();
}

const side = () => within(screen.getByRole("complementary"));
const month = (months: number) =>
  side().getByRole("button", { name: new RegExp(`^${nameOf(months)}`) });
const line = (key: string) => document.querySelector<HTMLElement>(`[data-fold="${key}"]`)!;
const row = (title: string) => screen.queryByRole("button", { name: title });
const expanded = (el: HTMLElement) => el.getAttribute("aria-expanded");
async function press(el: HTMLElement) {
  await userEvent.click(el);
  await settle();
}
function expectInWindow(el: HTMLElement) {
  const at = el.getBoundingClientRect();
  expect(at.top).toBeGreaterThanOrEqual(0);
  expect(at.bottom).toBeLessThanOrEqual(HEIGHT);
}

describe("a month with tasks to do", () => {
  it("opens in the list on a press, in the window and with the focus, and closes on a second", async () => {
    await show();
    const { key } = inMonths(OPEN, 1);
    expect(expanded(month(OPEN))).toBe("false");
    await press(month(OPEN));
    expect(expanded(month(OPEN))).toBe("true");
    expect(expanded(line(key))).toBe("true");
    expect(document.activeElement).toBe(line(key));
    expectInWindow(line(key));
    await press(month(OPEN));
    expect(expanded(month(OPEN))).toBe("false");
    expect(expanded(line(key))).toBe("false");
    expect(row("Open 1")).toBeNull();
    expect(document.activeElement).toBe(month(OPEN));
  });

  it("closes on the first press when its line was opened in the list", async () => {
    await show();
    await press(line(inMonths(OPEN, 1).key));
    expect(expanded(month(OPEN))).toBe("true");
    await press(month(OPEN));
    expect(row("Open 1")).toBeNull();
    expect(document.activeElement).toBe(month(OPEN));
  });
});

describe("a finished month", () => {
  it("opens Done at its first task, and closes it on a second press", async () => {
    await show();
    await press(month(DONE_FIRST));
    expect(expanded(line("done"))).toBe("true");
    expect(expanded(month(DONE_FIRST))).toBe("true");
    expect(expanded(month(DONE_NEXT))).toBe("false");
    expectInWindow(row("Early 1")!);
    expect(document.activeElement).toBe(row("Early 1"));
    await press(month(DONE_FIRST));
    expect(expanded(line("done"))).toBe("false");
    expect(row("Early 1")).toBeNull();
    expect(document.activeElement).toBe(month(DONE_FIRST));
  });

  it("moves to another finished month's tasks with Done open", async () => {
    await show();
    await press(month(DONE_FIRST));
    await press(month(DONE_NEXT));
    expect(expanded(line("done"))).toBe("true");
    expect(expanded(month(DONE_NEXT))).toBe("true");
    expect(expanded(month(DONE_FIRST))).toBe("false");
    expectInWindow(row("Late 1")!);
    expect(document.activeElement).toBe(row("Late 1"));
    await press(month(DONE_NEXT));
    expect(expanded(line("done"))).toBe("false");
  });

  it("is closed once Done is closed from its own line", async () => {
    await show();
    await press(month(DONE_FIRST));
    await press(line("done"));
    expect(expanded(month(DONE_FIRST))).toBe("false");
    await press(line("done"));
    expect(expanded(month(DONE_FIRST))).toBe("false");
    expect(expanded(line("done"))).toBe("true");
  });
});

describe("a month that opens nothing", () => {
  it("goes to its tasks above Later each time, and says nothing of being open", async () => {
    await show();
    expect(month(0).hasAttribute("aria-expanded")).toBe(false);
    for (const _ of [1, 2]) {
      await press(month(0));
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Next 30 days" }));
    }
  });

  it.each(["Now 1", "Add task"])(
    "goes there on the first press, with no wash, after %s beside the list was closed",
    async (name) => {
      await show();
      const opener = () => screen.getByRole("button", { name });
      await press(opener());
      if (name === "Add task") {
        const form = screen.getByRole("form", { name: "Add a task" });
        await userEvent.fill(within(form).getByLabelText("Task"), "Ring the caterer");
        pickDay(dateButton("Due", form), inMonths(0, TODAY.getDate()).due);
        await press(within(form).getByRole("button", { name: "Add task" }));
        await screen.findByRole("button", { name: "Ring the caterer" });
        await press(side().getByRole("button", { name: "Close" }));
      } else {
        await press(opener());
      }
      expect(month(0).className).not.toContain("bg-brand-wash");
      await press(month(0));
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Next 30 days" }));
    },
  );

  it("is not a button with only an event, and has no pointer", async () => {
    await show();
    const event = (await side().findByText("Ceremony")).closest("li")!;
    expect(event.querySelector("button")).toBeNull();
    await userEvent.hover(event);
    await waitFor(() => expect(event.matches(":hover")).toBe(true));
    expect(getComputedStyle(event.firstElementChild!).cursor).toBe("auto");
  });
});

it.each([
  [1280, "light"],
  [1280, "dark"],
  [1920, "light"],
  [1920, "dark"],
] as const)("is pictured with a finished month open, %ipx, %s", async (width, theme) => {
  await page.viewport(width, 900);
  document.documentElement.dataset.theme = theme;
  await show();
  await press(month(DONE_FIRST));
  expect(expanded(month(DONE_FIRST))).toBe("true");
  await pictureViewport(
    `../../../../e2e-artifacts/cire-host/checklist/tasks-by-month-${width}-${theme}.png`,
  );
});
