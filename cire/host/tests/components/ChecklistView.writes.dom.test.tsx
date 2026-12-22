import { resetToasts, toasts } from "@shared/toast";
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

afterEach(() => {
  cleanup();
  resetToasts();
});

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

describe("a task's writes", () => {
  it("sends a tick made while a title is being saved after it, and keeps it on screen", async () => {
    const answers: ((res: Response) => void)[] = [];
    mount();
    fireEvent.click(editButton());
    type(title(), "Book the boathouse");
    authFetch.mockImplementation(() => new Promise<Response>((resolve) => answers.push(resolve)));
    save();
    await waitFor(() => expect(answers).toHaveLength(1));
    fireEvent.click(screen.getByRole("checkbox"));
    expect(patches()).toEqual([[PATH, { title: "Book the boathouse" }]]);
    const row = { ...TASK, title: "Book the boathouse" };
    answers[0]!(Response.json({ task: row }));
    await waitFor(() => expect(answers).toHaveLength(2));
    await closed();
    expect(screen.getByRole("checkbox")).toBeChecked();
    answers[1]!(Response.json({ task: { ...row, status: "done", completedAt: 2 } }));
    await waitFor(() => expect(patches()[1]).toEqual([PATH, { status: "done" }]));
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(screen.getByText("Book the boathouse")).toBeInTheDocument();
  });

  it("closes on a second press of its title, and sends nothing", async () => {
    mount();
    fireEvent.click(editButton());
    type(title(), "Book the boathouse");
    fireEvent.click(editButton());
    await closed();
    expect(editButton()).toHaveAttribute("aria-expanded", "false");
    expect(patches()).toEqual([]);
  });

  it("does not send a title nobody touched, whatever spaces it was stored with", async () => {
    mount({ title: " Book the venue " });
    fireEvent.click(editButton());
    type(due(), "2098-03-01");
    save();
    await closed();
    expect(patches()).toEqual([[PATH, { dueAt: "2098-03-01" }]]);
  });

  it("changes no other task", async () => {
    mount();
    setCachedTasks("wed_1", [
      TASK,
      { ...TASK, id: "tsk_2", title: "Order the cake", sortOrder: 1 },
    ]);
    await screen.findByText("Order the cake");
    fireEvent.click(screen.getByRole("button", { name: /^Edit Book the venue/ }));
    type(title(), "Book the boathouse");
    save();
    expect(await screen.findByText("Book the boathouse")).toBeInTheDocument();
    expect(screen.getByText("Order the cake")).toBeInTheDocument();
  });

  it("keeps the form and its words when a save gets no answer", async () => {
    mount();
    fireEvent.click(editButton());
    type(title(), "Book the boathouse");
    authFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    save();
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent(
      "Couldn't save those changes. Try again.",
    );
    expect(title()).toHaveValue("Book the boathouse");
  });

  it("says a co-host removed the task when its save answers 404", async () => {
    mount();
    refuse = 404;
    fireEvent.click(editButton());
    type(title(), "Book the boathouse");
    save();
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent(
      "Someone else on the wedding removed this task.",
    );
  });

  it("brings an open edit back with its task, the words kept", async () => {
    mount();
    fireEvent.click(editButton());
    type(title(), "Book the boathouse");
    fireEvent.click(screen.getByRole("button", { name: /^Delete / }), { detail: 1 });
    await waitFor(() => expect(screen.queryByText("Book the venue")).not.toBeInTheDocument());
    toasts()[0]!.action!.onClick();
    await screen.findByText("Book the venue");
    expect(title()).toHaveValue("Book the boathouse");
  });
});
