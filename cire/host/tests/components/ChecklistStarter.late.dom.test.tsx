import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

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
import { __resetStarterPreview, type StarterPreviewItem } from "../../src/lib/starter-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import {
  authFetchMock,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../test-support/mocks";

const item = (
  key: string,
  title: string,
  timeframeBucket: string,
  dueAt: string,
  state: StarterPreviewItem["state"] = "new",
): StarterPreviewItem => ({ key, title, timeframeBucket, dueAt, state });

const LATE_REMOVED = item("agree-budget", "Agree a budget", "12m", "2026-03-01", "removed");
const LATE = item("book-venues", "Book your venues", "12m", "2026-03-01");
const TODAY = item("plan-outfits", "Plan your outfits", "6m", "2026-10-20");
const AHEAD = item("send-invitations", "Send invitations", "3m", "2026-12-01");
const AHEAD_REMOVED = item("chase-replies", "Chase replies", "1m", "2027-01-30", "removed");

const LATE_HEADING = "Check these first";
const REMOVED_HEADING = "You removed these earlier";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

async function open(items: StarterPreviewItem[], applied: unknown = { added: 1, tasks: [] }) {
  authFetchMock.mockResolvedValueOnce(json({ preview: { countsFrom: "2027-03-01", items } }));
  authFetchMock.mockResolvedValueOnce(json({ preview: { countsFrom: "2027-03-01", items } }));
  authFetchMock.mockResolvedValueOnce(json(applied));
  render(() => <ChecklistStarter weddingId="wed_1" canManage taskCount={0} />);
  fireEvent.click(screen.getByRole("button", { name: "Preview the starter checklist" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Starter checklist" }));
  await dialog.findAllByRole("checkbox");
  return dialog;
}
type Dialog = Awaited<ReturnType<typeof open>>;

const groupsOf = (dialog: Dialog) =>
  dialog.getAllByRole("heading", { level: 3 }).map((heading) => ({
    heading: heading.textContent,
    rows: within(heading.closest("section")!)
      .getAllByRole("checkbox")
      .map((box) => ({
        name: box.closest("label")!.textContent,
        ticked: (box as HTMLInputElement).checked,
      })),
  }));

const tick = (dialog: Dialog, name: RegExp) =>
  fireEvent.click(dialog.getByRole("checkbox", { name }));

async function sent(dialog: Dialog) {
  fireEvent.click(dialog.getByRole("button", { name: /^Add \d+ tasks?$/ }));
  await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
  return JSON.parse(String(authFetchMock.mock.calls[2]![1]!.body)) as unknown;
}

beforeEach(() => {
  __resetTasksCache();
  __resetStarterPreview();
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(isoToEpochMilliseconds("2026-10-20T12:00:00"));
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  vi.useRealTimers();
});

it("puts every item whose date has passed in the first group, unticked and nowhere else", async () => {
  const dialog = await open([LATE_REMOVED, LATE, TODAY, AHEAD, AHEAD_REMOVED]);
  expect(groupsOf(dialog)).toEqual([
    {
      heading: LATE_HEADING,
      rows: [
        { name: "Book your venuesusual date 2026-03-01", ticked: false },
        {
          name: "Agree a budgetusual date 2026-03-01 · you removed this earlier",
          ticked: false,
        },
      ],
    },
    { heading: "6 months out", rows: [{ name: "Plan your outfitsdue 2026-10-20", ticked: true }] },
    { heading: "3 months out", rows: [{ name: "Send invitationsdue 2026-12-01", ticked: true }] },
    { heading: REMOVED_HEADING, rows: [{ name: "Chase repliesdue 2027-01-30", ticked: false }] },
  ]);
});

it("sends the late items the couple ticked apart from the dated ones", async () => {
  const dialog = await open([LATE_REMOVED, LATE, AHEAD, AHEAD_REMOVED]);
  tick(dialog, /book your venues/i);
  tick(dialog, /agree a budget/i);
  tick(dialog, /agree a budget/i);
  tick(dialog, /chase replies/i);
  expect(await sent(dialog)).toEqual({
    items: ["send-invitations", "chase-replies"],
    undated: ["book-venues"],
  });
});

it("keeps to the day it opened on when midnight passes", async () => {
  vi.setSystemTime(isoToEpochMilliseconds("2026-10-20T23:59:00"));
  const dialog = await open([LATE, TODAY]);
  vi.setSystemTime(isoToEpochMilliseconds("2026-10-21T00:01:00"));
  tick(dialog, /plan your outfits/i);
  tick(dialog, /plan your outfits/i);
  expect(groupsOf(dialog).map((g) => [g.heading, g.rows.length])).toEqual([
    [LATE_HEADING, 1],
    ["6 months out", 1],
  ]);
  expect(await sent(dialog)).toEqual({ items: ["plan-outfits"], undated: [] });
});

it.each([
  ["every item is late", [LATE], [LATE_HEADING]],
  ["only removed items are left", [AHEAD_REMOVED], [REMOVED_HEADING]],
])("does not say the checklist holds everything when %s", async (_state, items, headings) => {
  const dialog = await open(items);
  expect(groupsOf(dialog).map((g) => g.heading)).toEqual(headings);
  expect(dialog.queryByText(/already on yours/)).not.toBeInTheDocument();
});

it.each([
  ["the dated ones added", [LATE, AHEAD], { added: 1, tasks: [{ templateItem: AHEAD.key }] }],
  ["nothing else ticked", [LATE], { added: 0, tasks: [] }],
])(
  "says a late task was not added when an older API leaves it out, %s",
  async (_state, items, applied) => {
    const dialog = await open(items, applied);
    tick(dialog, /book your venues/i);
    await sent(dialog);
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Couldn't add 1 of those tasks. Try again in a few minutes.",
      ),
    );
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Starter checklist" })).toBeNull();
  },
);
