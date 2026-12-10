import { cleanup, fireEvent } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CalendarEntry } from "../../src/lib/calendar";
import { authState, fakeSession } from "../helpers/auth";
import { renderRouted } from "../helpers/router";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../helpers/auth");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../helpers/toast");
  return toastMock();
});

const mockFetchCalendar = vi.fn();
vi.mock("../../src/lib/calendar", async () => {
  const actual =
    await vi.importActual<typeof import("../../src/lib/calendar")>("../../src/lib/calendar");
  return {
    ...actual,
    fetchMyCalendar: (...args: unknown[]) => mockFetchCalendar(...args),
  };
});

const mockUpsert = vi.fn();
vi.mock("../../src/lib/rsvps", () => ({
  upsertMyRsvp: (...args: unknown[]) => mockUpsert(...args),
}));

const { default: CalendarPage } = await import("../../src/routes/calendar");

function entry(id: string, title: string, myStatus: CalendarEntry["myStatus"]): CalendarEntry {
  return {
    event: {
      id,
      title,
      description: null,
      location: null,
      venue: "The Vessel",
      category: "music",
      startTime: "2030-06-01T19:30:00.000Z",
      endTime: null,
      status: "upcoming",
      imageUrl: null,
      createdByProfileId: "usr_host",
      createdByName: "Kai Ito",
      createdByAvatar: null,
    },
    myStatus,
    isHost: false,
  };
}

describe("CalendarPage", () => {
  beforeEach(() => {
    authState.session = fakeSession();
    mockUpsert.mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    cleanup();
    mockFetchCalendar.mockReset();
    mockUpsert.mockReset();
  });

  it("keeps the timeline on screen while the calendar is read after a maybe is confirmed", async () => {
    mockFetchCalendar.mockResolvedValueOnce([entry("evt_1", "Jazz Night", "maybe")]);
    const { container, findByText, getByText, queryByText } = renderRouted(() => <CalendarPage />);
    await findByText("Jazz Night");

    const reread = Promise.withResolvers<CalendarEntry[]>();
    mockFetchCalendar.mockReturnValueOnce(reread.promise);
    fireEvent.click(getByText("I'm going"));

    await vi.waitFor(() => expect(container.querySelector('[aria-busy="true"]')).not.toBeNull());
    expect(queryByText("Jazz Night")).not.toBeNull();
    expect(queryByText("Loading your calendar…")).toBeNull();

    reread.resolve([entry("evt_1", "Jazz Night", "going")]);
    await vi.waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull());
    expect(getByText("Jazz Night")).toBeTruthy();
    expect(queryByText("Loading your calendar…")).toBeNull();
    expect(queryByText("Can you make it?")).toBeNull();
  });

  it("says the calendar could not be read when the read fails", async () => {
    mockFetchCalendar.mockRejectedValue(new Error("calendar down"));
    const { findByText, queryByText } = renderRouted(() => <CalendarPage />);
    expect(await findByText("Couldn't load your calendar.")).toBeTruthy();
    expect(queryByText("Loading your calendar…")).toBeNull();
    expect(queryByText("Nothing on your calendar yet.")).toBeNull();
  });
});
