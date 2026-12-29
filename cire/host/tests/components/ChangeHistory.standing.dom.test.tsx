import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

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

const change = (id: string, at: number, over: object = {}) => ({
  id,
  uploadedAt: at,
  format: "json",
  status: "applied",
  kind: "editor",
  appliedAt: at,
  revertedAt: null,
  revertable: true,
  scope: "events",
  summary: { events: [{ name: id, change: "changed" }] },
  ...over,
});

const reverted = (id: string, at: number, revertedAt: number, over: object = {}) =>
  change(id, at, { status: "reverted", revertedAt, ...over });

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
});

function open(answer: Response) {
  authFetchMock.mockResolvedValueOnce(answer);
  render(() => <ChangeHistory weddingId="wed_a" />);
  const details = document.querySelector("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
}

async function history(newestFirst: object[]) {
  open(Response.json({ imports: newestFirst, nextCursor: null }));
  await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(newestFirst.length));
  return screen.getAllByRole("listitem");
}

const STANDINGS = /Applied|Reverted|Preview only|ndone by a later revert/;
const standings = (rows: HTMLElement[]) =>
  rows.map((row) => within(row).getByText(STANDINGS).textContent);

describe("where a change stands", () => {
  it("is undone for one that a revert of an earlier change took with it", async () => {
    const rows = await history([
      change("e4", 40),
      change("e3", 25),
      reverted("e2", 20, 30),
      change("e1", 10),
    ]);
    expect(standings(rows)).toEqual(["Applied", "Undone by a later revert", "Reverted", "Applied"]);
    expect(within(rows[1]!).getByRole("button", { name: "Revert" })).toBeTruthy();
  });

  it("is applied again once a revert puts it back", async () => {
    const rows = await history([
      reverted("e3", 25, 50),
      change("e2", 20),
      reverted("e1", 10, 30, { appliedAt: 10 }),
    ]);
    expect(standings(rows)).toEqual(["Reverted", "Applied", "Reverted"]);
  });

  it("is partly undone for a sheet whose events half alone went", async () => {
    const rows = await history([
      change("sheet", 25, { scope: "both", kind: "import" }),
      reverted("e1", 10, 30),
    ]);
    expect(standings(rows)).toEqual(["Partly undone by a later revert", "Reverted"]);
  });

  it("is left alone by a revert of the other half", async () => {
    const rows = await history([
      change("guests", 25, { scope: "guests" }),
      reverted("e1", 10, 30),
      change("preview", 5, { status: "preview" }),
    ]);
    expect(standings(rows)).toEqual(["Applied", "Reverted", "Preview only"]);
  });
});

describe("a sheet stored some time after it was uploaded", () => {
  const sheet = change("sheet", 10, { kind: "import", appliedAt: 30 });

  it("goes with a revert of a change made while it waited", async () => {
    const rows = await history([reverted("e1", 20, 40), sheet]);
    expect(standings(rows)).toEqual(["Reverted", "Undone by a later revert"]);
  });

  it("is counted with a newer change as another one, not a later one", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const rows = await history([change("e2", 50), change("e1", 20), sheet]);
    fireEvent.click(within(rows[1]!).getByRole("button", { name: "Revert" }));
    vi.unstubAllGlobals();
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("This also undoes 2 other changes to your events."),
    );
  });
});

describe("the head of the history", () => {
  it("says once, in words anyone can read, which changes can be reverted", async () => {
    await history([change("new", 20), change("old", 10, { revertable: false })]);
    const [said, ...more] = screen.getAllByText(/the last ten/);
    expect(more).toEqual([]);
    expect(said!.textContent).toBe(
      "You can revert the last ten changes to your events, and the last ten of everything else.",
    );
    expect(said!.compareDocumentPosition(screen.getAllByRole("list")[0]!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("says nothing of it where nothing has changed yet", async () => {
    open(Response.json({ imports: [], nextCursor: null }));
    await screen.findByText("No changes yet.");
    expect(screen.queryByText(/the last ten/)).toBeNull();
  });

  it("tells a list that cannot be read as an alert", async () => {
    open(Response.json({ error: "The history is busy." }, { status: 500 }));
    expect((await screen.findByRole("alert")).textContent).toContain("The history is busy.");
  });
});

describe("what a row counts", () => {
  it.each([
    ["+1 guest, +1 household", { guestCreates: 1, familyCreates: 1 }],
    [
      "+4 guests, −1 guest, 2 guests updated, +2 households, 1 household renamed, −3 households",
      {
        guestCreates: 4,
        guestRemoves: 1,
        guestUpdates: 2,
        familyCreates: 2,
        familyUpdates: 1,
        familyRemoves: 3,
      },
    ],
    ["1 guest updated, 2 households renamed", { guestUpdates: 1, familyUpdates: 2 }],
  ])("reads “%s”", async (words, summary) => {
    const [row] = await history([change("chg", 10, { summary })]);
    expect([...row!.querySelectorAll("span")].map((span) => span.textContent)).toContain(words);
  });
});
