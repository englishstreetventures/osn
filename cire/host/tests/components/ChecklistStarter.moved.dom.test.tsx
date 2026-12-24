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
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import ChecklistStarter from "../../src/components/ChecklistStarter";
import { setFreshSettings } from "../../src/lib/settings-store";
import { __resetStarterPreview, type StarterPreviewItem } from "../../src/lib/starter-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { authFetchMock, redirectSpy, resetOrganiserMocks, toastError } from "../test-support/mocks";

const MOVED = "The wedding date has changed, so these dates are new. Check them, then add.";
const FAILED = "Couldn't add those tasks. Try again in a moment.";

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

beforeEach(() => {
  __resetTasksCache();
  __resetStarterPreview();
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(new Date(2026, 9, 1, 12));
});

afterEach(() => {
  cleanup();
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

  it("no longer says what the dates count from in the words of the settings held before", async () => {
    setFreshSettings("wed_1", {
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
    });
    const dialog = await open(undecided(), near());
    fireEvent.click(add(dialog));
    await dialog.findByRole("alert");
    expect(dialog.getByText(/^Due dates count back/)).toHaveTextContent(
      /^Due dates count back from your wedding\. Tick/,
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

  it("adds nothing and says so when the dialog was closed before the read answered", async () => {
    const dialog = await open(far());
    const answer = held();
    fireEvent.click(add(dialog));
    await dialog.findByRole("button", { name: "Adding…" });
    const element = screen.getByRole<HTMLDialogElement>("dialog", { name: "Starter checklist" });
    fireEvent.keyDown(element, { key: "Escape" });
    await waitFor(() => expect(element.open).toBe(false));
    answer(near());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(FAILED));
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

  it("does nothing on a second press while the read is out", async () => {
    const dialog = await open(far());
    const answer = held();
    authFetchMock.mockResolvedValue(applied());
    const button = add(dialog);
    button.click();
    button.click();
    const busy = await dialog.findByRole("button", { name: "Adding…" });
    expect(busy).toBeDisabled();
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
      expect(add(dialog)).toBeEnabled();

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
    expect(methods()).toEqual(["GET", "GET"]);
  });
});
