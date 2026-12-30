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

import ChangePreview, { type ChangePlan } from "../../src/components/ChangePreview";
import ImportPanel from "../../src/components/ImportPanel";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const PLAN: ChangePlan = {
  eventCreates: [],
  eventUpdates: [{}, {}, {}, {}, {}, {}, {}, {}],
  eventRemoves: [],
  familyCreates: [],
  familyRemoves: [],
  guestCreates: [],
  guestUpdates: [],
  guestRemoves: [],
  eventLinkCreates: [],
  eventLinkRemoves: [],
  warnings: [],
};

beforeEach(() => {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, reload: vi.fn() },
  });
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
});

const updatedEvents = () =>
  [...screen.getByText("events").closest("tr")!.querySelectorAll("td")].map((td) => td.textContent);

const CASES = [
  ["the events that differ", 1, "1"],
  ["none, where none differ", 0, "0"],
  ["every event matched, from an API that does not say", undefined, "8"],
] as const;

describe("the events a preview counts as updated", () => {
  it.each(CASES)("are %s", (_which, eventsChanged, shown) => {
    render(() => (
      <ChangePreview
        plan={PLAN}
        eventsChanged={eventsChanged}
        warnings={[]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(updatedEvents()).toEqual(["events", "0", shown, "0"]);
  });
});

describe("the events an import counts as updated", () => {
  it.each(CASES)("are %s, in its preview and its notice", async (_which, eventsChanged, shown) => {
    authFetchMock
      .mockResolvedValueOnce(
        Response.json({
          changeId: "chg_1",
          scope: "events",
          warnings: [],
          clears: null,
          eventsChanged,
          plan: PLAN,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          summary: {
            changeId: "chg_1",
            eventsCreated: 0,
            eventsUpdated: 8,
            eventsRemoved: 0,
            familiesCreated: 0,
            familiesUpdated: 0,
            familiesRemoved: 0,
            guestsCreated: 0,
            guestsUpdated: 0,
            guestsRemoved: 0,
          },
        }),
      );
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["x"], "events.csv", { type: "text/csv" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    fireEvent.change(input);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const apply = await screen.findByRole("button", { name: "Apply import" });
    expect(updatedEvents()).toEqual(["events", "0", shown, "0"]);

    fireEvent.click(apply);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Applied"));
    expect(screen.getByRole("alert").textContent).toContain(`events: +0 / ~${shown} / -0`);
  });
});
