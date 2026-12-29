import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});
const { buzz } = vi.hoisted(() => ({ buzz: vi.fn() }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: buzz, hapticsAvailable: () => false }));
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import ChecklistStarter from "../../src/components/ChecklistStarter";
import {
  ensureSettingsLoaded,
  setFreshSettings,
  type WeddingSettings,
} from "../../src/lib/settings-store";
import { __resetStarterPreview, type StarterPreviewItem } from "../../src/lib/starter-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../test-support/mocks";

const MOVED = "The wedding date has changed, so these dates are new. Check them, then add.";
const UNDATED =
  "The wedding date has been removed, so these tasks have no due dates. Check them, then add.";
const CLOSED =
  "The wedding date changed, so nothing was added. Open the starter checklist to see the new dates.";
const GONE = "Those tasks were removed while this was open, so nothing was added.";
const FAILED = "Couldn't add those tasks. Try again in a moment.";

const SETTINGS: WeddingSettings = {
  id: "wed_1",
  slug: "rosa-and-viktor",
  displayName: "Rosa & Viktor",
  weddingMonth: null,
  weddingDate: null,
  guestCountEstimate: null,
  currency: "AUD",
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
};

type Dates = { venues: string; outfits: string; invitations: string } | null;

const FAR: Dates = { venues: "2027-06-02", outfits: "2027-12-04", invitations: "2028-03-03" };
const NEAR: Dates = { venues: "2026-03-01", outfits: "2026-09-02", invitations: "2026-12-01" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function preview(
  countsFrom: string | null,
  dates: Dates,
  states: Partial<Record<string, StarterPreviewItem["state"]>> = {},
) {
  const item = (key: string, title: string, timeframeBucket: string, dueAt?: string) => ({
    key,
    title,
    timeframeBucket,
    dueAt: dueAt ?? null,
    state: states[key] ?? "new",
  });
  return json({
    preview: {
      countsFrom,
      items: [
        item("book-venues", "Book your venues", "12m", dates?.venues),
        item("plan-outfits", "Plan your outfits", "6m", dates?.outfits),
        item("send-invitations", "Send invitations", "3m", dates?.invitations),
      ],
    },
  });
}

const undecided = () => preview(null, null);
const far = () => preview("2028-06-01", FAR);
const near = () => preview("2027-03-01", NEAR);
const applied = () => json({ added: 1, tasks: [{ templateItem: "book-venues" }] });

async function open(...answers: Response[]) {
  for (const answer of answers) authFetchMock.mockResolvedValueOnce(answer);
  render(() => <ChecklistStarter weddingId="wed_1" canManage taskCount={0} />);
  return reopen();
}

async function reopen() {
  fireEvent.click(screen.getByRole("button", { name: "Preview the starter checklist" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Starter checklist" }));
  await dialog.findAllByRole("checkbox");
  return dialog;
}
type Dialog = Awaited<ReturnType<typeof open>>;

const box = (dialog: Dialog, name: RegExp) => dialog.getByRole("checkbox", { name });
const add = (dialog: Dialog) => dialog.getByRole("button", { name: /^Add \d+ tasks?$/ });
const methods = () => authFetchMock.mock.calls.map(([, init]) => init?.method ?? "GET");
const ticks = (dialog: Dialog) =>
  Object.fromEntries(
    dialog
      .getAllByRole("checkbox")
      .map((el) => [el.closest("label")!.textContent, (el as HTMLInputElement).checked]),
  );
const posted = () => {
  const call = authFetchMock.mock.calls.find(([, init]) => init?.method === "POST");
  return JSON.parse(String(call![1]!.body)) as unknown;
};

function held() {
  let answer!: (res: Response) => void;
  authFetchMock.mockReturnValueOnce(new Promise<Response>((r) => (answer = r)));
  return (res: Response) => answer(res);
}

async function escape(dialog: Dialog) {
  await dialog.findByRole("button", { name: "Adding…" });
  const element = screen.getByRole<HTMLDialogElement>("dialog", { name: "Starter checklist" });
  fireEvent.keyDown(element, { key: "Escape" });
  await waitFor(() => expect(element.open).toBe(false));
}

beforeEach(() => {
  __resetTasksCache();
  __resetStarterPreview();
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(isoToEpochMilliseconds("2026-10-01T12:00:00"));
});

afterEach(() => {
  cleanup();
  buzz.mockReset();
  resetOrganiserMocks();
  vi.useRealTimers();
});

describe("pressing Add once the day the dates count from has moved", () => {
  it("draws a wedding's first dates and adds nothing until they are checked", async () => {
    const dialog = await open(undecided(), near(), near(), applied());
    expect(add(dialog)).toHaveTextContent("Add 3 tasks");
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(add(dialog));

    expect(await dialog.findByRole("alert")).toHaveTextContent(MOVED);
    expect(methods()).toEqual(["GET", "GET"]);
    expect(buzz.mock.calls).toEqual([["reject"]]);
    expect(dialog.getByRole("heading", { name: "Check these first" })).toBeInTheDocument();
    expect(ticks(dialog)).toEqual({
      "Book your venuesusual date 2026-03-01": false,
      "Plan your outfitsusual date 2026-09-02": false,
      "Send invitationsdue 2026-12-01": true,
    });

    fireEvent.click(add(dialog));
    await waitFor(() => expect(methods()).toEqual(["GET", "GET", "GET", "POST"]));
    expect(posted()).toEqual({ items: ["send-invitations"], undated: [] });
  });

  it("keeps the ticks changed by hand, and decides the rest again", async () => {
    const dialog = await open(far(), near(), near(), applied());
    fireEvent.click(box(dialog, /send invitations/i));
    fireEvent.click(box(dialog, /book your venues/i));
    fireEvent.click(box(dialog, /book your venues/i));
    fireEvent.click(add(dialog));

    await dialog.findByRole("alert");
    expect(ticks(dialog)).toEqual({
      "Book your venuesusual date 2026-03-01": true,
      "Plan your outfitsusual date 2026-09-02": false,
      "Send invitationsdue 2026-12-01": false,
    });

    fireEvent.click(add(dialog));
    await waitFor(() => expect(methods()).toContain("POST"));
    expect(posted()).toEqual({ items: [], undated: ["book-venues"] });
  });

  it("says so again when the day moves a second time, and keeps the ticks", async () => {
    const dialog = await open(far(), near(), far());
    fireEvent.click(box(dialog, /send invitations/i));
    fireEvent.click(add(dialog));
    const first = await dialog.findByRole("alert");
    fireEvent.click(box(dialog, /book your venues/i));
    fireEvent.click(add(dialog));
    await dialog.findByText("due 2027-06-02");
    const second = await dialog.findByRole("alert");
    expect(second).toHaveTextContent(MOVED);
    expect(second).not.toBe(first);
    expect(ticks(dialog)).toEqual({
      "Book your venuesdue 2027-06-02": true,
      "Plan your outfitsdue 2027-12-04": true,
      "Send invitationsdue 2028-03-03": false,
    });
    expect(methods()).toEqual(["GET", "GET", "GET"]);
  });

  it("drops a tick made by hand on a task that somebody else has added since", async () => {
    const dialog = await open(
      far(),
      preview("2027-03-01", NEAR, { "book-venues": "added" }),
      near(),
      applied(),
    );
    fireEvent.click(box(dialog, /book your venues/i));
    fireEvent.click(box(dialog, /book your venues/i));
    fireEvent.click(add(dialog));
    await dialog.findByRole("alert");
    expect(add(dialog)).toHaveTextContent("Add 1 task");
  });

  it("says nothing from the settings held before the move, in this opening or the next", async () => {
    setFreshSettings("wed_1", SETTINGS);
    let dialog = await open(undecided(), near(), near());
    const generic = /^Due dates count back from your wedding\. Tick/;
    fireEvent.click(add(dialog));
    await dialog.findByRole("alert");
    expect(dialog.getByText(/^Due dates count back/)).toHaveTextContent(generic);

    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await reopen();
    expect(dialog.getByText(/^Due dates count back/)).toHaveTextContent(generic);

    const read = vi.fn(async () => ({ ...SETTINGS, weddingMonth: "2027-03" }));
    await ensureSettingsLoaded("wed_1", read);
    expect(read).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(dialog.getByText(/^Due dates count back/)).toHaveTextContent(
        /in or after your wedding month\. Until you add one/,
      ),
    );
  });

  it("reads the dates again when the dialog is closed and opened, never the old ones", async () => {
    let dialog = await open(far(), near(), near());
    fireEvent.click(add(dialog));
    await dialog.findByRole("alert");
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await reopen();
    expect(dialog.getByText("due 2026-12-01")).toBeInTheDocument();
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says the date is gone, not that the dates are new, once there is nothing to count from", async () => {
    const dialog = await open(far(), undecided());
    fireEvent.click(add(dialog));
    expect(await dialog.findByRole("alert")).toHaveTextContent(UNDATED);
    expect(dialog.queryByText(/^due 20/)).not.toBeInTheDocument();
    expect(methods()).toEqual(["GET", "GET"]);
  });

  it("shows the failure alone when the press after a redraw fails", async () => {
    const dialog = await open(far(), near(), json({}, 500));
    fireEvent.click(add(dialog));
    expect(await dialog.findByRole("alert")).toHaveTextContent(MOVED);
    fireEvent.click(add(dialog));
    expect(await dialog.findByText(FAILED)).toBeInTheDocument();
    expect(dialog.getAllByRole("alert")).toHaveLength(1);
  });

  it("does not say it again while the dialog closes after the add", async () => {
    const dialog = await open(far(), near(), near(), applied());
    fireEvent.click(add(dialog));
    await dialog.findByRole("alert");
    const element = screen.getByRole<HTMLDialogElement>("dialog", { name: "Starter checklist" });
    const exit = {
      timeline: document.timeline,
      currentTime: 0,
      playbackRate: 1,
      effect: { getComputedTiming: () => ({ endTime: 200 }) },
      finished: new Promise(() => {}),
    };
    element.getAnimations = () => [exit as unknown as Animation];
    fireEvent.click(add(dialog));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    await waitFor(() => expect(add(dialog)).toBeInTheDocument());
    expect(element).toHaveAttribute("data-closing");
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(element.open).toBe(false));
  });

  it("unticks a task somebody removed since, even one ticked by hand", async () => {
    const dialog = await open(
      far(),
      preview("2027-03-01", NEAR, { "send-invitations": "removed" }),
    );
    for (const name of [/send invitations/i, /book your venues/i]) {
      fireEvent.click(box(dialog, name));
      fireEvent.click(box(dialog, name));
    }
    fireEvent.click(add(dialog));
    await dialog.findByRole("alert");
    expect(box(dialog, /send invitations/i)).not.toBeChecked();
    expect(add(dialog)).toHaveTextContent("Add 1 task");
  });

  it("adds nothing and says so when the dialog was closed before the read answered", async () => {
    const dialog = await open(far());
    const answer = held();
    fireEvent.click(add(dialog));
    await escape(dialog);
    answer(near());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(CLOSED));
    expect(methods()).toEqual(["GET", "GET"]);
  });
});

describe("pressing Add", () => {
  it("reads the preview once and then posts when nothing moved", async () => {
    const dialog = await open(far());
    const answer = held();
    authFetchMock.mockResolvedValueOnce(applied());
    fireEvent.click(add(dialog));
    await dialog.findByRole("button", { name: "Adding…" });
    expect(methods()).toEqual(["GET", "GET"]);
    answer(far());
    await waitFor(() => expect(methods()).toEqual(["GET", "GET", "POST"]));
    expect(posted()).toEqual({
      items: ["book-venues", "plan-outfits", "send-invitations"],
      undated: [],
    });
    expect(screen.queryByText(MOVED)).not.toBeInTheDocument();
  });

  it("leaves out a task somebody removed since the dialog was drawn", async () => {
    const dialog = await open(
      far(),
      preview("2028-06-01", FAR, { "book-venues": "removed" }),
      applied(),
    );
    fireEvent.click(add(dialog));
    await waitFor(() => expect(methods()).toContain("POST"));
    expect(posted()).toEqual({ items: ["plan-outfits", "send-invitations"], undated: [] });
  });

  it("still sends a removed task the reader ticked as removed", async () => {
    const drawn = () => preview("2028-06-01", FAR, { "book-venues": "removed" });
    const dialog = await open(drawn(), drawn(), applied());
    fireEvent.click(box(dialog, /book your venues/i));
    fireEvent.click(add(dialog));
    await waitFor(() => expect(methods()).toContain("POST"));
    expect(posted()).toEqual({
      items: ["plan-outfits", "send-invitations", "book-venues"],
      undated: [],
    });
  });

  const allRemoved = () =>
    preview("2028-06-01", FAR, {
      "book-venues": "removed",
      "plan-outfits": "removed",
      "send-invitations": "removed",
    });

  it("draws the list again, and posts no empty one, when every ticked task was removed since", async () => {
    const dialog = await open(far(), allRemoved(), allRemoved());
    fireEvent.click(add(dialog));
    expect(await dialog.findByRole("alert")).toHaveTextContent(GONE);
    expect(dialog.getByRole("heading", { name: "You removed these earlier" })).toBeInTheDocument();
    expect(dialog.getAllByRole("checkbox", { checked: false })).toHaveLength(3);
    const nothing = dialog.getByRole("button", { name: "Add 0 tasks" });
    expect(nothing).toHaveAttribute("aria-disabled", "true");
    nothing.click();
    expect(methods()).toEqual(["GET", "GET"]);

    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await reopen();
    expect(methods()).toEqual(["GET", "GET", "GET"]);
  });

  it("says in a toast that they were removed when the dialog was closed by then", async () => {
    const dialog = await open(far());
    const answer = held();
    fireEvent.click(add(dialog));
    await escape(dialog);
    answer(allRemoved());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(GONE));
    expect(methods()).toEqual(["GET", "GET"]);
  });

  it("posts the ticks of the drawing it was pressed on, not of one opened since", async () => {
    let dialog = await open(far());
    const answer = held();
    fireEvent.click(add(dialog));
    await escape(dialog);
    vi.setSystemTime(isoToEpochMilliseconds("2026-10-01T12:02:00"));
    authFetchMock.mockResolvedValueOnce(near());
    dialog = await reopen();
    expect(dialog.getByRole("heading", { name: "Check these first" })).toBeInTheDocument();
    authFetchMock.mockResolvedValueOnce(applied());
    answer(far());
    await waitFor(() => expect(methods()).toContain("POST"));
    expect(posted()).toEqual({
      items: ["book-venues", "plan-outfits", "send-invitations"],
      undated: [],
    });
  });

  it("does nothing on a second press while the read is out", async () => {
    const dialog = await open(far());
    const answer = held();
    authFetchMock.mockResolvedValue(applied());
    const button = add(dialog);
    button.click();
    button.click();
    const busy = await dialog.findByRole("button", { name: "Adding…" });
    expect(busy).toHaveAttribute("aria-disabled", "true");
    busy.click();
    answer(far());
    await waitFor(() => expect(methods()).toContain("POST"));
    expect(methods()).toEqual(["GET", "GET", "POST"]);
  });

  it.each([
    ["answers 500", () => authFetchMock.mockResolvedValueOnce(json({}, 500))],
    ["never lands", () => authFetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))],
  ])(
    "adds nothing and says so when the read %s, then works on the next press",
    async (_how, fail) => {
      const dialog = await open(far());
      fail();
      fireEvent.click(add(dialog));
      expect(await dialog.findByRole("alert")).toHaveTextContent(FAILED);
      expect(methods()).toEqual(["GET", "GET"]);
      expect(add(dialog)).not.toHaveAttribute("aria-disabled");

      authFetchMock.mockResolvedValueOnce(far());
      authFetchMock.mockResolvedValueOnce(applied());
      fireEvent.click(add(dialog));
      await waitFor(() => expect(methods()).toEqual(["GET", "GET", "GET", "POST"]));
    },
  );

  it("sends the person to sign in when the read answers 401", async () => {
    const dialog = await open(far(), json({}, 401));
    fireEvent.click(add(dialog));
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    await dialog.findByRole("button", { name: "Add 3 tasks" });
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    expect(methods()).toEqual(["GET", "GET"]);
  });
});
