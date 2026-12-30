import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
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
import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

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

const undone = (id: string, at: number, revertedAt: number, over: object = {}) =>
  change(id, at, { status: "reverted", revertedAt, ...over });

const confirm = vi.fn((_question?: string) => false);
const reload = vi.fn();

beforeEach(() => {
  confirm.mockReset().mockReturnValue(false);
  reload.mockReset();
  Object.defineProperty(window, "confirm", { configurable: true, value: confirm });
  vi.stubGlobal("location", { ...window.location, reload });
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  vi.unstubAllGlobals();
});

const list = (newestFirst: object[]) => Response.json({ imports: newestFirst, nextCursor: null });

async function history(newestFirst: object[]) {
  authFetchMock.mockResolvedValueOnce(list(newestFirst));
  render(() => <ChangeHistory weddingId="wed_a" />);
  const details = document.querySelector("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(newestFirst.length));
}

const rowOf = (id: string) => screen.getByText(id).closest("li")!;
const revert = (id: string) =>
  fireEvent.click(within(rowOf(id)).getByRole("button", { name: "Revert" }));

async function asked(newestFirst: object[], id: string): Promise<string> {
  await history(newestFirst);
  revert(id);
  return String(confirm.mock.calls[0]![0]).replace(
    / (Events are|Households, guests|Guests, households).*$/,
    "",
  );
}

describe("the revert question after an earlier revert", () => {
  const SEVEN = [
    change("e7", 70),
    change("e6", 60),
    change("e5", 50),
    change("e4", 40),
    undone("e3", 30, 80),
    change("e2", 20),
    change("e1", 10),
  ];

  it.each([
    ["e5", "Revert this change? This also brings back 2 changes to your events that were undone."],
    ["e4", "Revert this change? This also brings back 1 change to your events that was undone."],
    ["e2", "Revert this change?"],
    ["e1", "Revert this change? This also undoes 1 later change to your events."],
  ])("for %s leaves out what is undone already, and says what comes back", async (id, says) => {
    expect(await asked(SEVEN, id)).toBe(says);
  });

  it("counts changes stored since that revert, and both ways at once", async () => {
    expect(await asked([change("e8", 90), ...SEVEN], "e5")).toBe(
      "Revert this change? This also undoes 1 later change to your events. This also brings back 2 changes to your events that were undone.",
    );
  });

  it("says “other” where a change it undoes is not later", async () => {
    const rows = [change("third", 40), undone("second", 20, 50), undone("first", 10, 30)];
    expect(await asked(rows, "third")).toBe(
      "Revert this change? This also undoes 1 other change to your events.",
    );
  });

  it("keeps a half that a revert of the other half left alone", async () => {
    const rows = [
      change("sheet", 40, { scope: "both" }),
      change("guests", 30, { scope: "guests" }),
      undone("events", 20, 50),
      change("older", 10, { scope: "both" }),
    ];
    expect(await asked(rows, "guests")).toBe(
      "Revert this change? This also undoes 1 later change to your guest list.",
    );
  });

  it("names no half for a change to both", async () => {
    const rows = [change("sheet", 40, { scope: "both" }), undone("events", 20, 50)];
    expect(await asked(rows, "sheet")).toBe(
      "Revert this change? This also brings back 1 change that was undone.",
    );
  });
});

describe("a revert that is refused", () => {
  const REFUSED = [change("newer", 20), change("older", 10)];
  const answer = (body: object, status = 409) => Response.json(body, { status });
  const paths = () =>
    authFetchMock.mock.calls.map(([url]) => String(url).replace(/^.*\/changes\//, ""));

  beforeEach(() => confirm.mockReturnValue(true));

  it("for want of a restore point says so for good, whatever the list read after it says", async () => {
    await history(REFUSED);
    authFetchMock
      .mockResolvedValueOnce(answer({ error: "Gone", reason: "restore_point_gone" }))
      .mockResolvedValueOnce(list(REFUSED));
    revert("older");
    await screen.findByText(
      "This change can no longer be reverted, because its restore point is gone. Nothing was changed.",
    );
    expect(paths()).toEqual(["list", "revert", "list"]);
    expect(within(rowOf("older")).queryByRole("button")).toBeNull();
    expect(rowOf("older").textContent).toContain("Restore point no longer available");
    expect(within(rowOf("newer")).getByRole("button", { name: "Revert" })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it("for another reason gives the reason, over a list read again", async () => {
    await history(REFUSED);
    authFetchMock
      .mockResolvedValueOnce(answer({ error: "Another change is being saved." }))
      .mockResolvedValueOnce(list([change("co-host's", 30), ...REFUSED]));
    revert("older");
    await screen.findByText("co-host's");
    expect(await screen.findByText("Another change is being saved.")).toBeTruthy();
    expect(within(rowOf("older")).getByRole("button", { name: "Revert" })).toBeTruthy();
  });

  it("for too many in a minute asks for a wait, and still offers Revert", async () => {
    await history(REFUSED);
    authFetchMock.mockResolvedValueOnce(answer({ error: "Too many requests" }, 429));
    revert("older");
    await screen.findByText("Too many changes at once. Wait a minute and try again.");
    await waitFor(() =>
      expect(within(rowOf("older")).getByRole("button", { name: "Revert" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(paths()).toEqual(["list", "revert"]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps the reason where the list cannot be read again, and the rows it had", async () => {
    await history(REFUSED);
    authFetchMock
      .mockResolvedValueOnce(answer({}, 500))
      .mockResolvedValueOnce(answer({ error: "Could not load" }, 500));
    revert("older");
    await screen.findByText("Revert failed (500)");
    await waitFor(() =>
      expect(within(rowOf("older")).getByRole("button", { name: "Revert" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(screen.queryByText("Could not load")).toBeNull();
  });

  it("with no answer at all is read again too, since it may have gone through", async () => {
    await history(REFUSED);
    authFetchMock
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(list([change("newer", 20), undone("older", 10, 30)]));
    revert("older");
    await waitFor(() => expect(rowOf("older").textContent).toContain("Reverted"));
    expect(screen.getByText("offline")).toBeTruthy();
  });

  it("for a session that ended signs in again, and reads nothing", async () => {
    await history(REFUSED);
    authFetchMock.mockRejectedValueOnce(new Error("AuthExpiredError"));
    revert("older");
    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(paths()).toEqual(["list", "revert"]);
  });
});
