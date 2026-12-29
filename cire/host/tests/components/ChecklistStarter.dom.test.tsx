import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetStarterPreview } from "../../src/lib/starter-store";

vi.mock("@shared/rp-auth/solid", async () => {
  const { authFetchMock: starterFetch } = await import("../test-support/mocks");
  return {
    useAuth: () => ({
      authFetch: async (url: string, init?: RequestInit) =>
        /\/(settings|events|hosts)$/.test(url)
          ? new Response("{}", { status: 500 })
          : starterFetch(url, init),
    }),
  };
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
import { scheduleChanged } from "../../src/lib/schedule-changed";
import { setFreshSettings } from "../../src/lib/settings-store";
import {
  __resetTasksCache,
  hasCachedTasks,
  markTasksStale,
  setCachedTasks,
  type TaskRow,
} from "../../src/lib/tasks-store";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../test-support/mocks";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const task = (over: Partial<TaskRow>): TaskRow => ({
  id: "tsk_1",
  weddingId: "wed_1",
  title: "Our own task",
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

interface Item {
  key: string;
  title: string;
  timeframeBucket: string;
  dueAt: string | null;
  state: "new" | "added" | "removed";
}

const PREVIEW_URL = "https://api.test/api/organiser/weddings/wed_1/tasks/templates/starter";

function preview(countsFrom: string | null, items: Item[]) {
  return json({ preview: { templateId: "starter", countsFrom, weddingDate: countsFrom, items } });
}

const BUDGET: Item = {
  key: "agree-budget",
  title: "Agree on an overall budget",
  timeframeBucket: "12m",
  dueAt: null,
  state: "new",
};

function settingsHeld(weddingMonth: string | null) {
  setFreshSettings("wed_1", {
    id: "wed_1",
    slug: "rosa-and-viktor",
    displayName: "Rosa & Viktor",
    weddingMonth,
    weddingDate: weddingMonth && `${weddingMonth}-01`,
    guestCountEstimate: null,
    currency: "AUD",
    budgetTotalMinor: null,
    rsvpDeadline: null,
    rsvpDeadlineTimezone: null,
  });
}

function renderChecklist(opts: { canEdit?: boolean; canManage?: boolean } = {}) {
  render(() => (
    <ChecklistView
      weddingId="wed_1"
      canEdit={opts.canEdit ?? true}
      canManage={opts.canManage ?? true}
    />
  ));
}

const dialogNamed = () => screen.queryByRole("dialog", { name: "Starter checklist" });

async function openPreview(name: string = "Preview the starter checklist") {
  fireEvent.click(await screen.findByRole("button", { name }));
  return within(await screen.findByRole("dialog", { name: "Starter checklist" }));
}

const postCall = () => authFetchMock.mock.calls.find(([, init]) => init?.method === "POST");
const sentBody = () =>
  JSON.parse(String(postCall()![1].body)) as { items: string[]; undated: string[] };
const sentItems = () => sentBody().items;

beforeEach(() => {
  __resetTasksCache();
  __resetStarterPreview();
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  vi.useRealTimers();
});

describe("where the starter checklist is offered", () => {
  it("is not offered to a viewer", async () => {
    setCachedTasks("wed_1", []);
    renderChecklist({ canEdit: false, canManage: false });
    await screen.findByText("No tasks yet");
    expect(screen.queryByRole("button", { name: /starter checklist/i })).not.toBeInTheDocument();
  });

  it("is not offered before the checklist has loaded", async () => {
    authFetchMock.mockReturnValueOnce(new Promise(() => {}));
    renderChecklist();
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: /starter checklist/i })).not.toBeInTheDocument();
  });

  it("gets a card of its own on an empty checklist, and no dialog until asked", async () => {
    setCachedTasks("wed_1", []);
    renderChecklist();
    expect(
      await screen.findByRole("heading", { name: "Start from a suggested checklist" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview the starter checklist" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Starter checklist" })).not.toBeInTheDocument();
    expect(dialogNamed()).toBeNull();
  });

  it("is a quiet button once the checklist has tasks", async () => {
    setCachedTasks("wed_1", [task({})]);
    renderChecklist();
    expect(await screen.findByRole("button", { name: "Starter checklist" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Start from a suggested checklist" }),
    ).not.toBeInTheDocument();
  });
});

describe("the starter's preview", () => {
  it("asks an owner for the month or a first event, and shows no due dates without either", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview(null, [BUDGET]));
    renderChecklist();
    const dialog = await openPreview();
    expect(
      await dialog.findByText(
        "Set your wedding month in Settings, or add your first event, and the tasks still ahead get due dates. Until then they are added without one.",
      ),
    ).toBeInTheDocument();
    expect(dialog.getByRole("checkbox", { name: /agree on an overall budget/i })).toBeChecked();
    expect(dialog.queryByText(/due \d/)).not.toBeInTheDocument();
    expect(dialog.queryByText("You removed these earlier")).not.toBeInTheDocument();
    expect(dialog.queryByText(/already on your checklist/)).not.toBeInTheDocument();
    expect(authFetchMock.mock.calls[0]![0]).toBe(PREVIEW_URL);
  });

  it("tells an editor what the due dates wait for, and sends them nowhere they cannot go", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview(null, [BUDGET]));
    renderChecklist({ canManage: false });
    const dialog = await openPreview();
    expect(
      await dialog.findByText(
        "When the wedding month or a first event is added, the tasks still ahead get due dates. Until then they are added without one.",
      ),
    ).toBeInTheDocument();
    expect(dialog.queryByText(/in settings/i)).not.toBeInTheDocument();
  });

  it.each([
    ["an API that names what it counts from", { countsFrom: "2099-06-19" }, false],
    ["an API that knows only a wedding date", { weddingDate: "2099-06-19" }, false],
    ["an older API with no date", { weddingDate: null }, true],
    ["both, with neither set", { countsFrom: null, weddingDate: null }, true],
  ])("asks for a month only when there is nothing to count from: %s", async (_api, sent, asks) => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(
      json({ preview: { templateId: "starter", ...sent, items: [BUDGET] } }),
    );
    renderChecklist();
    const dialog = await openPreview();
    await dialog.findByRole("checkbox", { name: /agree on an overall budget/i });
    expect(dialog.queryByText(/until then they are added without one/i) !== null).toBe(asks);
  });

  const TICK = "Tick only what fits; you can change or delete any task later.";
  const COUNTS_FROM_MONTH =
    "Due dates count back from the first event in or after your wedding month. Until you add one, they count from the 1st.";

  it.each([
    ["a month, to an owner", "2099-06", "2099-06-19", true, COUNTS_FROM_MONTH],
    ["a month, to an editor", "2099-06", "2099-06-19", false, COUNTS_FROM_MONTH],
    [
      "an event and no month, to an owner",
      null,
      "2099-06-19",
      true,
      "Due dates count back from your first event. Set your wedding month in Settings to count from the first event in or after it instead.",
    ],
    [
      "an event and no month, to an editor",
      null,
      "2099-06-19",
      false,
      "Due dates count back from your first event. Once an owner chooses the wedding month, they count from the first event in or after it.",
    ],
    [
      "neither, to an owner",
      null,
      null,
      true,
      "Due dates count back from the first event in or after your wedding month.",
    ],
    [
      "neither, to an editor",
      null,
      null,
      false,
      "Due dates count back from the first event in or after your wedding month.",
    ],
  ])("says what the due dates count from: %s", async (_state, month, countsFrom, owner, says) => {
    settingsHeld(month);
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview(countsFrom, [BUDGET]));
    renderChecklist({ canManage: owner });
    const dialog = await openPreview();
    await dialog.findByRole("checkbox", { name: /agree on an overall budget/i });
    expect(dialog.getByText(/^Due dates count back/)).toHaveTextContent(`${says} ${TICK}`);
  });

  it.each([
    ["an owner", true],
    ["an editor", false],
  ])("gives %s no rule for the due dates while the settings are unread", async (_who, owner) => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2099-06-19", [BUDGET]));
    renderChecklist({ canManage: owner });
    const dialog = await openPreview();
    await dialog.findByRole("checkbox", { name: /agree on an overall budget/i });
    expect(dialog.getByText(/^Due dates count back/)).toHaveTextContent(
      `Due dates count back from your wedding. ${TICK}`,
    );
    expect(authFetchMock.mock.calls.map(([url]) => url)).toEqual([PREVIEW_URL]);
  });

  it("is read again after the events change, not drawn from what it showed before", async () => {
    setCachedTasks("wed_1", []);
    let due = "2099-06-01";
    authFetchMock.mockImplementation(async (url: string) =>
      url === PREVIEW_URL ? preview(due, [{ ...BUDGET, dueAt: due }]) : json({ tasks: [] }),
    );
    renderChecklist();
    let dialog = await openPreview();
    expect(await dialog.findByText("due 2099-06-01")).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialogNamed()).toBeNull());

    due = "2099-06-19";
    scheduleChanged("wed_1");
    dialog = await openPreview();
    expect(await dialog.findByText("due 2099-06-19")).toBeInTheDocument();
    expect(dialog.queryByText("due 2099-06-01")).not.toBeInTheDocument();
  });

  it("says it is loading until the preview arrives", async () => {
    settingsHeld("2099-06");
    setCachedTasks("wed_1", []);
    let answer!: (res: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((r) => (answer = r)));
    renderChecklist();
    const dialog = await openPreview();
    const status = dialog.getByRole("status");
    expect(status).toHaveTextContent("Loading…");
    expect(dialog.getByText(/Until you add one, they count from the 1st\./)).toBeInTheDocument();
    const list = status.closest("[aria-busy]")!;
    expect(list).toHaveAttribute("aria-busy", "true");
    expect(dialog.getByRole("button", { name: "Add 0 tasks" })).toBeDisabled();
    answer(preview(null, [BUDGET]));
    await dialog.findByRole("checkbox", { name: /agree on an overall budget/i });
    expect(dialog.queryByText("Loading…")).not.toBeInTheDocument();
    expect(list).toHaveAttribute("aria-busy", "false");
  });

  it("reads the preview again when the tasks change while it loads", async () => {
    setCachedTasks("wed_1", []);
    let answerFirst!: (res: Response) => void;
    let previewReads = 0;
    authFetchMock.mockImplementation((url: string) => {
      if (url !== PREVIEW_URL) return Promise.resolve(json({ tasks: [] }));
      previewReads += 1;
      if (previewReads === 1) return new Promise<Response>((r) => (answerFirst = r));
      return Promise.resolve(preview(null, [BUDGET]));
    });
    renderChecklist();
    const dialog = await openPreview();
    await waitFor(() => expect(previewReads).toBe(1));

    markTasksStale("wed_1");
    answerFirst(preview(null, [{ ...BUDGET, key: "stale", title: "From before the change" }]));

    expect(
      await dialog.findByRole("checkbox", { name: /agree on an overall budget/i }),
    ).toBeInTheDocument();
    expect(dialog.queryByText("From before the change")).not.toBeInTheDocument();
    expect(previewReads).toBe(2);
  });

  it("keeps a tick from a later opening when an earlier opening's dropped read settles", async () => {
    setCachedTasks("wed_1", []);
    let answerFirst!: (res: Response) => void;
    let previewReads = 0;
    authFetchMock.mockImplementation((url: string) => {
      if (url !== PREVIEW_URL) return Promise.resolve(json({ tasks: [] }));
      previewReads += 1;
      if (previewReads === 1) return new Promise<Response>((r) => (answerFirst = r));
      return Promise.resolve(preview(null, [BUDGET]));
    });
    renderChecklist();
    let dialog = await openPreview();
    await waitFor(() => expect(previewReads).toBe(1));
    markTasksStale("wed_1");
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialogNamed()).toBeNull());
    dialog = await openPreview();
    const box = await dialog.findByRole("checkbox", { name: /agree on an overall budget/i });
    expect(box).toBeChecked();
    fireEvent.click(box);

    answerFirst(preview(null, [BUDGET]));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(dialog.getByRole("checkbox", { name: /agree on an overall budget/i })).not.toBeChecked();
    expect(previewReads).toBe(2);
  });

  it("says so when everything is already on the checklist, and offers nothing to add", async () => {
    setCachedTasks("wed_1", [task({ title: "Agree on an overall budget" })]);
    authFetchMock.mockResolvedValueOnce(preview(null, [{ ...BUDGET, state: "added" }]));
    renderChecklist();
    const dialog = await openPreview("Starter checklist");
    expect(
      await dialog.findByText("Everything in the starter checklist is already on yours."),
    ).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Add 0 tasks" })).toBeDisabled();
  });

  it("explains a failed preview, and loads afresh when opened again", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(json({ error: "Internal error" }, 500));
    renderChecklist();
    let dialog = await openPreview();
    expect(await dialog.findByText(/couldn't load the starter checklist/i)).toBeInTheDocument();

    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialogNamed()).toBeNull());
    authFetchMock.mockResolvedValueOnce(preview(null, [BUDGET]));
    dialog = await openPreview();
    await dialog.findByRole("checkbox", { name: /agree on an overall budget/i });
    expect(dialog.queryByText(/couldn't load the starter checklist/i)).not.toBeInTheDocument();
  });

  it.each([
    ["answers 401", () => authFetchMock.mockResolvedValueOnce(json({}, 401))],
    [
      "finds the session expired",
      () => authFetchMock.mockRejectedValueOnce(new Error("AuthExpiredError")),
    ],
  ])("sends an organiser to sign in when the preview %s", async (_case, arrange) => {
    setCachedTasks("wed_1", []);
    arrange();
    renderChecklist();
    await openPreview();
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });
});

describe("the starter with a day to count from", () => {
  const ITEMS: Item[] = [
    {
      key: "book-venues",
      title: "Visit and book your venues",
      timeframeBucket: "12m",
      dueAt: "2026-10-19",
      state: "new",
    },
    {
      key: "confirm-numbers",
      title: "Confirm final guest numbers with suppliers",
      timeframeBucket: "1m",
      dueAt: "2026-10-20",
      state: "new",
    },
    {
      key: "send-invitations",
      title: "Send your invitations",
      timeframeBucket: "3m",
      dueAt: "2027-03-07",
      state: "new",
    },
    {
      key: "plan-outfits",
      title: "Plan what you will wear",
      timeframeBucket: "6m",
      dueAt: "2026-12-07",
      state: "removed",
    },
    {
      key: "agree-budget",
      title: "Agree on an overall budget",
      timeframeBucket: "12m",
      dueAt: "2026-06-05",
      state: "added",
    },
  ];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(isoToEpochMilliseconds("2026-10-20T08:00:00"));
  });

  it("leaves a past-due item and a removed one unticked, and sends neither", async () => {
    setCachedTasks("wed_1", [task({ title: "Agree on an overall budget" })]);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(json({ added: 2, tasks: [] }));
    renderChecklist();
    const dialog = await openPreview("Starter checklist");

    expect(
      await dialog.findByRole("checkbox", { name: /visit and book your venues/i }),
    ).not.toBeChecked();
    expect(dialog.getByText("usual date 2026-10-19")).toBeInTheDocument();
    expect(dialog.getByRole("checkbox", { name: /confirm final guest numbers/i })).toBeChecked();
    expect(dialog.getByText("due 2026-10-20")).toBeInTheDocument();
    expect(dialog.getByRole("checkbox", { name: /send your invitations/i })).toBeChecked();
    expect(dialog.getByText("due 2027-03-07")).toBeInTheDocument();
    expect(dialog.getByRole("checkbox", { name: /plan what you will wear/i })).not.toBeChecked();
    expect(dialog.getByText("You removed these earlier")).toBeInTheDocument();
    expect(dialog.queryByRole("checkbox", { name: /agree on an overall budget/i })).toBeNull();
    expect(dialog.getByText("1 already on your checklist.")).toBeInTheDocument();
    expect(dialog.queryByText(/already on yours/)).not.toBeInTheDocument();
    expect(dialog.queryByText(/wedding month in settings/i)).not.toBeInTheDocument();
    expect(dialog.getByRole("heading", { name: "3 months out" })).toBeInTheDocument();
    expect(dialog.queryByRole("heading", { name: "9 months out" })).not.toBeInTheDocument();

    fireEvent.click(dialog.getByRole("button", { name: "Add 2 tasks" }));
    await waitFor(() =>
      expect(sentItems().toSorted()).toEqual(["confirm-numbers", "send-invitations"]),
    );
    expect((postCall()![1].headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json",
    );
  });

  it("sends a past-due or removed item once the couple ticks it, and drops one unticked", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(
      json({ added: 3, tasks: [{ ...task({}), templateItem: "book-venues" }] }),
    );
    renderChecklist();
    const dialog = await openPreview();

    fireEvent.click(await dialog.findByRole("checkbox", { name: /visit and book your venues/i }));
    fireEvent.click(dialog.getByRole("checkbox", { name: /plan what you will wear/i }));
    fireEvent.click(dialog.getByRole("checkbox", { name: /confirm final guest numbers/i }));
    fireEvent.click(dialog.getByRole("button", { name: "Add 3 tasks" }));
    await waitFor(() =>
      expect(sentItems().toSorted()).toEqual(["plan-outfits", "send-invitations"]),
    );
    expect(sentBody().undated).toEqual(["book-venues"]);
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Added 3 tasks to your checklist."),
    );
  });

  it("offers nothing to add once every item is unticked", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    renderChecklist();
    const dialog = await openPreview();
    fireEvent.click(await dialog.findByRole("checkbox", { name: /send your invitations/i }));
    expect(dialog.getByRole("button", { name: "Add 1 task" })).toBeEnabled();
    fireEvent.click(dialog.getByRole("checkbox", { name: /confirm final guest numbers/i }));
    expect(dialog.getByRole("button", { name: "Add 0 tasks" })).toBeDisabled();
  });

  it("shows the applied tasks from the answer, closes, and keeps the answer as the list", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    let answer!: (res: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((r) => (answer = r)));
    renderChecklist();
    const dialog = await openPreview();
    fireEvent.click(await dialog.findByRole("button", { name: "Add 2 tasks" }));

    const adding = await dialog.findByRole("button", { name: "Adding…" });
    expect(adding).toHaveAttribute("aria-disabled", "true");
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();

    answer(
      json({
        added: 1,
        tasks: [
          task({
            id: "tsk_inv",
            title: "Send your invitations",
            timeframeBucket: "3m",
            dueAt: "2027-03-07",
          }),
        ],
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^March/, hidden: true }));
    const march = screen.getByTestId("tasks-2027-03");
    expect(within(march).getByText("Send your invitations")).toBeInTheDocument();
    await waitFor(() => expect(dialogNamed()).toBeNull());
    expect(toastSuccess).toHaveBeenCalledWith("Added 1 task to your checklist.");
    expect(authFetchMock).toHaveBeenCalledTimes(3);
    expect(hasCachedTasks("wed_1")).toBe(true);
  });

  it("shows the applied tasks from an API that names no holders on them", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    const applied: Partial<TaskRow> & { assignedHostId: null } = {
      ...task({
        id: "tsk_inv",
        title: "Send your invitations",
        timeframeBucket: "3m",
        dueAt: "2027-03-07",
      }),
      assignedHostId: null,
    };
    delete applied.assigneeHostIds;
    authFetchMock.mockResolvedValueOnce(json({ added: 1, tasks: [applied] }));
    renderChecklist();
    const dialog = await openPreview();
    fireEvent.click(await dialog.findByRole("button", { name: "Add 2 tasks" }));

    fireEvent.click(await screen.findByRole("button", { name: /^March/, hidden: true }));
    const march = screen.getByTestId("tasks-2027-03");
    expect(within(march).getByText("Send your invitations")).toBeInTheDocument();
    expect(march.querySelectorAll("[data-holder]")).toHaveLength(0);
    await waitFor(() => expect(dialogNamed()).toBeNull());
  });

  it("starts a reopened preview from nothing ticked, so a pick from before cannot be sent", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    renderChecklist();
    let dialog = await openPreview();
    fireEvent.click(await dialog.findByRole("checkbox", { name: /plan what you will wear/i }));
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialogNamed()).toBeNull());

    setCachedTasks("wed_1", []);
    authFetchMock.mockReturnValueOnce(new Promise(() => {}));
    dialog = await openPreview();
    expect(dialog.getByRole("button", { name: "Add 0 tasks" })).toBeDisabled();
  });

  it("reopens a cached preview at once, without the pick from before", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    renderChecklist();
    let dialog = await openPreview();
    const pick = await dialog.findByRole("checkbox", { name: /plan what you will wear/i });
    fireEvent.click(pick);
    expect(pick).toBeChecked();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialogNamed()).toBeNull());

    const reads = authFetchMock.mock.calls.length;
    dialog = await openPreview();
    expect(dialog.getByRole("checkbox", { name: /plan what you will wear/i })).not.toBeChecked();
    expect(authFetchMock.mock.calls.length).toBe(reads);
  });

  it("closes on Escape mid-apply, reports a failure there as a toast, and opens again", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    let answer!: (res: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((r) => (answer = r)));
    renderChecklist();
    const dialog = await openPreview();
    fireEvent.click(await dialog.findByRole("button", { name: "Add 2 tasks" }));
    await dialog.findByRole("button", { name: "Adding…" });

    const element = screen.getByRole("dialog", { name: "Starter checklist" });
    fireEvent.keyDown(element, { key: "Escape" });
    await waitFor(() => expect((element as HTMLDialogElement).open).toBe(false));
    answer(json({ error: "Internal error" }, 500));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Couldn't add those tasks. Try again in a moment."),
    );

    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    const again = await openPreview();
    expect(await again.findByRole("checkbox", { name: /send your invitations/i })).toBeChecked();
  });

  it("says when nothing was new to add", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(json({ added: 0, tasks: [] }));
    renderChecklist();
    const dialog = await openPreview();
    fireEvent.click(await dialog.findByRole("button", { name: "Add 2 tasks" }));
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Those tasks are already on your checklist."),
    );
  });

  it("keeps the dialog open after a failed apply, says so, and lets the couple try again", async () => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(json({ error: "Internal error" }, 500));
    renderChecklist();
    let dialog = await openPreview();
    fireEvent.click(await dialog.findByRole("button", { name: "Add 2 tasks" }));
    expect(await dialog.findByText(/couldn't add those tasks/i)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Add 2 tasks" })).toBeEnabled();
    expect(dialogNamed()).toBeVisible();

    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialogNamed()).toBeNull());
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    dialog = await openPreview();
    await dialog.findByRole("checkbox", { name: /send your invitations/i });
    expect(dialog.queryByText(/couldn't add those tasks/i)).not.toBeInTheDocument();
  });

  it.each([
    ["answers 401", () => authFetchMock.mockResolvedValueOnce(json({}, 401))],
    [
      "finds the session expired",
      () => authFetchMock.mockRejectedValueOnce(new Error("AuthExpiredError")),
    ],
  ])("sends an organiser to sign in when the apply %s", async (_case, arrange) => {
    setCachedTasks("wed_1", []);
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    authFetchMock.mockResolvedValueOnce(preview("2027-06-05", ITEMS));
    arrange();
    renderChecklist();
    const dialog = await openPreview();
    fireEvent.click(await dialog.findByRole("button", { name: "Add 2 tasks" }));
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });
});
