import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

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

import type { PickState } from "../../src/components/Bench";
import EventCard from "../../src/components/EventCard";
import { cardOf, openEvents, resetEventPage } from "../test-support/event-page";
import { createEventServer, eventRow } from "../test-support/event-server";

const RECEPTION = eventRow({
  id: "evt_1",
  name: "Reception",
  startAt: "2026-09-19T18:00:00+10:00",
  endAt: "2026-09-19T23:00:00+10:00",
});

async function words(over: Partial<typeof RECEPTION>) {
  await openEvents(createEventServer([{ ...RECEPTION, ...over }]));
  return cardOf("Reception").textContent;
}

afterEach(() => {
  cleanup();
  resetEventPage();
});

describe("an event's time on its card", () => {
  it("renders just the start time when endAt is the '' no-stated-end sentinel", async () => {
    const said = await words({ endAt: "" });
    expect(said).toContain("6 pm");
    expect(said).not.toMatch(/6 pm to|Invalid Date/);
  });

  it("still renders the full start–end range when endAt is set", async () => {
    expect(await words({ endAt: "2026-09-19T23:30:00+10:00" })).toContain("6 pm to 11:30 pm");
  });

  it("drops the end label for a non-empty but unparseable endAt (no Invalid Date)", async () => {
    const said = await words({ endAt: "not-a-date" });
    expect(said).toContain("6 pm");
    expect(said).not.toMatch(/6 pm to|Invalid Date|not-a-date/);
  });

  it("falls back to the bare start (no dangling dash) when the timezone is bad and endAt is ''", async () => {
    const said = await words({ endAt: "", timezone: "Not/AZone" });
    expect(said).toContain("6 pm");
    expect(said).not.toMatch(/6 pm to|Invalid Date/);
    expect(said).not.toContain(RECEPTION.startAt);
  });

  it("says the day an event ends on when it is not the one it starts on", async () => {
    expect(await words({ endAt: "2026-09-20T01:00:00+10:00" })).toContain(
      "6 pm to 1 am the next day",
    );
    cleanup();
    resetEventPage();
    expect(await words({ endAt: "2026-09-21T10:00:00+10:00" })).toContain(
      "6 pm to 10 am, 21 September",
    );
  });

  it.each([
    ["2026-09-19T12:05:00+10:00", "12:05 pm"],
    ["2026-09-19T00:30:00+10:00", "12:30 am"],
    ["2026-09-19", "No start time"],
  ])("reads a start of %s as %s", async (startAt, clock) => {
    await words({ startAt, endAt: "" });
    expect(cardOf("Reception").querySelector("p")).toHaveTextContent(clock);
  });

  it("puts the venue beside the time, and the address under them", async () => {
    await words({ venueName: "The Glasshouse", address: "124 Sample Avenue" });
    expect(screen.getByText(/6 pm to 11 pm/)).toHaveTextContent("6 pm to 11 pm · The Glasshouse");
    expect(screen.getByText("124 Sample Avenue")).toBeVisible();
  });

  it("says its own day where the list has no day headings, and the new one once it moves", () => {
    const [event, setEvent] = createSignal(RECEPTION);
    const pick = { id: () => null, pane: () => true } as unknown as PickState;
    render(() => <EventCard event={event()} pick={pick} tall replies="unread" places={{}} />);
    expect(screen.getByText(/6 pm to 11 pm/)).toHaveTextContent(/^Saturday 19 September, 6 pm/);
    setEvent({
      ...RECEPTION,
      startAt: "2026-09-20T18:00:00+10:00",
      endAt: "2026-09-20T23:00:00+10:00",
    });
    flush();
    expect(screen.getByText(/6 pm to 11 pm/)).toHaveTextContent(/^Sunday 20 September, 6 pm/);
  });
});
