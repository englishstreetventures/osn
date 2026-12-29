import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { PanelShell } from "../test-support/panel-shell";

let server: ReturnType<typeof createChecklistServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

const NOON = isoToEpochMilliseconds("2026-12-24T12:00:00");
const ROSA = seat("Rosa", { role: "owner" });
const SAM = seat("Sam");
const JO = seat("Jo");

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  server = createChecklistServer([
    taskRow({
      id: "late",
      title: "Book the band",
      dueAt: "2026-12-04",
      assigneeHostIds: [SAM.hostId],
    }),
    taskRow({ id: "soon", title: "Order the cake", dueAt: "2026-12-30" }),
    taskRow({ id: "begun", title: "Write the guest list", timeframeBucket: "12m" }),
    taskRow({
      id: "march",
      title: "Post the invitations",
      dueAt: "2027-03-08",
      assigneeHostIds: [ROSA.hostId],
    }),
    taskRow({ id: "seating", title: "Draw the seating", timeframeBucket: "2w" }),
    taskRow({ id: "done", title: "Choose a month", status: "done", completedAt: 5 }),
  ]);
  server.state.hosts = [ROSA, SAM, JO];
  server.state.viewerHostId = ROSA.hostId;
  server.state.settings.weddingMonth = "2027-06";
  server.state.events = [eventRow("evt_1", "Ceremony", "2027-06-19T14:00:00+10:00")];
  vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: NOON });
});

afterEach(() => {
  vi.useRealTimers();
  resetToasts();
  cleanup();
  document.body.replaceChildren();
});

const WIDE = 1100;
const NARROW = 382;
let signal: () => void;

async function show(over: { width?: number; canEdit?: boolean } = {}, shown = "Order the cake") {
  const [width, setWidth] = createSignal(over.width ?? WIDE);
  const [changed, setChanged] = createSignal(0);
  signal = () => setChanged((n) => n + 1);
  render(() => (
    <TasksChangedContext value={changed}>
      <PanelShell width={width}>
        <ChecklistView
          weddingId={WEDDING}
          canEdit={over.canEdit ?? true}
          canManage={over.canEdit ?? true}
        />
      </PanelShell>
    </TasksChangedContext>
  ));
  await screen.findByRole("button", { name: shown });
  return setWidth;
}

const row = (title: string) => screen.getByRole("button", { name: title });
const gone = (title: string) => screen.queryByRole("button", { name: title }) === null;
const tick = (title: string) => screen.getByRole<HTMLInputElement>("checkbox", { name: title });
const month = (name: string) =>
  screen
    .getAllByRole("button", { name: new RegExp(`^${name}`) })
    .find((button) => !button.closest("aside"))!;
const side = () => within(screen.getByRole("complementary"));
const field = (name: string | RegExp) => screen.getByLabelText<HTMLInputElement>(name);
const press = (el: HTMLElement) => {
  el.focus();
  fireEvent.click(el, { detail: 0 });
};
const tap = (el: HTMLElement) => {
  el.focus();
  fireEvent.click(el, { detail: 1 });
};
const type = (el: HTMLInputElement, value: string) => {
  el.focus();
  fireEvent.input(el, { target: { value } });
};
const leave = (el: HTMLInputElement) => {
  fireEvent.change(el);
  el.blur();
};
const inList = (list: string) =>
  within(screen.getByTestId(`tasks-${list}`))
    .getAllByRole("checkbox")
    .map((box) => box.getAttribute("aria-label"));
const opened = (title: string) => row(title).getAttribute("aria-expanded");
const whose = (name: string) => screen.getByRole("radio", { name: new RegExp(`^${name}, `) });
const choices = () =>
  screen.queryAllByRole("radio").map((radio) => radio.getAttribute("aria-label"));
const who = (name: string) =>
  within(screen.getByRole("group", { name: "Who" })).getByRole("button", {
    name: new RegExp(`^${name}`),
  });
const left = (name: string) =>
  Number(
    /\d+/.exec(screen.getByRole("heading", { name, level: 3 }).parentElement!.textContent)![0],
  );
const lastToast = () => toasts().at(-1);
const writes = () => server.writes().map(([request]) => request);

describe("the groups", () => {
  it("are overdue, the next 30 days, no date yet, then a closed row for each month and what is done", async () => {
    await show();
    expect(inList("late")).toEqual(["Book the band"]);
    expect(inList("soon")).toEqual(["Order the cake"]);
    expect(inList("undated")).toEqual(["Write the guest list"]);
    expect(
      ["March", "June", "Done"].map((name) => month(name).getAttribute("aria-expanded")),
    ).toEqual(["false", "false", "false"]);
    expect(gone("Post the invitations")).toBe(true);
    press(month("March"));
    expect(inList("2027-03")).toEqual(["Post the invitations"]);
    expect(month("March")).toHaveFocus();
    press(month("March"));
    await waitFor(() => expect(gone("Post the invitations")).toBe(true));
  });

  it("say how late a task is, and when the others fall due", async () => {
    await show();
    press(month("June"));
    const line = (title: string) => row(title).closest("li")!.textContent;
    expect(line("Book the band")).toContain("20 days late");
    expect(line("Order the cake")).toContain("30 Dec");
    expect(line("Draw the seating")).toContain("No date");
  });

  it("wait for the wedding's day while a task has no date to go by", async () => {
    let land!: () => void;
    server.answer((request) =>
      request.path === "/events"
        ? new Promise<Response>((done) => (land = () => done(Response.json(server.state.events))))
        : undefined,
    );
    const shown = show();
    await waitFor(() => expect(server.sent.some((s) => s.path === "/settings")).toBe(true));
    await new Promise((done) => setTimeout(done, 0));
    expect(gone("Order the cake")).toBe(true);
    land();
    await shown;
    expect(inList("undated")).toEqual(["Write the guest list"]);
  });

  it("wait for the wedding's own month too", async () => {
    let land!: () => void;
    server.answer((request) =>
      request.path === "/settings"
        ? new Promise<Response>(
            (done) => (land = () => done(Response.json({ wedding: server.state.settings }))),
          )
        : undefined,
    );
    const shown = show();
    await waitFor(() => expect(server.sent.some((s) => s.path === "/events")).toBe(true));
    await new Promise((done) => setTimeout(done, 20));
    expect(gone("Order the cake")).toBe(true);
    land();
    await shown;
    expect(inList("undated")).toEqual(["Write the guest list"]);
  });

  it("move a task to Overdue as midnight passes its day", async () => {
    server.state.tasks[1]!.dueAt = "2026-12-24";
    vi.setSystemTime(isoToEpochMilliseconds("2026-12-24T23:59:00"));
    const timers = vi.spyOn(window, "setTimeout");
    await show();
    expect(inList("soon")).toEqual(["Order the cake"]);
    const midnight = timers.mock.calls.find(([, wait]) => wait === 65_000)![0] as () => void;
    timers.mockRestore();
    vi.setSystemTime(isoToEpochMilliseconds("2026-12-25T00:00:05"));
    midnight();
    flush();
    expect(inList("late")).toEqual(["Book the band", "Order the cake"]);
    expect(row("Order the cake").closest("li")).toHaveTextContent("1 day late");
  });

  it("take every undated task as having no date where the events cannot be read", async () => {
    server.answer((request) =>
      request.path === "/events" ? Response.json({}, { status: 500 }) : undefined,
    );
    await show();
    expect(inList("undated")).toEqual(["Write the guest list", "Draw the seating"]);
  });
});

describe("ticking a task", () => {
  it("strikes it where it stands, takes its late mark and its count, and moves it to Done next time", async () => {
    await show();
    expect(left("Overdue")).toBe(1);
    press(tick("Book the band"));
    expect(inList("late")).toEqual(["Book the band"]);
    expect(row("Book the band")).toHaveClass("line-through");
    expect(row("Book the band").closest("li")!.textContent).not.toContain("late");
    expect(left("Overdue")).toBe(0);
    await waitFor(() => expect(server.state.tasks[0]!.status).toBe("done"));
    expect(tick("Book the band")).toHaveFocus();
    cleanup();
    await show();
    expect(screen.queryByTestId("tasks-late")).toBeNull();
    press(month("Done"));
    expect(inList("done")).toEqual(["Book the band", "Choose a month"]);
  });

  it("puts it back and says so when it is refused", async () => {
    await show();
    server.answer((request) =>
      request.method === "PATCH" ? Response.json({}, { status: 500 }) : undefined,
    );
    press(tick("Book the band"));
    expect(tick("Book the band").checked).toBe(true);
    await waitFor(() => expect(tick("Book the band").checked).toBe(false));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't update that task.");
    expect(tick("Book the band")).toHaveFocus();
  });
});

describe("opening a task", () => {
  it("shows it beside the list: a pointer's focus stays on the row, a key's goes to the heading", async () => {
    await show();
    tap(row("Order the cake"));
    expect(row("Order the cake")).toHaveFocus();
    expect(side().getByRole("heading", { name: "Order the cake" })).toBeVisible();
    press(row("Book the band"));
    expect(side().getByRole("heading", { name: "Book the band" })).toHaveFocus();
    expect([opened("Order the cake"), opened("Book the band")]).toEqual(["false", "true"]);
    press(side().getByRole("button", { name: "Close" }));
    expect(row("Book the band")).toHaveFocus();
    expect(side().getByRole("heading", { name: "The run to the wedding" })).toBeVisible();
  });

  it("shows it under its row where there is no side column", async () => {
    await show({ width: NARROW });
    press(row("Order the cake"));
    expect(row("Order the cake").closest("li")).toContainElement(field("Notes"));
    expect(row("Order the cake")).toHaveFocus();
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("closes when a co-host deletes it, and hands focus to the list's heading", async () => {
    await show();
    tap(row("Order the cake"));
    field("Task").focus();
    server.state.tasks = server.state.tasks.filter((task) => task.id !== "soon");
    signal();
    await waitFor(() => expect(gone("Order the cake")).toBe(true));
    expect(screen.queryByLabelText("Task")).toBeNull();
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H3"));
  });

  it("closes with its month under its row, and sends the note in hand", async () => {
    await show({ width: NARROW }, "Order the cake");
    press(month("March"));
    tap(row("Post the invitations"));
    type(field("Notes"), "Ask Mum for addresses");
    press(month("March"));
    expect(month("March")).toHaveFocus();
    expect(screen.queryByLabelText("Notes")).toBeNull();
    await waitFor(() =>
      expect(server.writes()).toEqual([["PATCH /tasks/march", { notes: "Ask Mum for addresses" }]]),
    );
    press(month("March"));
    expect(opened("Post the invitations")).toBe("false");
  });

  it("stays open beside the list when its month is closed", async () => {
    await show();
    press(month("March"));
    tap(row("Post the invitations"));
    press(month("March"));
    expect(side().getByRole("heading", { name: "Post the invitations" })).toBeVisible();
  });
});

describe("whose tasks", () => {
  it("offers everyone, the reader, each person who holds a task and nobody, with what each has left", async () => {
    await show();
    await screen.findByRole("radio", { name: /^Sam/ });
    expect(choices()).toEqual([
      "Everyone, 5 to do",
      "Mine, 1 to do",
      "Sam, 1 to do",
      "Nobody yet, 3 to do",
    ]);
  });

  it("is not asked while nobody holds a task", async () => {
    for (const task of server.state.tasks) task.assigneeHostIds = [];
    await show();
    expect(choices()).toEqual([]);
  });

  it("leaves only the tasks a person holds", async () => {
    await show();
    fireEvent.click(await screen.findByRole("radio", { name: /^Sam/ }));
    expect(inList("late")).toEqual(["Book the band"]);
    expect(gone("Order the cake")).toBe(true);
    expect(screen.queryByTestId("tasks-undated")).toBeNull();
    fireEvent.click(whose("Mine"));
    expect(screen.queryByTestId("tasks-late")).toBeNull();
    press(month("March"));
    expect(inList("2027-03")).toEqual(["Post the invitations"]);
    fireEvent.click(whose("Nobody yet"));
    expect(inList("soon")).toEqual(["Order the cake"]);
  });

  it("closes the open task when it is not theirs, and keeps it when it is", async () => {
    await show();
    await screen.findByRole("radio", { name: /^Sam/ });
    tap(row("Book the band"));
    fireEvent.click(whose("Sam"));
    expect(opened("Book the band")).toBe("true");
    fireEvent.click(whose("Mine"));
    expect(side().getByRole("heading", { name: "The run to the wedding" })).toBeVisible();
  });

  it("keeps a task taken off the person until the choice changes, and never traps the reader", async () => {
    server.state.tasks[3]!.assigneeHostIds = [];
    await show({ width: NARROW });
    fireEvent.click(await screen.findByRole("radio", { name: /^Sam/ }));
    tap(row("Book the band"));
    press(who("Sam"));
    expect(who("Sam")).toHaveFocus();
    expect(who("Sam")).toHaveAttribute("aria-pressed", "false");
    press(row("Book the band"));
    expect(row("Book the band")).toHaveFocus();
    expect(whose("Sam")).toHaveAttribute("aria-label", "Sam, 0 to do");
    fireEvent.click(whose("Everyone"));
    expect(inList("late")).toEqual(["Book the band"]);
    expect(choices()).toEqual([]);
  });

  it("keeps a task a co-host takes off the person until the choice changes", async () => {
    await show();
    fireEvent.click(await screen.findByRole("radio", { name: /^Sam/ }));
    tap(row("Book the band"));
    server.state.tasks[0]!.assigneeHostIds = [];
    signal();
    await waitFor(() => expect(whose("Sam")).toHaveAttribute("aria-label", "Sam, 0 to do"));
    expect(inList("late")).toEqual(["Book the band"]);
    expect(opened("Book the band")).toBe("true");
    fireEvent.click(whose("Mine"));
    expect(screen.queryByTestId("tasks-late")).toBeNull();
  });

  it("goes back to everyone when the person leaves the wedding", async () => {
    await show();
    fireEvent.click(await screen.findByRole("radio", { name: /^Sam/ }));
    server.state.hosts = [ROSA, JO];
    server.state.tasks[0]!.assigneeHostIds = [];
    const { setFreshHosts } = await import("../../src/lib/hosts-store");
    setFreshHosts(WEDDING, server.state.hosts);
    flush();
    expect(whose("Everyone")).toHaveAttribute("aria-checked", "true");
    expect(inList("soon")).toEqual(["Order the cake"]);
  });
});

describe("adding a task", () => {
  const form = () => within(screen.getByRole("form", { name: "Add a task" }));
  const openForm = () => press(screen.getByRole("button", { name: "Add task", expanded: false }));
  const submit = () => fireEvent.submit(screen.getByRole("form", { name: "Add a task" }));

  it("puts it in the group for its date and opens it", async () => {
    await show();
    openForm();
    expect(form().getByLabelText("Task")).toHaveFocus();
    type(form().getByLabelText<HTMLInputElement>("Task"), "Hire the marquee");
    type(form().getByLabelText<HTMLInputElement>(/^Due/), "2027-02-10");
    submit();
    await waitFor(() => expect(inList("2027-02")).toEqual(["Hire the marquee"]));
    expect(side().getByRole("heading", { name: "Hire the marquee" })).toHaveFocus();
    expect(server.writes()).toEqual([
      ["POST /tasks", { title: "Hire the marquee", timeframeBucket: "6m", dueAt: "2027-02-10" }],
    ]);
  });

  it("never files a dated task under the day itself, which would list it on the run sheet", async () => {
    await show();
    openForm();
    type(form().getByLabelText<HTMLInputElement>("Task"), "Post the thank-you cards");
    type(form().getByLabelText<HTMLInputElement>(/^Due/), "2027-07-30");
    submit();
    await waitFor(() => expect(inList("2027-07")).toEqual(["Post the thank-you cards"]));
    expect(server.writes()[0]![1]).toMatchObject({ timeframeBucket: "week_of" });
  });

  it("takes a rough time in place of a date", async () => {
    await show();
    openForm();
    type(form().getByLabelText<HTMLInputElement>("Task"), "Ring the caterer");
    fireEvent.change(form().getByLabelText("Or roughly"), { target: { value: "1m" } });
    submit();
    await waitFor(() => expect(inList("2027-05")).toEqual(["Ring the caterer"]));
    expect(server.writes()[0]![1]).toEqual({
      title: "Ring the caterer",
      timeframeBucket: "1m",
      dueAt: null,
    });
  });

  it("puts the person filtered to on it", async () => {
    await show();
    fireEvent.click(await screen.findByRole("radio", { name: /^Sam/ }));
    openForm();
    type(form().getByLabelText<HTMLInputElement>("Task"), "Hire the marquee");
    submit();
    await waitFor(() =>
      expect(writes()).toEqual(["POST /tasks", `PUT /tasks/tsk_new_1/assignees/${SAM.hostId}`]),
    );
    expect(whose("Sam")).toHaveAttribute("aria-label", "Sam, 2 to do");
    expect(opened("Hire the marquee")).toBe("true");
  });

  it("puts nobody on it under Nobody yet", async () => {
    await show();
    fireEvent.click(await screen.findByRole("radio", { name: "Nobody yet, 3 to do" }));
    openForm();
    type(form().getByLabelText<HTMLInputElement>("Task"), "Hire the marquee");
    submit();
    await waitFor(() =>
      expect(whose("Nobody yet")).toHaveAttribute("aria-label", "Nobody yet, 4 to do"),
    );
    await new Promise((done) => setTimeout(done, 0));
    expect(writes()).toEqual(["POST /tasks"]);
  });

  it("keeps the task open and listed when that person is refused", async () => {
    await show();
    fireEvent.click(await screen.findByRole("radio", { name: /^Sam/ }));
    server.answer((request) =>
      request.method === "PUT" ? Response.json({}, { status: 500 }) : undefined,
    );
    openForm();
    type(form().getByLabelText<HTMLInputElement>("Task"), "Hire the marquee");
    submit();
    await waitFor(() => expect(lastToast()?.message).toBe("Couldn't change who holds that task."));
    await waitFor(() => expect(whose("Sam")).toHaveAttribute("aria-label", "Sam, 1 to do"));
    expect(opened("Hire the marquee")).toBe("true");
  });

  it("keeps the words and says why when it is refused, or has no name", async () => {
    await show();
    openForm();
    submit();
    expect(form().getByText("Say what there is to do.")).toBeVisible();
    server.answer((request) =>
      request.method === "POST" ? Response.json({}, { status: 500 }) : undefined,
    );
    type(form().getByLabelText<HTMLInputElement>("Task"), "Hire the marquee");
    submit();
    expect(await form().findByText("Couldn't add that task.")).toBeVisible();
    expect(form().getByLabelText("Task")).toHaveValue("Hire the marquee");
  });

  it("is refused with a year nobody means, and keeps what was typed", async () => {
    await show();
    openForm();
    type(form().getByLabelText<HTMLInputElement>("Task"), "Hire the marquee");
    type(form().getByLabelText<HTMLInputElement>(/^Due/), "0026-01-01");
    submit();
    expect(form().getByText("Check the year.")).toBeVisible();
    expect(form().getByLabelText("Task")).toHaveValue("Hire the marquee");
    expect(form().getByLabelText(/^Due/)).toHaveValue("0026-01-01");
    expect(server.writes()).toEqual([]);
  });

  describe("while the last one is still being added", () => {
    let land: () => void;
    const send = async () => {
      server.answer((request) =>
        request.method === "POST"
          ? (new Promise((done) => (land = () => done(undefined))) as never)
          : undefined,
      );
      await show();
      openForm();
      type(form().getByLabelText<HTMLInputElement>("Task"), "Hire the marquee");
      type(form().getByLabelText<HTMLInputElement>(/^Due/), "2026-12-31");
      submit();
    };

    it("sends it once, however often it is asked for", async () => {
      await send();
      submit();
      land();
      await waitFor(() => expect(inList("soon")).toEqual(["Order the cake", "Hire the marquee"]));
      expect(writes()).toEqual(["POST /tasks"]);
    });

    it("leaves the task opened since then open", async () => {
      await send();
      tap(row("Order the cake"));
      land();
      await waitFor(() => expect(inList("soon")).toEqual(["Order the cake", "Hire the marquee"]));
      expect(opened("Order the cake")).toBe("true");
      expect(opened("Hire the marquee")).toBe("false");
    });
  });

  it("hands focus back to its button when closed", async () => {
    await show();
    openForm();
    press(side().getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: "Add task" })).toHaveFocus();
  });
});

describe("a task's fields", () => {
  it("send a new title and a new date alone, and move the row at once", async () => {
    await show();
    tap(row("Order the cake"));
    type(field("Task"), "Order the cake and its stand");
    leave(field("Task"));
    expect(row("Order the cake and its stand")).toBeVisible();
    type(field("Due"), "2027-04-02");
    leave(field("Due"));
    expect(inList("2027-04")).toEqual(["Order the cake and its stand"]);
    await waitFor(() =>
      expect(server.writes()).toEqual([
        ["PATCH /tasks/soon", { title: "Order the cake and its stand" }],
        ["PATCH /tasks/soon", { dueAt: "2027-04-02" }],
      ]),
    );
  });

  it("put the row back when a date is refused, and keep it in the field with the reason", async () => {
    await show();
    tap(row("Order the cake"));
    server.answer((request) =>
      request.method === "PATCH" ? Response.json({}, { status: 500 }) : undefined,
    );
    type(field("Due"), "2027-04-02");
    leave(field("Due"));
    expect(await screen.findByText("Couldn't save those changes. Try again.")).toBeVisible();
    expect(inList("soon")).toEqual(["Order the cake"]);
    expect(field("Due")).toHaveValue("2027-04-02");
  });

  it("send nothing for a date the server moved while nobody typed", async () => {
    await show();
    tap(row("Order the cake"));
    field("Due").focus();
    server.state.tasks[1]!.dueAt = "2027-01-05";
    signal();
    await waitFor(() => expect(field("Due")).toHaveValue("2027-01-05"));
    field("Due").blur();
    server.state.tasks[1]!.title = "Order both cakes";
    signal();
    await waitFor(() => expect(field("Task")).toHaveValue("Order both cakes"));
    expect(server.writes()).toEqual([]);
  });

  it("keep what is typed while the list is read again under them, and send it", async () => {
    await show();
    tap(row("Order the cake"));
    type(field("Task"), "Order the big cake");
    type(field("Notes"), "Three tiers");
    server.state.tasks[1]!.title = "Order a cake";
    server.state.tasks[1]!.notes = "Two tiers";
    signal();
    await waitFor(() => expect(row("Order a cake")).toBeVisible());
    expect([field("Task").value, field("Notes").value]).toEqual([
      "Order the big cake",
      "Three tiers",
    ]);
    leave(field("Task"));
    await waitFor(() =>
      expect(server.writes()).toEqual([["PATCH /tasks/soon", { title: "Order the big cake" }]]),
    );
  });

  it("refuse a year nobody means", async () => {
    await show();
    tap(row("Order the cake"));
    type(field("Due"), "0002-08-01");
    leave(field("Due"));
    expect(screen.getByText("Check the year.")).toBeVisible();
    expect(server.writes()).toEqual([]);
  });

  it("refuse a year too far ahead", async () => {
    await show();
    tap(row("Order the cake"));
    type(field("Due"), "2200-01-01");
    leave(field("Due"));
    expect(screen.getByText("Check the year.")).toBeVisible();
    expect(server.writes()).toEqual([]);
  });
});

describe("the run to the wedding", () => {
  const months = () =>
    side()
      .getAllByRole("listitem")
      .map((item) => item.textContent);

  it("counts what is left in each month, and leads to the tasks", async () => {
    await show();
    expect(side().getByText("1 of 6 tasks done")).toBeVisible();
    expect(months()).toEqual(["December3 to do", "March1 to do", "JuneCeremony, 19 Jun1 to do"]);
    press(side().getByRole("button", { name: /^March/ }));
    expect(inList("2027-03")).toEqual(["Post the invitations"]);
    expect(month("March")).toHaveFocus();
    press(side().getByRole("button", { name: /^December/ }));
    expect(screen.getByRole("heading", { name: "Overdue" })).toHaveFocus();
  });

  it("agrees with a month's own line, which drops a task as it is ticked", async () => {
    await show();
    expect(month("March")).toHaveAccessibleName(/ 1 to do$/);
    press(month("March"));
    press(tick("Post the invitations"));
    expect(month("March")).toHaveAccessibleName(/ 0 to do$/);
    expect(inList("2027-03")).toEqual(["Post the invitations"]);
    expect(month("Done")).toHaveAccessibleName(/ 1 done$/);
    expect(months()).toContain("March0 to do");
  });

  it("offers no press for a month with nothing in the list", async () => {
    server.state.tasks = server.state.tasks.filter((task) => task.id !== "seating");
    await show();
    expect(side().getByText(/^Ceremony/)).toBeVisible();
    expect(side().queryByRole("button", { name: /^June/ })).toBeNull();
  });

  it("is not shown where there is no side column", async () => {
    await show({ width: NARROW });
    expect(screen.queryByRole("heading", { name: "The run to the wedding" })).toBeNull();
  });
});

describe("a viewer", () => {
  it("sees every task and what is in it, and nothing that writes", async () => {
    server.state.tasks[1]!.notes = "Three tiers, @[whost_sam] to taste";
    await show({ canEdit: false });
    press(month("June"));
    press(month("Done"));
    tap(row("Order the cake"));
    await waitFor(() =>
      expect(side().getByText("Sam", { selector: "[data-mention]" })).toBeVisible(),
    );
    expect(document.querySelectorAll("input, select, textarea")).toHaveLength(0);
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Book the band",
      "Order the cake",
      "Write the guest list",
      expect.stringMatching(/^March/),
      expect.stringMatching(/^June/),
      "Draw the seating",
      expect.stringMatching(/^Done/),
      "Choose a month",
      "Close",
    ]);
  });
});
