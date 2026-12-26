import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return { ...actual, apiUrl: (path: string) => `https://api.test${path}` };
});

import ImportPanel from "../../src/components/ImportPanel";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
});

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }));

function previewOf(households: number, extra: object = {}) {
  return Response.json({
    changeId: "chg_1",
    scope: "guests",
    warnings: [],
    clears: households > 0 ? { events: 0, households } : null,
    plan: {
      eventCreates: [],
      eventUpdates: [],
      eventRemoves: [],
      familyCreates: [],
      familyRemoves: rows(households),
      guestCreates: [],
      guestUpdates: [],
      guestRemoves: rows(households),
      eventLinkCreates: [],
      eventLinkRemoves: [],
      warnings: [],
    },
    ...extra,
  });
}

async function preview(response: Response) {
  authFetchMock.mockResolvedValueOnce(response);
  if (document.querySelector('input[type="file"]') === null) {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["x"], "guests.csv", { type: "text/csv" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    fireEvent.change(input);
  }
  const calls = authFetchMock.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  await waitFor(() => expect(authFetchMock.mock.calls.length).toBe(calls + 1));
  await waitFor(() => expect(apply()).toBeTruthy());
}

const apply = () => screen.getByRole("button", { name: "Apply import" }) as HTMLButtonElement;
const tick = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

async function appliedBody() {
  authFetchMock.mockResolvedValueOnce(Response.json({ error: "stop here" }, { status: 500 }));
  const calls = authFetchMock.mock.calls.length;
  fireEvent.click(apply());
  await waitFor(() => expect(authFetchMock.mock.calls.length).toBe(calls + 1));
  const [url, init] = authFetchMock.mock.calls[calls]!;
  expect(String(url)).toMatch(/\/changes\/apply$/);
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

describe("ImportPanel, for a sheet that deletes households", () => {
  it("names the number and waits for the tick, then sends the counts it showed", async () => {
    await preview(previewOf(3));
    expect(document.body.textContent).toContain(
      "This deletes 3 households, with their guests, RSVPs and invite codes.",
    );
    expect([tick("Delete 3 households").checked, apply().disabled]).toEqual([false, true]);

    fireEvent.click(tick("Delete 3 households"));
    await waitFor(() => expect(apply().disabled).toBe(false));
    expect(await appliedBody()).toEqual({
      changeId: "chg_1",
      confirmClears: { events: 0, households: 3 },
    });
  });

  it("speaks of one household as one", async () => {
    await preview(previewOf(1));
    expect(document.body.textContent).toContain(
      "This deletes 1 household, with its guests, RSVPs and invite codes.",
    );
    expect(tick("Delete 1 household").checked).toBe(false);
  });

  it("asks again on each preview", async () => {
    await preview(previewOf(3));
    fireEvent.click(tick("Delete 3 households"));
    await waitFor(() => expect(apply().disabled).toBe(false));
    await preview(previewOf(4));
    await waitFor(() =>
      expect([tick("Delete 4 households").checked, apply().disabled]).toEqual([false, true]),
    );
  });

  it("waits for both ticks when the sheet sets guest addresses too", async () => {
    await preview(previewOf(2, { emailAttestations: 1 }));
    fireEvent.click(tick("Delete 2 households"));
    await waitFor(() => expect(tick("Delete 2 households").checked).toBe(true));
    expect(apply().disabled).toBe(true);
    const other = screen
      .getAllByRole("checkbox")
      .find((box) => box !== tick("Delete 2 households"))!;
    fireEvent.click(other);
    await waitFor(() => expect(apply().disabled).toBe(false));
    fireEvent.click(tick("Delete 2 households"));
    await waitFor(() => expect(apply().disabled).toBe(true));
  });
});

describe("ImportPanel, for a sheet that deletes events", () => {
  const clearing = (events: number, households: number) =>
    previewOf(households, { clears: { events, households } });
  const says = () => document.body.textContent;

  it("names the number and waits for the tick, then sends the counts it showed", async () => {
    await preview(clearing(2, 0));
    expect(says()).toContain("This deletes 2 events, with their invitations and RSVPs.");
    expect(says()).not.toMatch(/deletes \d+ household/);
    expect([tick("Delete 2 events").checked, apply().disabled]).toEqual([false, true]);

    fireEvent.click(tick("Delete 2 events"));
    await waitFor(() => expect(apply().disabled).toBe(false));
    expect(await appliedBody()).toEqual({
      changeId: "chg_1",
      confirmClears: { events: 2, households: 0 },
    });
  });

  it("speaks of one event as one", async () => {
    await preview(clearing(1, 0));
    expect(says()).toContain("This deletes 1 event, with its invitations and RSVPs.");
    expect(tick("Delete 1 event").checked).toBe(false);
  });

  it("asks once for events and households together", async () => {
    await preview(clearing(1, 3));
    expect(says()).toContain("This deletes 1 event, with its invitations and RSVPs.");
    expect(says()).toContain(
      "This deletes 3 households, with their guests, RSVPs and invite codes.",
    );
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(apply().disabled).toBe(true);
    fireEvent.click(tick("Delete 1 event and 3 households"));
    await waitFor(() => expect(apply().disabled).toBe(false));
    expect(await appliedBody()).toEqual({
      changeId: "chg_1",
      confirmClears: { events: 1, households: 3 },
    });
  });
});

describe("ImportPanel, for a sheet that deletes no household", () => {
  it.each([
    ["says none", previewOf(0)],
    ["does not say", previewOf(0, { clears: undefined })],
  ])("asks nothing when the API %s", async (_, response) => {
    await preview(response);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(apply().disabled).toBe(false);
    expect(await appliedBody()).toEqual({ changeId: "chg_1" });
  });
});
