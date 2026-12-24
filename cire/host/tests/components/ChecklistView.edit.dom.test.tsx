import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ChecklistView from "../../src/components/ChecklistView";
import { TasksChangedContext } from "../../src/lib/tasks-changed";
import { __resetTasksCache, setCachedTasks, type TaskRow } from "../../src/lib/tasks-store";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const redirectToLogin = vi.fn();
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => redirectToLogin(),
}));

const TASK: TaskRow = {
  id: "tsk_1",
  weddingId: "wed_1",
  title: "Book the venue",
  notes: null,
  timeframeBucket: "12m",
  dueAt: "2098-06-20",
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
};

let stored: TaskRow;
let refuse: number | null;

const patches = () =>
  authFetch.mock.calls
    .filter(([, init]) => init?.method === "PATCH")
    .map(([url, init]) => [new URL(url).pathname, JSON.parse(init.body)]);
const PATH = "/api/organiser/weddings/wed_1/tasks/tsk_1";
const taskReads = () =>
  authFetch.mock.calls.filter(([url, init]) => !init?.method && String(url).endsWith("/tasks"));

beforeEach(() => {
  __resetTasksCache();
  stored = { ...TASK };
  refuse = null;
  redirectToLogin.mockReset();
  authFetch.mockReset();
  authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "PATCH") return Response.json({ tasks: [stored] });
    if (refuse) return new Response("{}", { status: refuse });
    stored = { ...stored, ...JSON.parse(String(init.body)) };
    return Response.json({ task: stored });
  });
});

afterEach(cleanup);

const mount = (task: Partial<TaskRow> = {}, canEdit = true) => {
  stored = { ...TASK, ...task };
  setCachedTasks("wed_1", [stored]);
  const [changed, setChanged] = createSignal(0);
  render(() => (
    <TasksChangedContext value={changed}>
      <ChecklistView weddingId="wed_1" canEdit={canEdit} />
    </TasksChangedContext>
  ));
  return { tasksChanged: () => setChanged((n) => n + 1) };
};
const editButton = () => screen.getByRole("button", { name: /^Edit / });
const theForm = () => screen.getByRole("form", { name: /^Edit / });
const formOpen = () => screen.queryByRole("form", { name: /^Edit / }) !== null;
const title = () => within(theForm()).getByLabelText<HTMLInputElement>("Task");
const due = () => within(theForm()).getByLabelText<HTMLInputElement>(/^due/i);
const type = (input: HTMLInputElement, value: string) =>
  fireEvent.input(input, { target: { value } });
const save = () => fireEvent.click(within(theForm()).getByRole("button", { name: "Save" }));
const closed = () => waitFor(() => expect(formOpen()).toBe(false));

describe("editing a task", () => {
  it("offers no viewer an edit", () => {
    mount({}, false);
    expect(screen.getByText("Book the venue")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /edit/i })).not.toBeInTheDocument();
  });

  it("sends a new title alone, and shows it without reading the list again", async () => {
    mount();
    expect(editButton()).toHaveAccessibleName(/^Edit Book the venue\s*· due 2098-06-20$/);
    fireEvent.click(editButton());
    expect(title()).toHaveValue("Book the venue");
    type(title(), "  Book the boathouse ");
    save();
    await closed();
    expect(patches()).toEqual([[PATH, { title: "Book the boathouse" }]]);
    expect(screen.getByText("Book the boathouse")).toBeInTheDocument();
    expect(taskReads()).toEqual([]);
    expect(editButton()).toHaveFocus();
  });

  it("sends a new due date alone, and shows it", async () => {
    mount();
    fireEvent.click(editButton());
    expect(due()).toHaveValue("2098-06-20");
    type(due(), "2098-03-01");
    save();
    await closed();
    expect(patches()).toEqual([[PATH, { dueAt: "2098-03-01" }]]);
    expect(editButton()).toHaveTextContent("due 2098-03-01");
  });

  it("sends null for a cleared date", async () => {
    mount();
    fireEvent.click(editButton());
    fireEvent.click(within(theForm()).getByRole("button", { name: "Clear date" }));
    expect(due()).toHaveValue("");
    expect(due()).toHaveFocus();
    save();
    await closed();
    expect(patches()).toEqual([[PATH, { dueAt: null }]]);
    expect(editButton()).not.toHaveTextContent("due");
  });

  it("opens a task with no date on an empty date", () => {
    mount({ dueAt: null });
    fireEvent.click(editButton());
    expect(due()).toHaveValue("");
    expect(within(theForm()).queryByRole("button", { name: "Clear date" })).not.toBeInTheDocument();
  });

  it("sends nothing when nothing changed", async () => {
    mount();
    fireEvent.click(editButton());
    type(title(), "Book the venue ");
    save();
    await closed();
    expect(patches()).toEqual([]);
  });

  it("refuses a blank title, and the row keeps its own", async () => {
    mount();
    fireEvent.click(editButton());
    type(title(), "   ");
    save();
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent("A task needs a title.");
    expect(patches()).toEqual([]);
    expect(editButton()).toHaveTextContent("Book the venue");
  });

  it("refuses a title past what cire-api takes", async () => {
    mount();
    fireEvent.click(editButton());
    type(title(), "t".repeat(202));
    save();
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent(
      "That title is 2 characters too long.",
    );
    expect(patches()).toEqual([]);
  });

  it("keeps the form and its words when the save is refused", async () => {
    mount();
    refuse = 500;
    fireEvent.click(editButton());
    type(title(), "Book the boathouse");
    save();
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent(
      "Couldn't save those changes. Try again.",
    );
    expect(title()).toHaveValue("Book the boathouse");
    expect(editButton()).toHaveTextContent("Book the venue");
  });

  it("goes to sign in when the session has ended", async () => {
    mount();
    refuse = 401;
    fireEvent.click(editButton());
    type(title(), "Book the boathouse");
    save();
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    expect(within(theForm()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps an open form when the list is read again under it", async () => {
    const live = mount();
    fireEvent.click(editButton());
    type(title(), "Book the boathouse");
    stored = { ...stored, dueAt: "2098-05-05" };
    live.tasksChanged();
    await waitFor(() => expect(editButton()).toHaveTextContent("due 2098-05-05"));
    expect(title()).toHaveValue("Book the boathouse");
    save();
    await closed();
    expect(patches()).toEqual([[PATH, { title: "Book the boathouse" }]]);
  });
});
