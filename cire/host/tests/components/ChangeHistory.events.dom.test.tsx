import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import ChangeHistory from "../../src/components/ChangeHistory";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const change = (id: string, over: object = {}) => ({
  id,
  uploadedAt: 1_700_000_000_000,
  format: "json",
  status: "applied",
  kind: "editor",
  appliedAt: 1_700_000_000_500,
  revertedAt: null,
  revertable: true,
  scope: "events",
  summary: { eventUpdates: 1 },
  ...over,
});

let confirm: ReturnType<typeof vi.fn>;

beforeEach(() => {
  confirm = vi.fn(() => false);
  Object.defineProperty(window, "confirm", { configurable: true, value: confirm });
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
});

async function history(newestFirst: object[]) {
  authFetchMock.mockResolvedValueOnce(Response.json({ imports: newestFirst, nextCursor: null }));
  render(() => <ChangeHistory weddingId="wed_a" />);
  const details = document.querySelector("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(newestFirst.length));
  return screen.getAllByRole("listitem");
}

describe("what a row of the history says", () => {
  it.each([
    ["Reception updated", { eventUpdates: 1, events: [{ name: "Reception", change: "changed" }] }],
    [
      "Welcome drinks added",
      { eventCreates: 1, events: [{ name: "Welcome drinks", change: "added" }] },
    ],
    [
      "Brunch added, Reception updated, Rehearsal removed",
      {
        eventCreates: 1,
        eventUpdates: 1,
        eventRemoves: 1,
        events: [
          { name: "Brunch", change: "added" },
          { name: "Reception", change: "changed" },
          { name: "Rehearsal", change: "removed" },
        ],
      },
    ],
    [
      "+12 guests, Reception added",
      { guestCreates: 12, eventCreates: 1, events: [{ name: "Reception", change: "added" }] },
    ],
    ["Untitled event updated", { eventUpdates: 1, events: [{ name: "  ", change: "changed" }] }],
    ["+4 guests", { guestCreates: 4, events: [] }],
    ["3 events updated", { eventUpdates: 3 }],
    ["+2 events", { eventCreates: 2 }],
    ["No changes", { events: [] }],
    [
      "+1 event, 8 events updated, −2 events",
      { eventCreates: 1, eventUpdates: 8, eventRemoves: 2 },
    ],
  ])("reads “%s”", async (words, summary) => {
    const [row] = await history([change("chg_1", { summary })]);
    const lines = [...row!.querySelectorAll("span")].map((span) => span.textContent);
    expect(lines).toContain(words);
  });
});

describe("the revert question", () => {
  const NEWEST_FIRST = [
    change("preview", { status: "preview", revertable: false }),
    change("events-3"),
    change("guests-2", { scope: "guests" }),
    change("reverted", { status: "reverted" }),
    change("sheet", { scope: "both", kind: "import" }),
    change("events-2"),
    change("guests-1", { scope: "guests" }),
    change("legacy", { scope: undefined, kind: "import" }),
    change("events-1"),
  ];

  async function question(id: string): Promise<string> {
    const rows = await history(NEWEST_FIRST);
    const row = rows[NEWEST_FIRST.findIndex((entry) => entry.id === id)]!;
    fireEvent.click(row.querySelector("button")!);
    expect(confirm).toHaveBeenCalledTimes(1);
    return String(confirm.mock.calls[0]![0]);
  }

  it.each([
    ["sheet", "This also undoes 2 later changes."],
    ["events-2", "This also undoes 2 later changes to your events."],
    ["guests-1", "This also undoes 2 later changes to your guest list."],
    ["legacy", "This also undoes 5 later changes."],
    ["events-1", "This also undoes 4 later changes to your events."],
  ])("for %s says %s", async (id, says) => {
    const text = await question(id);
    expect(text).toMatch(/^Revert this change\? /);
    expect(text).toContain(`? ${says} `);
    expect(text).toMatch(/restored to exactly the state before it was applied/);
  });

  it.each([
    ["sheet", true],
    ["guests-2", true],
    ["events-3", false],
  ])("for %s says what becomes of a household's code: %s", async (id, says) => {
    expect((await question(id)).includes("keeps its invite code where we still have it")).toBe(
      says,
    );
  });

  it.each(["events-3", "guests-2"])("for %s, with none after it, counts none", async (id) => {
    expect(await question(id)).toMatch(/^Revert this change\? (Events|Households, guests) /);
    expect(String(confirm.mock.calls[0]![0])).not.toContain("later");
  });

  it("counts one later change as one", async () => {
    const rows = await history([change("events-2"), change("events-1")]);
    fireEvent.click(rows[1]!.querySelector("button")!);
    expect(String(confirm.mock.calls[0]![0])).toContain(
      "This also undoes 1 later change to your events. ",
    );
  });
});

it("says which restore points are kept", async () => {
  const [row] = await history([change("old", { revertable: false })]);
  expect(row!.textContent).toContain("Restore point no longer available");
  expect(
    screen.getAllByText(
      "You can revert the last ten changes to your events, and the last ten of everything else.",
    ),
  ).toHaveLength(1);
  expect(document.querySelector("[title]")).toBeNull();
});
