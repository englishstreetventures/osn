import { isoToEpochMilliseconds } from "@shared/temporal/iso";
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
import { ensureRsvpsLoaded, hasTableRsvps } from "../../src/lib/rsvps-store";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

const IMPORT_APPLIED = {
  id: "chg_import",
  uploadedAt: 1_700_000_000_000,
  format: "csv",
  status: "applied" as const,
  kind: "import" as const,
  appliedAt: 1_700_000_000_500,
  revertedAt: null,
  revertable: true,
  summary: { guestCreates: 12, guestRemoves: 2, eventUpdates: 3 },
};

const EDITOR_APPLIED = {
  id: "chg_editor",
  uploadedAt: 1_700_000_100_000,
  format: "json",
  status: "applied" as const,
  kind: "editor" as const,
  appliedAt: 1_700_000_100_500,
  revertedAt: null,
  revertable: true,
  summary: { eventCreates: 1 },
};

const EDITOR_AGED_OUT = {
  id: "chg_old",
  uploadedAt: 1_699_000_000_000,
  format: "json",
  status: "applied" as const,
  kind: "editor" as const,
  appliedAt: 1_699_000_000_500,
  revertedAt: null,
  revertable: false,
  summary: { guestCreates: 4 },
};

let confirmMock: ReturnType<typeof vi.fn>;
let reloadMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  confirmMock = vi.fn().mockReturnValue(true);
  Object.defineProperty(window, "confirm", { configurable: true, value: confirmMock });
  reloadMock = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, reload: reloadMock },
  });
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
});

function openHistory() {
  const summary = [...document.querySelectorAll("details > summary")].find((s) =>
    /change history/i.test(s.textContent ?? ""),
  );
  expect(summary).toBeTruthy();
  const details = summary!.closest("details") as HTMLDetailsElement;
  details.open = true;
  fireEvent(details, new Event("toggle"));
}

describe("ChangeHistory", () => {
  it("loads the list once, however often the disclosure is opened", async () => {
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ imports: [IMPORT_APPLIED], nextCursor: null }),
    );

    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();
    await waitFor(() => expect(document.body.textContent).toContain("+12 guests"));

    const details = document.querySelector("details") as HTMLDetailsElement;
    details.open = false;
    fireEvent(details, new Event("toggle"));
    openHistory();

    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([Number.NaN, undefined])(
    "draws a change with no date for an upload at %s",
    async (at) => {
      authFetchMock.mockResolvedValueOnce(
        jsonResponse({ imports: [{ ...IMPORT_APPLIED, uploadedAt: at }], nextCursor: null }),
      );
      render(() => <ChangeHistory weddingId="wed_a" />);
      openHistory();
      await waitFor(() => expect(document.body.textContent).toContain("+12 guests"));
      const today = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format();
      expect(document.body.textContent).not.toContain(today);
      expect(document.body.textContent).not.toContain("Invalid");
    },
  );

  it("draws a change with the reader's own day and time", async () => {
    const uploadedAt = isoToEpochMilliseconds("2027-01-08T09:30:00");
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ imports: [{ ...IMPORT_APPLIED, uploadedAt }], nextCursor: null }),
    );
    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();
    await waitFor(() => expect(document.body.textContent).toContain("+12 guests"));
    expect(document.body.textContent).toMatch(/(?<!\d)8(?!\d)[^+]*2027[^+]*(?<!\d)0?9:30/);
  });

  it("reads the list again when the disclosure is reopened after a failed read", async () => {
    authFetchMock
      .mockResolvedValueOnce(jsonResponse({ error: "Server is down" }, false, 500))
      .mockResolvedValueOnce(jsonResponse({ imports: [IMPORT_APPLIED], nextCursor: null }));

    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();
    await waitFor(() => expect(document.body.textContent).toContain("Server is down"));

    const details = document.querySelector("details") as HTMLDetailsElement;
    details.open = false;
    fireEvent(details, new Event("toggle"));
    openHistory();

    await waitFor(() => expect(document.body.textContent).toContain("+12 guests"));
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });

  it("labels an entry of a kind it does not know as a change", async () => {
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ imports: [{ ...IMPORT_APPLIED, kind: "merge" }], nextCursor: null }),
    );

    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();

    await waitFor(() => expect(document.body.textContent).toContain("+12 guests"));
    expect(document.querySelector("li span")?.textContent).toBe("Change");
  });

  it("fetches from changes/list and labels entries by kind", async () => {
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ imports: [IMPORT_APPLIED, EDITOR_APPLIED], nextCursor: null }),
    );

    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();

    await waitFor(() => expect(document.body.textContent).toContain("+12 guests"));
    expect(authFetchMock.mock.calls[0]![0]).toContain("/api/organiser/weddings/wed_a/changes/list");

    const body = document.body.textContent ?? "";
    expect(body).toContain("Spreadsheet import");
    expect(body).toContain("In-app edit");
    expect(body).toContain("3 events updated");
  });

  it("summarises a rename-only save and a move-only import — not 'No changes'", async () => {
    const RENAME_ONLY = {
      ...EDITOR_APPLIED,
      id: "chg_rename",
      summary: { familyUpdates: 1 },
    };
    const MOVE_ONLY = { ...IMPORT_APPLIED, id: "chg_move", summary: { guestMoves: 2 } };
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ imports: [RENAME_ONLY, MOVE_ONLY, IMPORT_APPLIED], nextCursor: null }),
    );

    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();

    await waitFor(() => expect(document.body.textContent).toContain("1 household renamed"));
    const body = document.body.textContent ?? "";
    expect(body).toContain("2 guests moved");
    expect(body).not.toContain("No changes");
    expect(body).toContain("+12 guests");
  });

  it.each([
    [
      1,
      "+1 guest, −1 guest, 1 guest updated, 1 guest moved, +1 household, 1 household renamed, −1 household, +1 event, 1 event updated, −1 event",
    ],
    [
      2,
      "+2 guests, −2 guests, 2 guests updated, 2 guests moved, +2 households, 2 households renamed, −2 households, +2 events, 2 events updated, −2 events",
    ],
  ])("counts %i of each in words that agree", async (n, words) => {
    const summary = {
      guestCreates: n,
      guestRemoves: n,
      guestUpdates: n,
      guestMoves: n,
      familyCreates: n,
      familyUpdates: n,
      familyRemoves: n,
      eventCreates: n,
      eventUpdates: n,
      eventRemoves: n,
    };
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ imports: [{ ...IMPORT_APPLIED, summary }], nextCursor: null }),
    );
    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();
    await waitFor(() => expect(screen.getByText(words)).toBeTruthy());
  });

  it("offers Revert on revertable applied entries and a note on aged-out ones", async () => {
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ imports: [EDITOR_APPLIED, EDITOR_AGED_OUT], nextCursor: null }),
    );

    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();

    await waitFor(() => expect(screen.getAllByRole("button", { name: /revert/i }).length).toBe(1));
    expect(document.body.textContent).toContain("Restore point no longer available");
  });

  it("does not revert when the confirm is declined", async () => {
    confirmMock.mockReturnValue(false);
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ imports: [EDITOR_APPLIED], nextCursor: null }),
    );

    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();
    await waitFor(() => expect(screen.getByRole("button", { name: /revert/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /revert/i }));

    expect(authFetchMock.mock.calls.length).toBe(1);
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("drops the cached RSVP replies once a revert lands, then reloads", async () => {
    await ensureRsvpsLoaded("wed_a", async () => ({ events: [], withBadges: true }));
    authFetchMock
      .mockResolvedValueOnce(jsonResponse({ imports: [EDITOR_APPLIED], nextCursor: null }))
      .mockResolvedValueOnce(jsonResponse({ reverted: true }))
      .mockResolvedValueOnce(jsonResponse({ imports: [], nextCursor: null }));

    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();
    await waitFor(() => expect(screen.getByRole("button", { name: /revert/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /revert/i }));

    await waitFor(() => expect(reloadMock).toHaveBeenCalled());
    expect(hasTableRsvps("wed_a")).toBe(false);
  });

  it("tells assistive tech the Revert button is busy while its revert is in flight", async () => {
    let land: (res: Response) => void = () => {};
    authFetchMock
      .mockResolvedValueOnce(jsonResponse({ imports: [EDITOR_APPLIED], nextCursor: null }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (land = resolve)));

    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();
    const button = await waitFor(() => screen.getByRole("button", { name: /^revert$/i }));
    expect(button.getAttribute("aria-busy")).not.toBe("true");

    fireEvent.click(button);
    await waitFor(() => expect(button.textContent).toBe("Reverting…"));
    expect(button.getAttribute("aria-busy")).toBe("true");

    land(jsonResponse({ error: "No" }, false, 409));
    await waitFor(() => expect(button.textContent).toBe("Revert"));
    expect(button.getAttribute("aria-busy")).not.toBe("true");
  });

  async function confirmTextFor(entry: object): Promise<string> {
    confirmMock.mockReturnValue(false);
    authFetchMock.mockResolvedValueOnce(jsonResponse({ imports: [entry], nextCursor: null }));
    render(() => <ChangeHistory weddingId="wed_a" />);
    openHistory();
    await waitFor(() => expect(screen.getByRole("button", { name: /revert/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /revert/i }));
    expect(confirmMock).toHaveBeenCalledTimes(1);
    return String(confirmMock.mock.calls[0]![0]);
  }

  it("names only the schedule when the change saved events", async () => {
    const text = await confirmTextFor({ ...EDITOR_APPLIED, scope: "events" });
    expect(text).toMatch(/events are restored/i);
    expect(text).toMatch(/added since are removed/i);
    expect(text).toMatch(/invited again/i);
    expect(text).toMatch(/no household or guest is added, removed or changed/i);
    expect(text).not.toMatch(/guests, households and events are restored/i);
  });

  it("names both halves for a two-sheet change, and for a row with no scope", async () => {
    const both = await confirmTextFor({ ...IMPORT_APPLIED, scope: "both" });
    expect(both).toMatch(/guests, households and events are restored/i);
    cleanup();
    confirmMock.mockClear();
    const legacy = await confirmTextFor(IMPORT_APPLIED);
    expect(legacy).toBe(both);
  });

  it("says the tasks linked to an event the change removed stay unlinked, and removed ones stay gone", async () => {
    const text = await confirmTextFor({
      ...EDITOR_APPLIED,
      scope: "events",
      summary: { eventRemoves: 1, linkedTasksKept: 2, linkedTasksRemoved: 1 },
    });
    expect(text).toMatch(
      /2 checklist tasks linked to an event this change removed stay unlinked, and 1 checklist task removed with its event is not restored\.$/,
    );
  });

  it("says one or the other when only one happened, and nothing about tasks when none did", async () => {
    const kept = await confirmTextFor({
      ...EDITOR_APPLIED,
      scope: "events",
      summary: { linkedTasksKept: 1, linkedTasksRemoved: 0 },
    });
    expect(kept).toMatch(
      /1 checklist task linked to an event this change removed stays unlinked\.$/,
    );
    expect(kept).not.toMatch(/not restored\.$/);
    cleanup();
    confirmMock.mockClear();
    const plain = await confirmTextFor({ ...EDITOR_APPLIED, scope: "events" });
    expect(plain).not.toMatch(/checklist/);
    expect(plain).toMatch(/discarded by the change are not restored\.$/);
    cleanup();
    confirmMock.mockClear();
    const removed = await confirmTextFor({
      ...EDITOR_APPLIED,
      scope: "events",
      summary: { linkedTasksKept: 0, linkedTasksRemoved: 2 },
    });
    expect(removed).toMatch(
      /are not restored\. 2 checklist tasks removed with their events are not restored\.$/,
    );
  });
});
