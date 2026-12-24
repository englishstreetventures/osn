import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import ChecklistView from "../../src/components/ChecklistView";
import { __resetHostsCache, type HostSeat } from "../../src/lib/hosts-store";
import { TasksChangedContext } from "../../src/lib/tasks-changed";
import {
  __resetTasksCache,
  peekCachedTasks,
  readTaskList,
  setCachedTasks,
  type TaskRow,
} from "../../src/lib/tasks-store";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

const noAnimations = document.createElement("style");
noAnimations.textContent = "* { animation-name: none; }";
document.head.append(noAnimations);

const row = (over: Partial<TaskRow> = {}): TaskRow => ({
  id: "a",
  weddingId: "wed_1",
  title: "Book venue",
  notes: null,
  timeframeBucket: "12m",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
  ...over,
});

const ANA: HostSeat = {
  hostId: "whost_ana",
  osnProfileId: "usr_ana",
  handle: "ana",
  displayName: "Ana Okafor",
  role: "owner",
};
const SAM: HostSeat = {
  hostId: "whost_sam",
  osnProfileId: "usr_sam",
  handle: "sam",
  displayName: "Sam Lee",
  role: "editor",
};
const JO: HostSeat = { hostId: "whost_jo", osnProfileId: "usr_jo", handle: "jo", role: "helper" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const hostsAnswer = () => json({ hosts: [ANA, SAM, JO], total: 3, peopleLimit: null });

type Answer = (init?: RequestInit) => Response | Promise<Response>;

function api(routes: { hosts?: Answer; tasks?: Answer; patch?: Answer } = {}) {
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = new URL(url, "https://api.test").pathname;
    if (init?.method === "PATCH" && path.endsWith("/tasks/a")) {
      if (routes.patch) return routes.patch(init);
      const stored = peekCachedTasks("wed_1")!.find((t) => t.id === "a")!;
      return json({ task: { ...stored, ...JSON.parse(String(init.body)) } });
    }
    if (path.endsWith("/hosts")) return (routes.hosts ?? hostsAnswer)(init);
    if (/\/(settings|events)$/.test(path)) return json({}, 500);
    if (path.endsWith("/tasks") && routes.tasks) return routes.tasks(init);
    throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
  });
}

const sent = () =>
  authFetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "PATCH")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>);

function checklist(task: Partial<TaskRow> = {}, canEdit = true) {
  setCachedTasks("wed_1", readTaskList("wed_1", { tasks: [row(task)], viewerHostId: "whost_ana" }));
  const [changed, setChanged] = createSignal(0);
  render(() => (
    <TasksChangedContext value={changed}>
      <ChecklistView weddingId="wed_1" canEdit={canEdit} />
    </TasksChangedContext>
  ));
  return { tasksChanged: () => setChanged((n) => n + 1) };
}

const rowButton = () => screen.getByRole("button", { name: /^Book/ });
const box = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
const said = () => screen.getByRole("textbox", { name: "Notes" }).parentElement!.textContent;

async function open() {
  await screen.findByRole("button", { name: /^Book/ });
  fireEvent.click(rowButton());
  const field = await box();
  await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
  field.focus();
  return field;
}

function type(field: HTMLTextAreaElement, words: string) {
  const at = field.selectionStart;
  const text = field.value;
  field.value = text.slice(0, at) + words + text.slice(field.selectionEnd);
  field.setSelectionRange(at + words.length, at + words.length);
  fireEvent.input(field);
  flush();
}

function caretToEnd(field: HTMLTextAreaElement) {
  field.setSelectionRange(field.value.length, field.value.length);
  fireEvent.click(field);
  flush();
}

const people = () => screen.queryByRole("listbox", { name: "Co-hosts" });
const listed = () =>
  within(people()!)
    .getAllByRole("option")
    .map((el) => el.querySelector("[data-name]")?.textContent);
const leave = (field: HTMLTextAreaElement) => field.blur();

beforeEach(() => {
  __resetWeddingScope();
  __resetTasksCache();
  __resetHostsCache();
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
});

describe("picking a co-host", () => {
  it("saves the person picked with the keys as their seat, and names them under the field", async () => {
    api();
    checklist();
    const field = await open();
    type(field, "Keys are with @");
    expect(listed()).toEqual(["Ana Okafor", "Sam Lee", "@jo"]);
    expect(field.getAttribute("aria-controls")).toBe(people()!.id);
    type(field, "s");
    expect(listed()).toEqual(["Sam Lee"]);
    const lit = field.getAttribute("aria-activedescendant");
    expect(within(people()!).getByRole("option").id).toBe(lit);

    fireEvent.keyDown(field, { key: "Enter" });
    flush();
    expect(field.value).toBe("Keys are with @sam ");
    expect(field.selectionStart).toBe(field.value.length);
    expect(people()).toBeNull();
    expect(said()).toContain("Mentions Sam Lee");

    leave(field);
    await waitFor(() => expect(sent()).toEqual([{ notes: "Keys are with @[whost_sam]" }]));
    expect(rowButton().closest("li")!.textContent).toContain("Keys are with Sam Lee");
  });

  it("picks nobody on the keys that build a character while the list is open", async () => {
    api();
    checklist();
    const field = await open();
    type(field, "@s");
    const lit = field.getAttribute("aria-activedescendant");
    expect(lit).not.toBeNull();
    for (const key of ["Enter", "ArrowDown", "ArrowUp"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        isComposing: true,
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(event);
      flush();
      expect(event.defaultPrevented, `${key} left to the composition`).toBe(false);
    }
    expect(field.value).toBe("@s");
    expect(field.getAttribute("aria-activedescendant")).toBe(lit);
    expect(people()).not.toBeNull();
  });
});

describe("the list by the keys and the caret", () => {
  it("lists the reader first, and marks them under the field", async () => {
    api({ hosts: () => json({ hosts: [SAM, ANA, JO], total: 3, peopleLimit: null }) });
    checklist();
    const field = await open();
    type(field, "@");
    expect(listed()).toEqual(["Ana Okafor", "Sam Lee", "@jo"]);
    type(field, "ana");
    fireEvent.keyDown(field, { key: "Enter" });
    flush();
    expect(said()).toContain("Mentions Ana Okafor (you).");
  });

  it("goes to the last person on an ArrowUp, then up one at a time", async () => {
    api();
    checklist();
    const field = await open();
    type(field, "@");
    const lit = () =>
      document
        .getElementById(field.getAttribute("aria-activedescendant")!)
        ?.querySelector("[data-name]")?.textContent;
    for (const name of ["@jo", "Sam Lee", "Ana Okafor", "@jo"]) {
      fireEvent.keyDown(field, { key: "ArrowUp" });
      flush();
      expect(lit()).toBe(name);
    }
  });

  it("follows a caret moved with no typing, to an @ and away from it", async () => {
    api();
    checklist();
    const field = await open();
    type(field, "@s then");
    expect(people()).toBeNull();
    field.setSelectionRange(2, 2);
    fireEvent.keyUp(field, { key: "ArrowLeft" });
    flush();
    expect(listed()).toEqual(["Sam Lee"]);
    caretToEnd(field);
    expect(people()).toBeNull();
  });
});

describe("a reader who cannot edit", () => {
  it("reads the notes, and is offered no editor", async () => {
    api();
    checklist({ notes: "Ask @[whost_sam]" }, false);
    const li = (await screen.findByText("Sam Lee")).closest("li")!;
    expect(li.textContent).toContain("Ask Sam Lee");
    fireEvent.click(rowButton());
    expect(screen.getByText("Notes", { selector: "dt" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("the seats the draft is named from", () => {
  it("waits for them before it shows a draft, and sends nothing meanwhile", async () => {
    let answer: (res: Response) => void = () => {};
    api({ hosts: () => new Promise<Response>((resolve) => (answer = resolve)) });
    checklist({ notes: "Ask @[whost_sam]" });
    fireEvent.click(await screen.findByRole("button", { name: "Book venue" }));
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).not.toBeNull());
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();

    answer(hostsAnswer());
    expect((await box()).value).toBe("Ask @sam");
    expect(sent()).toEqual([]);
  });

  it("keeps every mention through a save when they cannot be read, and says nobody can be picked", async () => {
    api({ hosts: () => new Response(null, { status: 500 }) });
    checklist({ notes: "Ask @[whost_sam], then @[whost_jo]" });
    const field = await open();
    expect(field.value).toBe("Ask @co-host 1, then @co-host 2");
    expect(screen.getByText(/^Couldn't load your co-hosts/)).toBeTruthy();
    caretToEnd(field);
    type(field, " @s");
    expect(people()).toBeNull();

    leave(field);
    await waitFor(() =>
      expect(sent()).toEqual([{ notes: "Ask @[whost_sam], then @[whost_jo] @s" }]),
    );
  });
});

describe("a row that changes under an open editor", () => {
  it("keeps the editor and its draft when someone else ticks and renames the task", async () => {
    api();
    checklist({ notes: "Call first" });
    const field = await open();
    caretToEnd(field);
    type(field, " thing");

    setCachedTasks("wed_1", [
      row({ notes: "Call first", title: "Book the hall", status: "done", dueAt: "2099-01-02" }),
    ]);
    flush();

    const tick = screen.getByRole<HTMLInputElement>("checkbox", { name: "Book the hall" });
    expect(tick.checked).toBe(true);
    expect(tick.closest("li")!.textContent).toContain("Done");
    expect(field.isConnected).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("Call first thing");
  });

  it("brings the draft back after a re-read that failed took the list away", async () => {
    let reads = 0;
    api({
      tasks: () => {
        reads += 1;
        return reads === 1
          ? new Response(null, { status: 500 })
          : json({ tasks: [row({ notes: "Call first" })], viewerHostId: "whost_ana" });
      },
    });
    const { tasksChanged } = checklist({ notes: "Call first" });
    const field = await open();
    caretToEnd(field);
    type(field, " thing @sa");
    fireEvent.keyDown(field, { key: "Enter" });
    flush();

    tasksChanged();
    await waitFor(() => expect(field.isConnected).toBe(false));
    tasksChanged();
    await screen.findByText("Book venue");

    const again = await open();
    expect(again.value).toBe("Call first thing @sam ");
    leave(again);
    await waitFor(() => expect(sent()).toEqual([{ notes: "Call first thing @[whost_sam]" }]));
  });

  it("sends done for a tick and open for the untick after it", async () => {
    api();
    checklist();
    const tick = await screen.findByRole("checkbox", { name: "Book venue" });
    fireEvent.click(tick);
    await waitFor(() => expect(sent()).toEqual([{ status: "done" }]));
    await waitFor(() => expect(peekCachedTasks("wed_1")![0]!.status).toBe("done"));
    fireEvent.click(tick);
    await waitFor(() => expect(sent()).toEqual([{ status: "done" }, { status: "open" }]));
  });
});

describe("leaving the field", () => {
  it("sends the words, trimmed, and shows them on the row", async () => {
    api();
    checklist();
    const field = await open();
    type(field, "Ring the bell ");
    expect(sent()).toEqual([]);
    leave(field);
    await waitFor(() => expect(sent()).toEqual([{ notes: "Ring the bell" }]));
    expect(rowButton().closest("li")!.textContent).toContain("Ring the bell");
    expect(rowButton().getAttribute("aria-expanded")).toBe("true");
  });

  it("sends nothing when nobody typed, or the words are the stored ones again", async () => {
    api();
    checklist({ notes: "Call first" });
    const field = await open();
    leave(field);
    field.focus();
    caretToEnd(field);
    type(field, "x");
    field.setSelectionRange(field.value.length - 1, field.value.length);
    type(field, "");
    expect(field.value).toBe("Call first");
    leave(field);
    field.focus();
    caretToEnd(field);
    type(field, " thing");
    leave(field);
    await waitFor(() => expect(sent()).toEqual([{ notes: "Call first thing" }]));
  });

  it("keeps words that were refused, there on the next opening", async () => {
    api({
      patch: () => new Response(null, { status: 500 }),
      tasks: () => json({ tasks: [row({ notes: "Call first" })], viewerHostId: "whost_ana" }),
    });
    checklist({ notes: "Call first" });
    const field = await open();
    caretToEnd(field);
    type(field, " thing");
    leave(field);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Couldn't save those changes. Try again.",
    );
    expect(field.value).toBe("Call first thing");
    fireEvent.click(rowButton());
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    const again = await open();
    expect(again.value).toBe("Call first thing");
    api();
    leave(again);
    await waitFor(() =>
      expect(sent()).toEqual([{ notes: "Call first thing" }, { notes: "Call first thing" }]),
    );
  });

  it("closes the list alone on an Escape while it is open", async () => {
    api();
    checklist();
    const field = await open();
    type(field, "@s");
    expect(people()).not.toBeNull();
    fireEvent.keyDown(field, { key: "Escape" });
    flush();
    expect(people()).toBeNull();
    expect(rowButton().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("@s");
  });
});

describe("saving", () => {
  it("lets the list be read again once the save has ended", async () => {
    api({
      tasks: () => json({ tasks: [row({ title: "Book the hall" })], viewerHostId: "whost_ana" }),
    });
    const { tasksChanged } = checklist();
    const field = await open();
    type(field, "Ring the bell");
    leave(field);
    await waitFor(() => expect(sent()).toHaveLength(1));
    tasksChanged();
    expect(await screen.findByRole("checkbox", { name: "Book the hall" })).toBeTruthy();
  });

  it("sends one save when the field is left twice while it is out", async () => {
    let answer: (res: Response) => void = () => {};
    api({ patch: () => new Promise<Response>((resolve) => (answer = resolve)) });
    checklist();
    const field = await open();
    type(field, "Ring the bell");
    leave(field);
    field.focus();
    leave(field);
    expect(sent()).toHaveLength(1);
    answer(json({ task: row({ notes: "Ring the bell" }) }));
    await waitFor(() => expect(peekCachedTasks("wed_1")![0]!.notes).toBe("Ring the bell"));
    expect(sent()).toHaveLength(1);
  });

  it.each<[string, Answer]>([
    ["is refused as signed out", () => new Response(null, { status: 401 })],
    ["finds the session expired", () => Promise.reject(new Error("AuthExpiredError"))],
  ])("goes to sign in when the save %s", async (_, patch) => {
    api({ patch });
    checklist();
    const field = await open();
    type(field, "Ring the bell");
    leave(field);
    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stores no notes when they are emptied", async () => {
    api();
    checklist({ notes: "Call first" });
    const field = await open();
    field.setSelectionRange(0, field.value.length);
    type(field, " ");
    leave(field);
    await waitFor(() => expect(sent()).toEqual([{ notes: null }]));
  });

  it("saves notes of exactly 2000 characters", async () => {
    api();
    checklist();
    const field = await open();
    type(field, "x".repeat(2000));
    leave(field);
    await waitFor(() => expect(sent()).toEqual([{ notes: "x".repeat(2000) }]));
  });

  it("refuses notes whose stored form is over 2000 characters, though the field shows fewer", async () => {
    const seat = "whost_1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
    api();
    checklist({ notes: `${"x".repeat(1950)} @[${seat}]` });
    const field = await open();
    caretToEnd(field);
    type(field, " and then");
    expect(field.value.length).toBeLessThan(2000);
    leave(field);
    expect((await screen.findByRole("alert")).textContent).toMatch(/too long/);
    expect(sent()).toEqual([]);
    expect(field.isConnected).toBe(true);
  });
});
