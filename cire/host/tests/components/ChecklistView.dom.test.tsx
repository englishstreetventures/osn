import { resetToasts, toast } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { MembersChangedContext } from "../../src/lib/members-changed";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { TasksChangedContext } from "../../src/lib/tasks-changed";
import { __resetTasksCache, setCachedTasks, type TaskRow } from "../../src/lib/tasks-store";
import { taskRow } from "../test-support/checklist-server";
import { dateButton } from "../test-support/date-picker";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) =>
      /\/(settings|events)$/.test(url) && !eventsAnswer
        ? Promise.resolve(new Response("{}", { status: 500 }))
        : authFetch(url, init),
  }),
}));
let eventsAnswer = false;

const addTask = (title: string) => {
  fireEvent.click(screen.getByRole("button", { name: "Add task", expanded: false }));
  const form = screen.getByRole("form", { name: "Add a task" });
  fireEvent.input(within(form).getByLabelText("Task"), { target: { value: title } });
  fireEvent.submit(form);
};
const openTask = async (title: string) =>
  fireEvent.click(await screen.findByRole("button", { name: title }));
const deleteTask = async (title: string) => {
  await openTask(title);
  fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
};

const row = (over: Partial<TaskRow>) => taskRow({ title: "Book venue", ...over });

afterEach(() => {
  resetToasts();
  cleanup();
});

beforeEach(() => {
  __resetTasksCache();
  __resetEventsCache();
  __resetSettingsCache();
  eventsAnswer = false;
  authFetch.mockReset();
});

describe("ChecklistView", () => {
  it("hides all write controls for a viewer (read-only)", async () => {
    setCachedTasks("wed_1", [row({ id: "a" })]);
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);
    await screen.findByText("Book venue");
    expect(screen.queryByRole("button", { name: /add task/i })).not.toBeInTheDocument();
  });

  it("says once that there are no tasks, and heads no group", async () => {
    setCachedTasks("wed_1", []);
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    expect(await screen.findByText("No tasks yet")).toBeInTheDocument();
    expect(screen.getByText(/^Press Add task to add one/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Next 30 days" })).toBeNull();
  });

  it("tells a viewer of an empty checklist who adds tasks", async () => {
    setCachedTasks("wed_1", []);
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);
    expect(await screen.findByText("No tasks yet")).toBeInTheDocument();
    expect(screen.getByText(/owners and editors add its planning tasks/)).toBeInTheDocument();
    expect(screen.queryByText(/^Press Add task to add one/)).toBeNull();
  });

  it("checks a task off (PATCH status done) and updates the row", async () => {
    setCachedTasks("wed_1", [row({ id: "a", status: "open" })]);
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ task: row({ id: "a", status: "done", completedAt: 2 }) }), {
        status: 200,
      }),
    );
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    const checkbox = await screen.findByRole("checkbox", { name: /book venue/i });
    fireEvent.click(checkbox);
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
    const [, init] = authFetch.mock.calls[0]!;
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ status: "done" });
  });

  it("offers no way to add while the list cannot be read", async () => {
    authFetch.mockResolvedValue(new Response(null, { status: 500 }));
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText(/couldn't load your checklist/i);
    expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
  });

  it("adds a task to a loaded list without reading the list again", async () => {
    setCachedTasks("wed_1", [row({ id: "old", title: "Book venue" })]);
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(JSON.stringify({ task: row({ id: "new", title: "Send invites" }) }), {
            status: 201,
          })
        : new Response("{}", { status: 500 }),
    );
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");

    addTask("Send invites");

    expect(await screen.findByText("Send invites")).toBeInTheDocument();
    expect(screen.getByText("Book venue")).toBeInTheDocument();
    const sent = authFetch.mock.calls.map(
      ([url, init]) => `${init?.method ?? "GET"} ${url.split("/wed_1")[1]}`,
    );
    expect(sent).toEqual(["GET /tasks/templates/starter", "POST /tasks"]);
  });

  it("removes a deleted task before the server answers", async () => {
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue" }),
      row({ id: "b", title: "Send invites", sortOrder: 1 }),
    ]);
    authFetch.mockReturnValueOnce(new Promise(() => {}));
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");

    await deleteTask("Book venue");

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Book venue" })).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Send invites")).toBeInTheDocument();
  });
});

describe("ChecklistView — the open wedding's signals", () => {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  const calls = (suffix: string) =>
    authFetch.mock.calls.filter(([url, init]) => String(url).endsWith(suffix) && !init?.method);

  function renderWithSignals() {
    const [tasksChanged, setTasksChanged] = createSignal(0);
    const [membersChanged, setMembersChanged] = createSignal(0);
    render(() => (
      <MembersChangedContext value={membersChanged}>
        <TasksChangedContext value={tasksChanged}>
          <ChecklistView weddingId="wed_1" canEdit={true} />
        </TasksChangedContext>
      </MembersChangedContext>
    ));
    return {
      tasksChanged: () => setTasksChanged((n) => n + 1),
      membersChanged: () => setMembersChanged((n) => n + 1),
    };
  }

  beforeEach(() => {
    __resetHostsCache();
  });

  it("reads the tasks again on tasks-changed and shows the answer", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    authFetch.mockImplementation(async () =>
      json({ tasks: [row({ id: "a", title: "Book the hall" })], viewerHostId: null }),
    );
    const signals = renderWithSignals();
    await screen.findByText("Book venue");

    signals.tasksChanged();

    expect(await screen.findByText("Book the hall")).toBeInTheDocument();
    expect(calls("/tasks")).toHaveLength(1);
  });

  it("reads once the organiser's own tick has answered, never over it, when its signal lands first", async () => {
    setCachedTasks("wed_1", [row({ id: "a", status: "open" })]);
    let answerTick!: (res: Response) => void;
    let committed = false;
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return new Promise<Response>((resolve) => {
          answerTick = resolve;
        });
      }
      return committed
        ? json({
            tasks: [
              row({ id: "a", status: "done", completedAt: 2 }),
              row({ id: "b", title: "Order flowers", sortOrder: 1 }),
            ],
            viewerHostId: null,
          })
        : json({ tasks: [row({ id: "a", status: "open" })], viewerHostId: null });
    });
    const signals = renderWithSignals();
    const ticked = () =>
      (screen.getByRole("checkbox", { name: /book venue/i }) as HTMLInputElement).checked;
    await screen.findByRole("checkbox", { name: /book venue/i });

    fireEvent.click(screen.getByRole("checkbox", { name: /book venue/i }));
    await waitFor(() => expect(ticked()).toBe(true));
    signals.tasksChanged();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls("/tasks")).toHaveLength(0);
    expect(ticked()).toBe(true);

    committed = true;
    answerTick(json({ task: row({ id: "a", status: "done", completedAt: 2 }) }));

    expect(await screen.findByText("Order flowers")).toBeInTheDocument();
    expect(calls("/tasks")).toHaveLength(1);
    expect(ticked()).toBe(true);
  });

  it("sends one more read, not one per signal, for a burst that lands while a read is out", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    let answerFirst!: (res: Response) => void;
    let reads = 0;
    authFetch.mockImplementation(async () => {
      reads += 1;
      if (reads === 1) {
        return new Promise<Response>((resolve) => {
          answerFirst = resolve;
        });
      }
      return json({ tasks: [row({ id: "a", title: "Book the hall" })], viewerHostId: null });
    });
    const signals = renderWithSignals();
    await screen.findByText("Book venue");

    signals.tasksChanged();
    await waitFor(() => expect(calls("/tasks")).toHaveLength(1));
    signals.tasksChanged();
    signals.tasksChanged();
    signals.tasksChanged();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls("/tasks")).toHaveLength(1);

    answerFirst(json({ tasks: [row({ id: "a", title: "Book a band" })], viewerHostId: null }));

    expect(await screen.findByText("Book the hall")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls("/tasks")).toHaveLength(2);
  });

  it("says the checklist could not refresh when a signal's re-read is refused", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    authFetch.mockImplementation(async () => new Response(null, { status: 500 }));
    const signals = renderWithSignals();
    await screen.findByText("Book venue");

    signals.tasksChanged();

    expect(await screen.findByText("Couldn't refresh your checklist.")).toBeInTheDocument();
  });

  const writes: [string, () => unknown][] = [
    ["a tick", () => fireEvent.click(screen.getByRole("checkbox", { name: /book venue/i }))],
    [
      "a delete",
      async () => {
        await deleteTask("Book venue");
        toast.dismiss();
      },
    ],
    [
      "a new title",
      async () => {
        await openTask("Book venue");
        const title = screen.getByLabelText("Task");
        fireEvent.input(title, { target: { value: "Book the hall" } });
        fireEvent.change(title);
      },
    ],
    ["an add", () => addTask("Send invites")],
  ];
  const twoTasks = () => [
    row({ id: "a", title: "Book venue", sortOrder: 0 }),
    row({ id: "b", title: "Draft guest list", sortOrder: 1 }),
  ];
  const writeCalls = () => authFetch.mock.calls.filter(([, init]) => init?.method);

  it.each(writes)("takes the next re-read once %s has answered", async (_label, write) => {
    setCachedTasks("wed_1", twoTasks());
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method) return json({ task: row({ id: "c", title: "Send invites" }), ok: true });
      return json({ tasks: [row({ id: "z", title: "From the server" })], viewerHostId: null });
    });
    const signals = renderWithSignals();
    await screen.findByText("Book venue");

    await write();
    await waitFor(() => expect(writeCalls()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    signals.tasksChanged();

    expect(await screen.findByText("From the server")).toBeInTheDocument();
  });

  it.each(writes)("puts the server's list back when %s is refused", async (_label, write) => {
    setCachedTasks("wed_1", twoTasks());
    authFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method
        ? new Response(null, { status: 500 })
        : json({ tasks: [row({ id: "z", title: "From the server" })], viewerHostId: null }),
    );
    renderWithSignals();
    await screen.findByText("Book venue");

    await write();

    expect(await screen.findByText("From the server")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls("/tasks")).toHaveLength(1);
  });

  it("reads the seats again on members-changed once a task's details asked for them", async () => {
    setCachedTasks("wed_1", [row({ id: "a" })]);
    authFetch.mockImplementation(async () => json({ hosts: [] }));
    const signals = renderWithSignals();
    await openTask("Book venue");
    await waitFor(() => expect(calls("/hosts")).toHaveLength(1));

    signals.membersChanged();

    await waitFor(() => expect(calls("/hosts")).toHaveLength(2));
  });

  it("reads the seats again on members-changed once it has read them, and not before", async () => {
    setCachedTasks("wed_1", [row({ id: "a" })]);
    authFetch.mockImplementation(async () => json({ hosts: [] }));
    const quiet = renderWithSignals();
    await screen.findByText("Book venue");
    quiet.membersChanged();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls("/hosts")).toHaveLength(0);
    cleanup();

    __resetTasksCache();
    __resetHostsCache();
    setCachedTasks("wed_1", [row({ id: "a", assigneeHostIds: ["whost_sam"] })]);
    const held = renderWithSignals();
    await waitFor(() => expect(calls("/hosts")).toHaveLength(1));
    held.membersChanged();
    await waitFor(() => expect(calls("/hosts")).toHaveLength(2));
  });
});

describe("ChecklistView — a task's time on the run sheet", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("asks for the events again when a time is opened, and says so when they cannot be read", async () => {
    setCachedTasks("wed_1", [row({ id: "a", dueAt: "2098-06-20" })]);
    eventsAnswer = true;
    authFetch.mockResolvedValue(new Response("{}", { status: 500 }));
    const reads = () =>
      authFetch.mock.calls.filter(([url]) => String(url).endsWith("/events")).length;
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^June 2098/ }));
    await openTask("Book venue");
    await waitFor(() => expect(reads()).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: /Set a time for Book venue/ }));
    expect(
      await screen.findByText("Couldn't load the events: set a fixed time."),
    ).toBeInTheDocument();
    expect(reads()).toBe(2);
  });

  it("shows the time it saved in the details and on the row, the button kept", async () => {
    const untimed = {
      runAt: null,
      runTimezone: null,
      eventId: null,
      runOffsetMinutes: null,
      anchored: false,
      eventRemoved: false,
    };
    setCachedTasks("wed_1", [row({ id: "a", timeframeBucket: "day_of", ...untimed })]);
    authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/events")) return ok([]);
      if (init?.method === "PATCH") {
        return ok({
          task: {
            ...row({ id: "a", timeframeBucket: "day_of" }),
            runAt: "2099-06-20T12:00:00+10:00",
            runTimezone: "Australia/Sydney",
            eventId: null,
            runOffsetMinutes: null,
            anchored: false,
            eventRemoved: false,
          },
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await openTask("Book venue");
    const trigger = screen.getByRole("button", { name: /Set a time for Book venue/ });
    fireEvent.click(trigger);
    fireEvent.click(await waitFor(() => dateButton("Date")));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    fireEvent.input(screen.getByLabelText("Time"), { target: { value: "12:00" } });
    fireEvent.change(screen.getByLabelText("Time zone"), {
      target: { value: "Australia/Sydney" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(trigger.textContent).toMatch(/12:00\s?pm/));
    expect(trigger.isConnected).toBe(true);
    expect(screen.getByRole("button", { name: "Book venue" }).closest("li")).toHaveTextContent(
      /No date · runs at 12:00\s?pm/,
    );
  });
});
