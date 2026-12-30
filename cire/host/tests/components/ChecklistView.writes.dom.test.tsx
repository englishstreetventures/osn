import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { TasksChangedContext } from "../../src/lib/tasks-changed";
import { __resetTasksCache, peekCachedTasks, type TaskRow } from "../../src/lib/tasks-store";
import { createChecklistServer, taskRow, WEDDING } from "../test-support/checklist-server";
import { chosenDay, dateButton, pickDay } from "../test-support/date-picker";

let server: ReturnType<typeof createChecklistServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

const redirectToLogin = vi.fn();
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => redirectToLogin(),
}));

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  redirectToLogin.mockReset();
  vi.useFakeTimers({
    toFake: ["Date", "Temporal"],
    now: isoToEpochMilliseconds("2098-06-01T12:00:00"),
  });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  resetToasts();
});

const row = (name: string) => screen.getByRole("button", { name });
const tick = (name: string) => screen.getByRole("checkbox", { name });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string, value: string) => fireEvent.input(field(name), { target: { value } });
const leave = (name: string) => fireEvent.change(field(name));
const write = (name: string, value: string) => {
  type(name, value);
  leave(name);
};
const patches = () => server.writes().map(([, body]) => body);
const refuse = (status: number) =>
  server.answer(({ method }) => (method === "GET" ? undefined : new Response("{}", { status })));

async function open(over: Partial<TaskRow> = {}, more: TaskRow[] = []) {
  const task = taskRow({ dueAt: "2098-06-20", ...over });
  server = createChecklistServer([task, ...more]);
  const [changed, setChanged] = createSignal(0);
  render(() => (
    <TasksChangedContext value={changed}>
      <ChecklistView weddingId={WEDDING} canEdit={true} />
    </TasksChangedContext>
  ));
  fireEvent.click(await screen.findByRole("button", { name: task.title.trim() }));
  return { tasksChanged: () => setChanged((n) => n + 1) };
}

describe("a task's title", () => {
  it("goes alone, trimmed, and shows without the list being read again", async () => {
    await open();
    expect(field("Task")).toHaveValue("Book the venue");
    write("Task", "  Book the boathouse ");
    await waitFor(() => expect(patches()).toEqual([{ title: "Book the boathouse" }]));
    expect(row("Book the boathouse")).toBeInTheDocument();
    await waitFor(() => expect(field("Task")).toHaveValue("Book the boathouse"));
    expect(server.sent.filter(({ path }) => path === "/tasks")).toHaveLength(1);
  });

  it("goes on Enter, which adds no line to it, and a pasted line break becomes a space", async () => {
    await open();
    type("Task", "Book the\n  boathouse");
    expect(fireEvent.keyDown(field("Task"), { key: "Enter" })).toBe(false);
    await waitFor(() => expect(patches()).toEqual([{ title: "Book the boathouse" }]));
  });

  it("is not sent when it is the one stored, or nobody touched it, spaces and all", async () => {
    await open({ title: " Book the venue " });
    write("Task", " Book the venue ");
    pickDay(dateButton("Due"), "2098-06-25");
    await waitFor(() => expect(patches()).toEqual([{ dueAt: "2098-06-25" }]));
  });

  it("is refused blank, and the row keeps its own", async () => {
    await open();
    write("Task", "   ");
    expect(await screen.findByRole("alert")).toHaveTextContent("A task needs a title.");
    expect(patches()).toEqual([]);
    expect(row("Book the venue")).toBeInTheDocument();
  });

  it("is refused past what cire-api takes", async () => {
    await open();
    write("Task", "t".repeat(202));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That title is 2 characters too long.",
    );
    expect(patches()).toEqual([]);
  });

  it("changes no other task", async () => {
    await open({}, [taskRow({ id: "tsk_2", title: "Order the cake", dueAt: "2098-06-21" })]);
    write("Task", "Book the boathouse");
    await waitFor(() => expect(row("Book the boathouse")).toBeInTheDocument());
    expect(row("Order the cake")).toBeInTheDocument();
  });
});

describe("a task's date", () => {
  it("goes alone, and shows on the row", async () => {
    await open();
    expect(chosenDay(dateButton("Due"))).toBe("2098-06-20");
    pickDay(dateButton("Due"), "2098-06-12");
    await waitFor(() => expect(patches()).toEqual([{ dueAt: "2098-06-12" }]));
    await waitFor(() => expect(row("Book the venue").closest("li")).toHaveTextContent(/12 June?/));
  });

  it("goes as null when it is cleared, and has nothing to clear after", async () => {
    await open();
    pickDay(dateButton("Due"), null);
    await waitFor(() => expect(patches()).toEqual([{ dueAt: null }]));
    expect(chosenDay(dateButton("Due"))).toBeNull();
    expect(dateButton("Due")).toHaveFocus();
    fireEvent.click(dateButton("Due"));
    expect(screen.queryByRole("button", { name: "Clear date" })).not.toBeInTheDocument();
    expect(row("Book the venue").closest("li")).toHaveTextContent("No date");
  });
});

describe("a change that is not saved", () => {
  it.each([
    [500, "Couldn't save those changes. Try again."],
    [404, "Someone else on the wedding removed this task."],
  ])("keeps its words and says why on a %i, and the row goes back", async (status, why) => {
    await open();
    refuse(status);
    write("Task", "Book the boathouse");
    expect(await screen.findByRole("alert")).toHaveTextContent(why);
    expect(field("Task")).toHaveValue("Book the boathouse");
    expect(row("Book the venue")).toBeInTheDocument();
  });

  it("keeps its words when no answer comes", async () => {
    await open();
    server.answer(({ method }) =>
      method === "GET" ? undefined : Promise.reject(new TypeError("Failed to fetch")),
    );
    write("Task", "Book the boathouse");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't save those changes. Try again.",
    );
    expect(field("Task")).toHaveValue("Book the boathouse");
  });

  it("goes to sign in when the session has ended, and says nothing", async () => {
    await open();
    refuse(401);
    write("Task", "Book the boathouse");
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("goes to sign in from a tick too", async () => {
    await open();
    refuse(401);
    fireEvent.click(tick("Book the venue"));
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("goes to sign in from an add too", async () => {
    await open();
    refuse(401);
    fireEvent.click(screen.getByRole("button", { name: "Add task", expanded: false }));
    const form = screen.getByRole("form", { name: "Add a task" });
    fireEvent.input(within(form).getByLabelText("Task"), { target: { value: "Hire the marquee" } });
    fireEvent.submit(form);
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("two writes at once", () => {
  const hold = () => {
    const waiting: ((answer?: Response) => void)[] = [];
    server.answer(({ method }) =>
      method === "GET"
        ? undefined
        : (new Promise((resolve) => waiting.push(resolve as () => void)) as never),
    );
    return waiting;
  };

  it("sends a tick after a time still being saved, whose answer does not undo it", async () => {
    await open({ runAt: "2098-06-20T14:30:00+10:00", runTimezone: "Australia/Sydney" });
    const waiting = hold();
    fireEvent.click(screen.getByRole("button", { name: /time for Book the venue/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Clear time" }));
    await waitFor(() => expect(waiting).toHaveLength(1));
    fireEvent.click(tick("Book the venue"));
    await new Promise((done) => setTimeout(done, 0));
    expect(patches()).toEqual([{ runTime: null }]);
    waiting[0]!();
    await waitFor(() => expect(patches()).toEqual([{ runTime: null }, { status: "done" }]));
    expect(tick("Book the venue")).toBeChecked();
    waiting[1]!();
  });

  it("keeps the later of two titles on the row when the first is refused", async () => {
    await open();
    const waiting = hold();
    write("Task", "Book the boathouse");
    await waitFor(() => expect(waiting).toHaveLength(1));
    write("Task", "Book the barn");
    expect(row("Book the barn")).toBeInTheDocument();
    waiting[0]!(new Response("{}", { status: 500 }));
    await waitFor(() => expect(waiting).toHaveLength(2));
    expect(row("Book the barn")).toBeInTheDocument();
    waiting[1]!();
    await waitFor(() => expect(server.state.tasks[0]!.title).toBe("Book the barn"));
    expect(row("Book the barn")).toBeInTheDocument();
  });

  it("sends a tick made while a title is being saved after it, and keeps it on screen", async () => {
    await open();
    const waiting: (() => void)[] = [];
    server.answer(({ method }) =>
      method === "GET"
        ? undefined
        : (new Promise((resolve) => waiting.push(() => resolve(undefined))) as never),
    );
    write("Task", "Book the boathouse");
    await waitFor(() => expect(waiting).toHaveLength(1));
    fireEvent.click(tick("Book the boathouse"));
    expect(patches()).toEqual([{ title: "Book the boathouse" }]);
    waiting[0]!();
    await waitFor(() => expect(waiting).toHaveLength(2));
    expect(tick("Book the boathouse")).toBeChecked();
    waiting[1]!();
    await waitFor(() =>
      expect(peekCachedTasks(WEDDING)![0]!.completedAt).toBe(server.state.tasks[0]!.completedAt),
    );
    expect(server.state.tasks[0]!.status).toBe("done");
    expect(patches()).toEqual([{ title: "Book the boathouse" }, { status: "done" }]);
    expect(tick("Book the boathouse")).toBeChecked();
  });

  it("keeps a title in hand when the list is read again under it, and sends it alone", async () => {
    const live = await open();
    type("Task", "Book the boathouse");
    server.state.tasks[0]!.dueAt = "2098-06-25";
    live.tasksChanged();
    await waitFor(() => expect(chosenDay(dateButton("Due"))).toBe("2098-06-25"));
    expect(field("Task")).toHaveValue("Book the boathouse");
    leave("Task");
    await waitFor(() => expect(patches()).toEqual([{ title: "Book the boathouse" }]));
  });

  it("shows a date a co-host moves, and leaving it sends nothing", async () => {
    const live = await open();
    dateButton("Due").focus();
    server.state.tasks[0]!.dueAt = "2098-06-25";
    live.tasksChanged();
    await waitFor(() => expect(chosenDay(dateButton("Due"))).toBe("2098-06-25"));
    dateButton("Due").blur();
    write("Task", "Book the boathouse");
    await waitFor(() => expect(patches()).toEqual([{ title: "Book the boathouse" }]));
  });

  it("brings a task back from Undo with the title it had just been given", async () => {
    await open();
    write("Task", "Book the boathouse");
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }), { detail: 1 });
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Book/ })).toBeNull());
    toasts()[0]!.action!.onClick();
    expect(await screen.findByRole("button", { name: "Book the boathouse" })).toBeInTheDocument();
  });

  it("keeps each row's element when a title or a tick changes on it", async () => {
    const live = await open({}, [
      taskRow({ id: "tsk_2", title: "Order the cake", dueAt: "2098-06-21" }),
    ]);
    const [venue, cake] = [tick("Book the venue"), tick("Order the cake")];
    server.state.tasks[1]!.title = "Order the wedding cake";
    live.tasksChanged();
    expect(await screen.findByRole("checkbox", { name: "Order the wedding cake" })).toBe(cake);
    fireEvent.click(cake);
    await waitFor(() => expect(server.state.tasks[1]!.status).toBe("done"));
    expect(tick("Order the wedding cake")).toBe(cake);
    expect(tick("Book the venue")).toBe(venue);
  });
});
