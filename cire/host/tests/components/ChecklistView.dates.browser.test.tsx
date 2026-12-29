import { contrastRatio } from "@cire/theme";
import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { TasksChangedContext } from "../../src/lib/tasks-changed";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import {
  createChecklistServer,
  eventRow,
  seat,
  taskRow,
  WEDDING,
} from "../test-support/checklist-server";
import { backdrop, expectReadable, over } from "../test-support/painted";
import { PanelShell } from "../test-support/panel-shell";
import { pickerButton } from "../test-support/people-picker";

let server: ReturnType<typeof createChecklistServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

const LONG =
  "Ask Maximiliana Featherstonehaugh-Okonkwo about the marquee and Unbrokentasknamethatrunsonandonwithoutasinglespace";
const PEOPLE = [
  seat("Maximiliana Featherstonehaugh-Okonkwo", { hostId: "whost_max", handle: "max" }),
  seat("Sam"),
  seat("Unbrokenpersonnamethatrunsonandonwithoutasinglespaceinit", { hostId: "whost_long" }),
];

const day = (from: number) => {
  const at = new Date();
  at.setDate(at.getDate() + from);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
};

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  server = createChecklistServer([
    taskRow({ id: "late", title: "Book the band", dueAt: day(-3) }),
    taskRow({ id: "later", title: "Hire the lights", dueAt: day(-2) }),
    taskRow({ id: "soon", title: "Order the cake", dueAt: "2098-06-20" }),
    taskRow({ id: "one", title: "First done", status: "done", completedAt: 30 }),
    taskRow({ id: "two", title: "Second done", status: "done", completedAt: 20 }),
    taskRow({ id: "three", title: "Third done", status: "done", completedAt: 10 }),
  ]);
  server.state.hosts = PEOPLE;
  server.state.events = [eventRow("evt_1", "Ceremony", "2099-06-19T14:00:00+10:00")];
});

afterEach(async () => {
  resetToasts();
  cleanup();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ forcedColors: "none" });
});

const WIDE = 900;
const NARROW = 700;
const [panelWidth, setPanelWidth] = createSignal(WIDE);
const [changed, setChanged] = createSignal(0);
const signal = () => setChanged((n) => n + 1);

const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const twoFrames = async () => {
  await frame();
  await frame();
};
async function resize(width: number) {
  setPanelWidth(width);
  await page.viewport(width, 900);
  await twoFrames();
  await twoFrames();
}

async function show(width: number, canEdit = true, first = "Book the band") {
  await resize(width);
  render(() => (
    <TasksChangedContext value={changed}>
      <div style={{ width: `${panelWidth()}px` }}>
        <PanelShell>
          <ChecklistView weddingId={WEDDING} canEdit={canEdit} canManage={canEdit} />
        </PanelShell>
      </div>
      <Toaster position="bottom-right" topLayer />
    </TasksChangedContext>
  ));
  await screen.findByRole("button", { name: first });
  await document.fonts.ready;
  await twoFrames();
}

const row = (title: string) => screen.getByRole("button", { name: title });
const tick = (title: string) => screen.getByRole<HTMLInputElement>("checkbox", { name: title });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const month = (name: string) =>
  screen
    .getAllByRole("button", { name: new RegExp(`^${name}`) })
    .find((button) => !button.closest("aside"))!;
const list = (name: string) => screen.queryByTestId(`tasks-${name}`);
const inList = (name: string) =>
  within(list(name)!)
    .getAllByRole("checkbox")
    .map((box) => box.getAttribute("aria-label"));
const patches = () => server.writes().map(([, body]) => body);
const focusedName = () =>
  (document.activeElement as HTMLInputElement | null)?.labels?.[0]?.textContent;

function watchFocus() {
  let lost = 0;
  let watching = true;
  const look = () => {
    if (!watching) return;
    if (document.activeElement === document.body) lost += 1;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  return () => {
    watching = false;
    return lost;
  };
}

const toMonth = async (due: HTMLInputElement) => {
  const probe = Object.assign(document.createElement("input"), {
    type: "date",
    value: "2098-06-20",
  });
  document.body.append(probe);
  probe.focus();
  await userEvent.keyboard("{ArrowUp}");
  const monthFirst = probe.value === "2098-07-20";
  probe.remove();
  due.focus();
  if (!monthFirst) await userEvent.keyboard("{ArrowRight}");
  return monthFirst;
};

describe("ticking with the keyboard", () => {
  it("keeps focus on the checkbox through the save, in every frame", async () => {
    let answer!: () => void;
    server.answer((request) =>
      request.method === "PATCH"
        ? new Promise<Response>((done) => {
            answer = () =>
              done(
                Response.json({
                  task: { ...server.state.tasks[0], status: "done", completedAt: 99 },
                }),
              );
          })
        : undefined,
    );
    await show(WIDE);
    tick("Book the band").focus();
    const stop = watchFocus();
    await userEvent.keyboard(" ");
    await waitFor(() => expect(server.writes()).toHaveLength(1));
    await twoFrames();
    answer();
    await twoFrames();
    await twoFrames();
    expect(stop()).toBe(0);
    expect(document.activeElement).toBe(tick("Book the band"));
    expect(tick("Book the band").checked).toBe(true);
  });

  it("keeps it on the first of three done tasks as it is unticked, where it stands", async () => {
    await show(WIDE);
    await userEvent.click(month("Done"));
    tick("First done").focus();
    const stop = watchFocus();
    await userEvent.keyboard(" ");
    await waitFor(() => expect(server.state.tasks[3]!.completedAt).toBeNull());
    await twoFrames();
    await twoFrames();
    expect(stop()).toBe(0);
    expect(document.activeElement).toBe(tick("First done"));
    expect(inList("done")).toEqual(["First done", "Second done", "Third done"]);
  });

  it("keeps it on a row that a co-host moves to another group", async () => {
    await show(WIDE);
    tick("Hire the lights").focus();
    const stop = watchFocus();
    server.state.tasks[1]!.dueAt = day(3);
    signal();
    await waitFor(() => expect(inList("soon")).toEqual(["Hire the lights"]));
    await twoFrames();
    expect(stop()).toBe(0);
    expect(document.activeElement).toBe(tick("Hire the lights"));
  });
});

describe("a date typed part by part", () => {
  const openCake = async (width: number) => {
    await show(width);
    await userEvent.click(month("June 2098"));
    await userEvent.click(row("Order the cake"));
    await twoFrames();
  };

  it("sends one write, as the field is left", async () => {
    await openCake(WIDE);
    const monthFirst = await toMonth(field("Due"));
    await userEvent.keyboard(monthFirst ? "0315" : "03{ArrowLeft}{ArrowLeft}15");
    await twoFrames();
    expect(server.writes()).toEqual([]);
    expect(inList("2098-06")).toEqual(["Order the cake"]);
    const typed = field("Due").value;
    expect(typed).toMatch(/^2098-/);
    await userEvent.click(field("Task"));
    await waitFor(() => expect(patches()).toEqual([{ dueAt: typed }]));
    expect(inList(typed.slice(0, 7))).toEqual(["Order the cake"]);
    expect(focusedName()).toBe("Task");
  });

  it("sends it on Enter too, and stays in the field", async () => {
    await openCake(WIDE);
    await toMonth(field("Due"));
    await userEvent.keyboard("03{Enter}");
    await waitFor(() => expect(patches()).toEqual([{ dueAt: "2098-03-20" }]));
    expect(focusedName()).toBe("Due");
  });

  it("stays in the field when Enter's save is refused", async () => {
    await openCake(WIDE);
    server.answer((request) =>
      request.method === "PATCH" ? Response.json({}, { status: 500 }) : undefined,
    );
    await toMonth(field("Due"));
    const stop = watchFocus();
    await userEvent.keyboard("03{Enter}");
    expect(await screen.findByText("Couldn't save those changes. Try again.")).toBeTruthy();
    await twoFrames();
    expect(stop()).toBe(0);
    expect(focusedName()).toBe("Due");
    expect(inList("2098-06")).toEqual(["Order the cake"]);
  });

  it("adds nothing half typed, and says so", async () => {
    await show(WIDE);
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    const form = within(screen.getByRole("form", { name: "Add a task" }));
    await userEvent.fill(form.getByLabelText("Task"), "Hire the marquee");
    const due = form.getByLabelText<HTMLInputElement>("Due");
    await userEvent.fill(due, "2098-06-20");
    await toMonth(due);
    await userEvent.keyboard("{Backspace}");
    expect(due.value).toBe("");
    await userEvent.click(form.getByRole("button", { name: "Add task" }));
    expect(await form.findByText("Finish the date, or clear it.")).toBeTruthy();
    expect(server.writes()).toEqual([]);
  });

  it("sends nothing half typed, says so, and keeps the parts still there", async () => {
    await openCake(WIDE);
    await toMonth(field("Due"));
    await userEvent.keyboard("{Backspace}");
    expect(field("Due").value).toBe("");
    await userEvent.click(field("Task"));
    expect(await screen.findByText("Finish the date, or clear it.")).toBeTruthy();
    expect(server.writes()).toEqual([]);
    await toMonth(field("Due"));
    await userEvent.keyboard("03");
    expect(field("Due").value).toBe("2098-03-20");
    await userEvent.click(field("Task"));
    await waitFor(() => expect(patches()).toEqual([{ dueAt: "2098-03-20" }]));
    expect(screen.queryByText("Finish the date, or clear it.")).toBeNull();
  });

  it("is cleared with Clear date, which hands focus to the field", async () => {
    await openCake(WIDE);
    await userEvent.click(screen.getByRole("button", { name: "Clear date" }));
    await waitFor(() => expect(patches()).toEqual([{ dueAt: null }]));
    expect(focusedName()).toBe("Due");
    expect(screen.queryByRole("button", { name: "Clear date" })).toBeNull();
  });

  it("keeps the row in its place under it, and moves it into its month as it is closed", async () => {
    await openCake(NARROW);
    await toMonth(field("Due"));
    await userEvent.keyboard("03");
    await userEvent.click(field("Task"));
    await waitFor(() => expect(patches()).toEqual([{ dueAt: "2098-03-20" }]));
    await twoFrames();
    expect(inList("2098-06")).toEqual(["Order the cake"]);
    expect(focusedName()).toBe("Task");
    await userEvent.click(row("Order the cake"));
    expect(inList("2098-03")).toEqual(["Order the cake"]);
    expect(document.activeElement).toBe(row("Order the cake"));
    expect(screen.queryByRole("button", { name: /^June 2098/ })).toBeNull();
  });
});

describe.each([
  ["from beside the list to under the row", WIDE, NARROW],
  ["from under the row to beside the list", NARROW, WIDE],
] as const)("the page changing width, %s", (_, from, to) => {
  const start = async () => {
    await show(from);
    await userEvent.click(month("June 2098"));
    await userEvent.click(row("Order the cake"));
  };
  const cross = async () => {
    await resize(to);
    expect(row("Order the cake").closest("li")!.contains(field("Due"))).toBe(to === NARROW);
  };

  it("sends no date in hand, and the whole one once the field is left", async () => {
    await start();
    await toMonth(field("Due"));
    await userEvent.keyboard("03");
    await cross();
    expect(server.writes()).toEqual([]);
    expect(focusedName()).toBe("Due");
    expect(field("Due").value).toBe("2098-03-20");
    await userEvent.click(field("Task"));
    await waitFor(() => expect(patches()).toEqual([{ dueAt: "2098-03-20" }]));
  });

  it("sends no title in hand, and the whole one once the field is left", async () => {
    await start();
    await userEvent.click(field("Task"));
    await userEvent.keyboard(" soon");
    await cross();
    expect(server.writes()).toEqual([]);
    expect(focusedName()).toBe("Task");
    const typed = field("Task").value;
    expect(typed).toContain(" soon");
    await userEvent.click(field("Notes"));
    await waitFor(() => expect(patches()).toEqual([{ title: typed }]));
  });

  it("sends no note in hand, and keeps the place in it", async () => {
    await start();
    await userEvent.click(field("Notes"));
    await userEvent.keyboard("Three tiers");
    field("Notes").setSelectionRange(5, 5);
    await cross();
    expect(server.writes()).toEqual([]);
    expect(focusedName()).toBe("Notes");
    expect([field("Notes").value, field("Notes").selectionStart]).toEqual(["Three tiers", 5]);
    await userEvent.click(field("Task"));
    await waitFor(() => expect(patches()).toEqual([{ notes: "Three tiers" }]));
  });
});

describe("a month folded over a task", () => {
  it("opens over one given a date in it, once another row is opened", async () => {
    await show(NARROW);
    await userEvent.click(month("June 2098"));
    await userEvent.click(row("Order the cake"));
    await toMonth(field("Due"));
    await userEvent.keyboard("03");
    await userEvent.click(field("Task"));
    await waitFor(() => expect(patches()).toEqual([{ dueAt: "2098-03-20" }]));
    await userEvent.click(row("Book the band"));
    expect(month("March 2098").getAttribute("aria-expanded")).toBe("true");
    expect(inList("2098-03")).toEqual(["Order the cake"]);
  });

  it("opens over one that Undo brings back, with the focus on its row", async () => {
    await show(WIDE);
    await userEvent.click(month("June 2098"));
    await userEvent.click(row("Order the cake"));
    await userEvent.click(month("June 2098"));
    await resize(NARROW);
    screen.getByRole("button", { name: "Delete task" }).focus();
    await userEvent.keyboard("{Enter}");
    const undo = await screen.findByRole("button", { name: "Undo deleting “Order the cake”" });
    await waitFor(() => expect(document.activeElement).toBe(undo));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(inList("2098-06")).toEqual(["Order the cake"]));
    expect(month("June 2098").getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(row("Order the cake")));
  });
});

describe("the months in the side column", () => {
  const side = () => within(screen.getByRole("complementary"));

  it("lead to a month far down the list, and open it there", async () => {
    server.state.tasks.push(
      ...Array.from({ length: 30 }, (_, i) =>
        taskRow({ id: `more_${i}`, title: `Late task ${i}`, dueAt: day(-4 - i) }),
      ),
    );
    await show(WIDE);
    await page.viewport(WIDE, 600);
    await twoFrames();
    expect(month("June 2098").getBoundingClientRect().top).toBeGreaterThan(600);
    await userEvent.click(side().getByRole("button", { name: /^June 2098/ }));
    await twoFrames();
    const at = month("June 2098").getBoundingClientRect();
    expect(at.top).toBeGreaterThanOrEqual(0);
    expect(at.bottom).toBeLessThanOrEqual(600);
    expect(inList("2098-06")).toEqual(["Order the cake"]);
    expect(document.activeElement).toBe(month("June 2098"));
  });

  it.each(["light", "dark", "forced colours"])(
    "draw a done, a late and an open task apart, in %s",
    async (theme) => {
      const forced = theme === "forced colours";
      if (forced) await commands.emulateMedia({ forcedColors: "active" });
      else document.documentElement.dataset.theme = theme;
      server.state.tasks = [
        taskRow({ id: "late", title: "Book the band", dueAt: day(-1) }),
        taskRow({ id: "open", title: "Order the cake", dueAt: day(0) }),
        taskRow({ id: "done", title: "First done", dueAt: day(0), status: "done", completedAt: 3 }),
      ];
      await show(WIDE);
      const squares = [
        ...screen.getByRole("complementary").querySelectorAll("li [aria-hidden=true] > span"),
      ].map((square) => {
        const { backgroundColor, borderTopColor, borderTopWidth } = getComputedStyle(square);
        const ground = backdrop(square.parentElement!);
        expect(contrastRatio(over(borderTopColor, ground), ground)!).toBeGreaterThanOrEqual(3);
        return `${over(backgroundColor, ground)} in ${borderTopWidth} ${borderTopColor}`;
      });
      expect(squares).toHaveLength(3);
      expect([...new Set(squares)]).toEqual(squares);
    },
  );
});

describe("a month closed round the open task", () => {
  it("is open again under the row once the side column goes", async () => {
    await show(WIDE);
    await userEvent.click(month("June 2098"));
    await userEvent.click(row("Order the cake"));
    await userEvent.click(month("June 2098"));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Order the cake" })).toBeNull(),
    );
    await resize(NARROW);
    expect(row("Order the cake").closest("li")!.contains(field("Task"))).toBe(true);
  });
});

describe("a row's box", () => {
  it.each([390, 900])(
    "is ticked by a press beside it, and opens nothing, at %ipx",
    async (width) => {
      await show(width);
      const box = tick("Book the band").getBoundingClientRect();
      const target = tick("Book the band").closest("label")!.getBoundingClientRect();
      expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(40);
      for (const [x, y] of [
        [box.left - 10, box.top - 10],
        [box.right + 8, box.bottom + 10],
      ] as const) {
        expect(document.elementFromPoint(x, y)?.closest("label")).toBe(
          tick("Book the band").closest("label"),
        );
      }
      await userEvent.click(tick("Book the band").closest("label")!, { position: { x: 5, y: 26 } });
      await waitFor(() => expect(tick("Book the band").checked).toBe(true));
      expect(row("Book the band").getAttribute("aria-expanded")).toBe("false");
    },
  );
});

describe("a closed month", () => {
  it("cuts a right-to-left title at its end, not its start", async () => {
    const title = "احجز قاعة الزفاف الكبيرة في وسط المدينة قبل نهاية الصيف واسأل عن موقف السيارات";
    server.state.tasks[2]!.title = title;
    await show(390);
    const words = within(month("June 2098")).getByText(title);
    expect(words.scrollWidth).toBeGreaterThan(words.clientWidth);
    const first = document.createRange();
    first.setStart(words.firstChild!, 0);
    first.setEnd(words.firstChild!, 4);
    const at = first.getBoundingClientRect();
    const box = words.getBoundingClientRect();
    expect(at.left).toBeGreaterThanOrEqual(box.left);
    expect(at.right).toBeLessThanOrEqual(box.right + 1);
  });
});

describe("a checklist with no tasks", () => {
  it.each(
    [390, 1280].flatMap((width) => ["light", "dark"].map((theme) => [width, theme] as const)),
  )("reaches its actions in the order they are drawn, at %ipx, %s", async (width, theme) => {
    document.documentElement.dataset.theme = theme;
    server.state.tasks = [];
    await show(width, true, "Add task");
    const add = screen.getByRole("button", { name: "Add task" });
    const offer = screen.getByRole("button", { name: "Preview the starter checklist" });
    expect(add.getBoundingClientRect().bottom).toBeLessThan(offer.getBoundingClientRect().top);
    add.focus();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(offer);
    offer.blur();
    expectReadable(screen.getByTestId("panel"));
    await page.screenshot({
      path: `../../../../e2e-artifacts/cire-host/checklist/empty-${width}-${theme}.png`,
    });
  });
});

describe("the page at every width", () => {
  it("stands Later beside Overdue from 80rem of panel", async () => {
    await show(1279);
    const tops = () =>
      ["Overdue", "Later"].map(
        (name) => screen.getByRole("heading", { name }).getBoundingClientRect().top,
      );
    const [late, later] = tops();
    expect(later!).toBeGreaterThan(late! + 40);
    await resize(1280);
    const [lateNow, laterNow] = tops();
    expect(Math.abs(laterNow! - lateNow!)).toBeLessThanOrEqual(1);
  });

  it.each([288, 350, 382, 560, 767, 768, 895, 1080, 1280, 1600])(
    "fits %ipx with the longest names, and scrolls nothing sideways",
    async (width) => {
      server.state.tasks[0] = taskRow({
        id: "late",
        title: LONG,
        dueAt: day(-400),
        notes: `${LONG} @[whost_max] and @[whost_long] both know`,
        assigneeHostIds: PEOPLE.map((person) => person.hostId),
        runAt: "2099-06-19T10:30:00+10:00",
        runTimezone: "Australia/Sydney",
        eventId: "evt_1",
      });
      server.state.tasks[1]!.title = "Book the band";
      server.state.viewerHostId = "whost_max";
      await show(width);
      await userEvent.click(month("June 2098"));
      await userEvent.click(row(LONG));
      await waitFor(() => expect(pickerButton("Who")?.textContent).toContain("and Unbroken"));
      await twoFrames();
      await Promise.all(document.getAnimations().map((a) => a.finished));
      const panel = screen.getByTestId("panel");
      expect(panel.scrollWidth).toBeLessThanOrEqual(width);
      const spill = [
        ...panel.querySelectorAll("li, input, select, textarea, button, h3, p, legend, aside"),
      ]
        .filter((el) => el.checkVisibility() && !el.closest("[aria-hidden=true], .sr-only"))
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.left < -1 || box.right > width + 1 || el.scrollWidth > el.clientWidth + 1;
        })
        .map((el) => el.outerHTML.slice(0, 120));
      expect(spill).toEqual([]);
      const heads = ["Overdue", "Next 30 days"].map(
        (name) => screen.getByRole("heading", { name }).getBoundingClientRect().top,
      );
      expect(heads[0]!).toBeLessThan(heads[1]!);
      expect(heads[0]!).toBeLessThan(width < 768 ? 260 : 400);
    },
  );
});

describe("two people of one long name", () => {
  it.each([288, 390, 1280])("shows each one's handle whole at %ipx", async (width) => {
    const name = PEOPLE[0]!.displayName!;
    const handles = ["maximiliana_okonkwo_the_first1", "maximiliana_okonkwo_the_first2"];
    server.state.hosts = handles.map((handle, i) =>
      seat(name, { hostId: `whost_${i}`, handle, role: i === 0 ? "editor" : "helper" }),
    );
    server.state.tasks[0]!.assigneeHostIds = ["whost_1"];
    await show(width);
    await userEvent.click(row("Book the band"));
    await waitFor(() => expect(pickerButton("Who")).toBeTruthy());
    await userEvent.click(pickerButton("Who")!);
    const people = await screen.findByRole("listbox");
    for (const [i, handle] of handles.entries()) {
      const option = within(people).getAllByRole("option")[i]!;
      expect(option.textContent).toContain(`@${handle}`);
      expect(option.scrollWidth).toBeLessThanOrEqual(option.clientWidth + 1);
      expect(option.getBoundingClientRect().right).toBeLessThanOrEqual(width);
      expect(option.scrollHeight).toBeLessThanOrEqual(option.clientHeight + 1);
    }
    expectReadable(people);
    await page.screenshot({
      path: `../../../../e2e-artifacts/cire-host/checklist/one-name-people-${width}.png`,
    });
    await userEvent.keyboard("{Escape}");
    expectReadable(screen.getByTestId("panel"));
    const [starter, add] = ["Starter checklist", "Add task"].map((label) =>
      screen.getByRole("button", { name: label }).getBoundingClientRect(),
    );
    expect(starter!.top).toBe(add!.top);
    const edge = (el: Element) => getComputedStyle(el).borderTopColor;
    expect(edge(screen.getByRole("button", { name: /^Set a time/ }))).toBe(edge(field("Due")));
    await page.screenshot({
      path: `../../../../e2e-artifacts/cire-host/checklist/one-name-${width}.png`,
    });

    await userEvent.click(pickerButton("Whose tasks")!);
    await userEvent.click(await screen.findByRole("option", { name: new RegExp(handles[1]!) }));
    await userEvent.click(screen.getByRole("button", { name: "Add task", expanded: false }));
    const goesTo = await screen.findByText(/^Goes to/);
    expect(goesTo).toHaveTextContent(`Goes to ${name} @${handles[1]} (helper)`);
    expectReadable(goesTo.closest("form")!);
    expect(screen.getByTestId("panel").scrollWidth).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `../../../../e2e-artifacts/cire-host/checklist/one-name-add-${width}.png`,
    });
  });
});

describe("the page, pictured", () => {
  it.each(
    [390, 1280, 1600].flatMap((width) =>
      (["light", "dark"] as const).flatMap((theme) =>
        ["at rest", "with a task open"].map((state) => [width, theme, state] as const),
      ),
    ),
  )("%ipx, %s, %s", async (width, theme, state) => {
    document.documentElement.dataset.theme = theme;
    server.state.tasks[0]!.assigneeHostIds = ["whost_max", "whost_sam"];
    server.state.tasks[0]!.notes = "Two sets, and the first dance. @[whost_sam] has their number.";
    server.state.viewerHostId = "whost_max";
    await show(width);
    if (state === "with a task open") await userEvent.click(row("Book the band"));
    await waitFor(() => expect(pickerButton("Whose tasks")).toBeTruthy());
    await userEvent.hover(screen.getByRole("heading", { name: "Overdue" }));
    await twoFrames();
    await Promise.all(document.getAnimations().map((a) => a.finished));
    expectReadable(screen.getByTestId("panel"));
    await page.screenshot({
      path: `../../../../e2e-artifacts/cire-host/checklist/${width}-${theme}-${state.replaceAll(" ", "-")}.png`,
    });
  });
});
