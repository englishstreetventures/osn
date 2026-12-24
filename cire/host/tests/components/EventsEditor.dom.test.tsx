import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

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

const invalidateEventsMock = vi.hoisted(() => vi.fn());
const markEventsStaleMock = vi.hoisted(() => vi.fn());
const invalidateGuestsMock = vi.hoisted(() => vi.fn());
const invalidateHouseholdsMock = vi.hoisted(() => vi.fn());

vi.mock("../../src/lib/events-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invalidateEvents: invalidateEventsMock,
  markEventsStale: markEventsStaleMock,
}));
vi.mock("../../src/lib/guests-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invalidateGuests: invalidateGuestsMock,
}));
vi.mock("../../src/lib/households-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invalidateHouseholds: invalidateHouseholdsMock,
}));

const scheduleChangedMock = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/schedule-changed", () => ({ scheduleChanged: scheduleChangedMock }));

const { haptic } = vi.hoisted(() => ({ haptic: vi.fn() }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic }));

import EventsEditor from "../../src/components/EventsEditor";
import { __resetEventsCache, eventsFailedAccessor } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import { confirmNavigation } from "../../src/lib/unsaved-guard";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastSuccess,
} from "../test-support/mocks";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const HEAD = "rev_head";

const EMPTY_PREVIEW = {
  changeId: "chg_fallback",
  baseRevision: HEAD,
  warnings: [],
  plan: {
    eventCreates: [],
    eventUpdates: [],
    eventRemoves: [],
    familyCreates: [],
    familyUpdates: [],
    familyRemoves: [],
    guestCreates: [],
    guestUpdates: [],
    guestRemoves: [],
    eventLinkCreates: [],
    eventLinkRemoves: [],
    warnings: [],
  },
};

function fallback(url: unknown) {
  const u = String(url);
  if (u.endsWith("/changes/head")) return json({ revision: HEAD });
  if (u.endsWith("/changes/preview")) return json(EMPTY_PREVIEW);
  return json({});
}

const EVENTS = [
  {
    id: "evt_1",
    name: "Ceremony",
    slug: "ceremony",
    sortOrder: 0,
    startAt: "2026-11-14T15:00:00+11:00",
    endAt: "2026-11-14T17:00:00+11:00",
    timezone: "Australia/Sydney",
    address: "St Mary's",
    description: "",
    dressCodeDescription: null,
    dressCodePalette: null,
    pinterestUrl: null,
    mapsUrl: null,
    imageUrl: null,
    imageCrop: null,
  },
  {
    id: "evt_2",
    name: "Reception",
    slug: "reception",
    sortOrder: 1,
    startAt: "2026-11-14T18:00:00+11:00",
    endAt: "",
    timezone: "Australia/Sydney",
    address: "The Grounds",
    description: "",
    dressCodeDescription: null,
    dressCodePalette: null,
    pinterestUrl: null,
    mapsUrl: null,
    imageUrl: null,
    imageCrop: null,
  },
];

const GUESTS = [
  {
    guestId: "g_1",
    familyId: "fam_a",
    publicId: "SHARMA-KITE-77Q2",
    familyName: "Sharma",
    firstName: "Ada",
    lastName: "Sharma",
    nickname: null,
    events: ["evt_1"],
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
  },
];

const HOUSEHOLDS = [
  {
    familyId: "fam_a",
    publicId: "SHARMA-KITE-77Q2",
    familyName: "Sharma",
    guestCount: 1,
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
  },
];

function primeLoad() {
  authFetchMock.mockImplementation((url: string) => {
    if (String(url).endsWith("/events")) return Promise.resolve(json(EVENTS));
    if (String(url).endsWith("/guests")) return Promise.resolve(json(GUESTS));
    if (String(url).endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
    return Promise.resolve(fallback(url));
  });
}

beforeEach(() => {
  Object.defineProperty(window, "confirm", {
    configurable: true,
    value: vi.fn().mockReturnValue(true),
  });
});

const drawerGone = () =>
  waitFor(() => expect(document.querySelector('dialog[aria-label="Edit event"]')).toBeNull());

describe("EventsEditor", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    __resetGuestsCache();
    __resetHouseholdsCache();
    __resetEventsCache();
    invalidateEventsMock.mockReset();
    markEventsStaleMock.mockReset();
    invalidateGuestsMock.mockReset();
    invalidateHouseholdsMock.mockReset();
  });

  it("renders the events in schedule order", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
    expect(screen.getByText("Reception")).toBeTruthy();
  });

  it.each(["Done", "Close"])("buzzes dismiss once when the drawer closes on %s", async (name) => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByLabelText("Venue name")).toBeTruthy());
    haptic.mockClear();

    fireEvent.click(screen.getByRole("button", { name }));
    await drawerGone();

    expect(haptic.mock.calls).toEqual([["dismiss"]]);
  });

  it("mounting reads the change head, then /events only — not /guests or /households", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    const urls = authFetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toBe("https://api.test/api/organiser/weddings/wed_a/changes/head");
    expect(urls.some((u) => u.endsWith("/events"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/guests"))).toBe(false);
    expect(urls.some((u) => u.endsWith("/households"))).toBe(false);
    expect(markEventsStaleMock).toHaveBeenCalledWith("wed_a");
    expect(invalidateEventsMock).not.toHaveBeenCalled();
  });

  it("saving posts scope: 'events' to changes/preview", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Edit event/i })).toBeTruthy());
    fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "Wedding Ceremony" } });

    const save = await waitFor(
      () => screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement,
    );
    fireEvent.click(save);
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/preview"))).toBe(
        true,
      ),
    );
    const body = JSON.parse(
      authFetchMock.mock.calls.find((c) => String(c[0]).endsWith("/changes/preview"))![1].body,
    );
    expect(body.scope).toBe("events");
    expect(body.removeManual).toBe(true);
    expect(body.baseRevision).toBe(HEAD);
  });

  it("edits the venue name and the description, and sends a cleared venue name as null", async () => {
    authFetchMock.mockImplementation((url: string) => {
      if (String(url).endsWith("/events")) {
        return Promise.resolve(
          json([
            { ...EVENTS[0], description: "Mass at 3." },
            { ...EVENTS[1], venueName: "The Grounds of Alexandria" },
          ]),
        );
      }
      return Promise.resolve(fallback(url));
    });
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    const edit = (i: number) =>
      fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[i]!);
    const done = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await drawerGone();
    };

    edit(0);
    await waitFor(() => expect(screen.getByLabelText("Venue name")).toBeTruthy());
    const venue = screen.getByLabelText("Venue name") as HTMLInputElement;
    const description = screen.getByLabelText("Description", {
      exact: true,
    }) as HTMLTextAreaElement;
    expect(venue.value).toBe("");
    expect(description.value).toBe("Mass at 3.");
    fireEvent.input(venue, { target: { value: "St Mary's Hall" } });
    fireEvent.input(description, { target: { value: "Mass at 3.\nDrinks after." } });
    await done();

    edit(1);
    await waitFor(() =>
      expect((screen.getByLabelText("Venue name") as HTMLInputElement).value).toBe(
        "The Grounds of Alexandria",
      ),
    );
    fireEvent.input(screen.getByLabelText("Venue name"), { target: { value: "" } });
    await done();

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/preview"))).toBe(
        true,
      ),
    );
    const body = JSON.parse(
      authFetchMock.mock.calls.find((c) => String(c[0]).endsWith("/changes/preview"))![1].body,
    );
    expect(body.desiredState.events[0]).toMatchObject({
      venueName: "St Mary's Hall",
      description: "Mass at 3.\nDrinks after.",
    });
    expect(body.desiredState.events[1]).toMatchObject({ venueName: null, description: "" });
  });

  it("opens the drawer and edits an event name", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Edit event/i })).toBeTruthy());

    const nameField = screen.getByLabelText("Event name") as HTMLInputElement;
    expect(nameField.value).toBe("Ceremony");
    fireEvent.input(nameField, { target: { value: "Wedding Ceremony" } });

    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());
  });

  it("blocks save with an inline drawer error when a required field is blanked", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByLabelText("Event name")).toBeTruthy());
    fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "" } });

    await waitFor(() => expect(screen.getByText(/Event name is required/i)).toBeTruthy());
    const save = screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  it("exposes a focusable drag handle per event instead of arrow controls", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Reception")).toBeTruthy());

    expect(screen.getByRole("button", { name: /Reorder Ceremony, position 1 of 2/i })).toBeTruthy();
    const grip = screen.getByRole("button", { name: /Reorder Reception, position 2 of 2/i });
    expect(grip.tagName).toBe("BUTTON");
    const hintId = grip.getAttribute("aria-describedby")!;
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId)?.textContent).toMatch(
      /press the up and down arrow keys/i,
    );
    expect(screen.getByText(/press the up and down arrow keys/i)).toBeTruthy();

    const srUp = screen.getByRole("button", { name: /Move Reception up/i });
    expect(srUp.className).toContain("sr-only");
    expect(srUp.className).toContain("focus:not-sr-only");
    expect(screen.queryByText("▲")).toBeNull();
    expect(screen.queryByText("▼")).toBeNull();
    expect(
      (screen.getByRole("button", { name: /Move Ceremony up/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((srUp as HTMLButtonElement).disabled).toBe(false);
  });

  it("adds a new event via Add event", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Add event/i }));
    await waitFor(() => expect(screen.getByText(/saved on apply/i)).toBeTruthy());
  });

  it("asks before deleting an event that has no name yet, calling it this event", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Add event/i }));
    await waitFor(() => expect(screen.getByText(/saved on apply/i)).toBeTruthy());
    fireEvent.click(screen.getAllByRole("button", { name: /^Delete$/i }).at(-1)!);
    expect(window.confirm).toHaveBeenLastCalledWith(
      "Delete \"this event\"? Any RSVPs for it are discarded, every seating plan for it is deleted and its uploaded image is removed. You'll confirm the full impact before it's applied.",
    );
  });

  it("keeps a start date picked before any time is typed", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Add event/i }));
    await waitFor(() => expect(screen.getByText(/saved on apply/i)).toBeTruthy());

    fireEvent.click(screen.getByLabelText(/Start date, no date set/i));
    const grid = await waitFor(() => screen.getAllByRole("grid")[0]!);
    const today = grid.querySelector<HTMLButtonElement>('[aria-current="date"]')!;
    const pickedLabel = today.getAttribute("aria-label")!;
    fireEvent.click(today);

    await waitFor(() => expect(screen.getByLabelText(`Start date: ${pickedLabel}`)).toBeTruthy());
    expect(screen.getByText(/Start time is required/i)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("carries a new event from picked-date to a full zone-derived timestamp", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-01T09:00:00+11:00"));
    onTestFinished(() => {
      vi.useRealTimers();
    });

    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Add event/i }));
    await waitFor(() => expect(screen.getByText(/saved on apply/i)).toBeTruthy());
    fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "Mehendi" } });

    fireEvent.change(screen.getByLabelText("Timezone"), {
      target: { value: "Australia/Sydney" },
    });
    fireEvent.click(screen.getByLabelText(/Start date, no date set/i));
    const grid = await waitFor(() => screen.getAllByRole("grid")[0]!);
    fireEvent.click(within(grid).getByRole("gridcell", { name: /14 November 2026/ }));
    await waitFor(() => expect(screen.getByText(/Start time is required/i)).toBeTruthy());

    fireEvent.input(screen.getByLabelText("Start time"), { target: { value: "11:30" } });

    await waitFor(() => expect(screen.getByText(/Sat, 14 Nov 2026 · 11:30 am/)).toBeTruthy());
    expect(screen.queryByText(/\+11:00/)).toBeNull();
    expect(screen.queryByText(/Start time is required/i)).toBeNull();

    const save = screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);

    fireEvent.click(save);
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/preview"))).toBe(
        true,
      ),
    );
    const body = JSON.parse(
      authFetchMock.mock.calls.find((c) => String(c[0]).endsWith("/changes/preview"))![1].body,
    );
    const mehendi = body.desiredState.events.find(
      (e: { name: string }) => e.name === "Mehendi",
    ) as { startAt: string };
    expect(mehendi.startAt).toBe("2026-11-14T11:30:00+11:00");
  });

  it("treats a half-filled End the same way, and clearing it re-opens the save", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByLabelText("End time")).toBeTruthy());
    fireEvent.input(screen.getByLabelText("End time"), { target: { value: "" } });

    await waitFor(() => expect(screen.getByText(/End time is required/i)).toBeTruthy());
    expect(
      (screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.click(screen.getByLabelText(/^End date:/i));
    fireEvent.click(await waitFor(() => screen.getByText("Clear date")));
    await waitFor(() => expect(screen.queryByText(/End time is required/i)).toBeNull());
    expect(
      (screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("offers a timezone dropdown seeded with the organiser's own zone, not a UTC offset", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Add event/i }));
    const zone = (await waitFor(() => screen.getByLabelText("Timezone"))) as HTMLSelectElement;
    expect(zone.tagName).toBe("SELECT");
    expect(zone.value).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(screen.queryByLabelText(/UTC offset/i)).toBeNull();
  });

  it("derives the offset from the chosen zone and the event's own date, for BOTH ends", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    const zone = (await waitFor(() => screen.getByLabelText("Timezone"))) as HTMLSelectElement;
    fireEvent.change(zone, { target: { value: "Australia/Brisbane" } });

    await waitFor(() =>
      expect(screen.getByText(/Sat, 14 Nov 2026 · 3:00 pm – 5:00 pm/)).toBeTruthy(),
    );
    expect((screen.getByLabelText("Start time") as HTMLInputElement).value).toBe("15:00");
    expect((screen.getByLabelText("End time") as HTMLInputElement).value).toBe("17:00");
    expect(zone.value).toBe("Australia/Brisbane");

    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "genesis",
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [],
              eventRemoves: [],
              familyCreates: [],
              familyUpdates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
            },
          }),
        );
      }
      return Promise.resolve(fallback(url));
    });
    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/preview"))).toBe(
        true,
      ),
    );
    const body = JSON.parse(
      authFetchMock.mock.calls.find((c) => String(c[0]).endsWith("/changes/preview"))![1].body,
    );
    const ceremony = body.desiredState.events.find(
      (e: { name: string }) => e.name === "Ceremony",
    ) as { startAt: string; endAt: string; timezone: string };
    expect(ceremony.startAt).toBe("2026-11-14T15:00:00+10:00");
    expect(ceremony.endAt).toBe("2026-11-14T17:00:00+10:00");
    expect(ceremony.timezone).toBe("Australia/Brisbane");
  });

  it("keeps an unresolvable stored zone's wall clock, and asks for a zone once a time is edited", async () => {
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) {
        return Promise.resolve(
          json([
            { ...EVENTS[0], timezone: "AEST", startAt: "2026-11-14T15:00:00+10:00", endAt: "" },
          ]),
        );
      }
      if (u.endsWith("/guests")) return Promise.resolve(json([]));
      if (u.endsWith("/households")) return Promise.resolve(json([]));
      if (u.endsWith("/changes/preview")) return Promise.resolve(json({}, 500));
      return Promise.resolve(fallback(url));
    });
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    const zone = (await waitFor(() => screen.getByLabelText("Timezone"))) as HTMLSelectElement;
    expect(zone.value).toBe("AEST");
    expect(
      screen.getByText(/These saved details need fixing/).closest("div")!.textContent,
    ).toContain("Choose a timezone from the list.");

    fireEvent.input(screen.getByLabelText("Start time"), { target: { value: "16:00" } });
    await waitFor(() => expect(screen.getByText(/2026-11-14 16:00/)).toBeTruthy());
    expect(screen.queryByText(/\+10:00/)).toBeNull();

    const hint = document.getElementById(zone.getAttribute("aria-describedby")!)!;
    expect(hint.textContent).toBe("Times below are local to AEST.");

    expect(screen.queryByText(/These saved details need fixing/)).toBeNull();
    expect(screen.getByText("Choose a timezone from the list.")).toBeTruthy();
    const save = screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(zone, { target: { value: "Australia/Sydney" } });
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/preview"))).toBe(
        true,
      ),
    );
    const body = JSON.parse(
      authFetchMock.mock.calls.find((c) => String(c[0]).endsWith("/changes/preview"))![1].body,
    );
    expect(body.desiredState.events[0]).toMatchObject({
      startAt: "2026-11-14T16:00:00+11:00",
      timezone: "Australia/Sydney",
    });
  });

  it("leaves a stored End it cannot read as it is when the zone changes", async () => {
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) return Promise.resolve(json([{ ...EVENTS[0], endAt: "late" }]));
      if (u.endsWith("/guests")) return Promise.resolve(json([]));
      if (u.endsWith("/households")) return Promise.resolve(json([]));
      if (u.endsWith("/changes/preview")) return Promise.resolve(json({}, 500));
      return Promise.resolve(fallback(url));
    });
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    fireEvent.change(await waitFor(() => screen.getByLabelText("Timezone")), {
      target: { value: "Australia/Brisbane" },
    });
    const save = (await waitFor(() =>
      screen.getByRole("button", { name: /Save changes/i }),
    )) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/preview"))).toBe(
        true,
      ),
    );
    const body = JSON.parse(
      authFetchMock.mock.calls.find((c) => String(c[0]).endsWith("/changes/preview"))![1].body,
    );
    expect(body.desiredState.events[0]).toMatchObject({
      startAt: "2026-11-14T15:00:00+10:00",
      endAt: "late",
      timezone: "Australia/Brisbane",
    });
  });

  it("saves around an event stored before the checks, says what to fix, and holds a changed field", async () => {
    const legacy = {
      ...EVENTS[0]!,
      name: "",
      startAt: "2026-11-14T15:00",
      endAt: "2026-11-14T17:00",
      timezone: "AEST",
    };
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) return Promise.resolve(json([legacy, EVENTS[1]]));
      if (u.endsWith("/guests")) return Promise.resolve(json([]));
      if (u.endsWith("/households")) return Promise.resolve(json([]));
      if (u.endsWith("/changes/preview")) return Promise.resolve(json({}, 500));
      return Promise.resolve(fallback(url));
    });
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Reception")).toBeTruthy());

    expect(screen.getByText("Saved details need fixing — open it to see them.")).toBeTruthy();
    expect(screen.queryByText(/This event has errors/)).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[1]!);
    fireEvent.input(await waitFor(() => screen.getByLabelText("Address")), {
      target: { value: "The Old Grounds" },
    });
    const save = (await waitFor(() =>
      screen.getByRole("button", { name: /Save changes/i }),
    )) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/preview"))).toBe(
        true,
      ),
    );
    const body = JSON.parse(
      authFetchMock.mock.calls.find((c) => String(c[0]).endsWith("/changes/preview"))![1].body,
    );
    expect(body.desiredState.events[0]).toMatchObject({
      name: "",
      startAt: "2026-11-14T15:00",
      endAt: "2026-11-14T17:00",
      timezone: "AEST",
    });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await drawerGone();

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    const warning = (
      await waitFor(() => screen.getByText(/These saved details need fixing/))
    ).closest("div")!;
    for (const message of [
      "Event name is required.",
      "Re-enter the start time.",
      "Re-enter the end time.",
      "Choose a timezone from the list.",
    ]) {
      expect(warning.textContent).toContain(message);
    }

    fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "   " } });
    await waitFor(() => expect(save.disabled).toBe(true));
    expect(screen.getByText(/Fix 1 error before saving/)).toBeTruthy();
    expect(screen.getByText("This event has errors — open it to fix them.")).toBeTruthy();
    expect(screen.queryByText("Saved details need fixing — open it to see them.")).toBeNull();
    expect(screen.getByText(/These saved details need fixing/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Timezone"), { target: { value: "Australia/Sydney" } });
    await waitFor(() => expect(screen.queryByText(/These saved details need fixing/)).toBeNull());
    expect(screen.getByText("Event name is required.")).toBeTruthy();
  });

  it("shows an empty zone as empty, not as the first zone in the database", async () => {
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) return Promise.resolve(json([{ ...EVENTS[0], timezone: "" }]));
      if (u.endsWith("/guests")) return Promise.resolve(json([]));
      if (u.endsWith("/households")) return Promise.resolve(json([]));
      return Promise.resolve(fallback(url));
    });
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    const zone = (await waitFor(() => screen.getByLabelText("Timezone"))) as HTMLSelectElement;
    expect(zone.value).toBe("");
    expect(screen.getByText("Select a timezone…")).toBeTruthy();
    expect(screen.getByText(/Timezone is required/i)).toBeTruthy();
  });

  it("spells the zone out with its abbreviation, and never with a UTC offset", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() =>
      expect(screen.getByText("Times below are local to Australia/Sydney (AEDT).")).toBeTruthy(),
    );

    fireEvent.change(screen.getByLabelText("Timezone"), {
      target: { value: "Australia/Brisbane" },
    });
    await waitFor(() =>
      expect(screen.getByText("Times below are local to Australia/Brisbane (AEST).")).toBeTruthy(),
    );
    expect(document.body.textContent).not.toMatch(/UTC[+-]\d{2}:\d{2}/);
    expect(document.body.textContent).not.toMatch(/T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}/);
  });

  it("runs the save flow: preview → shared modal → apply → toast", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByLabelText("Event name")).toBeTruthy());
    fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "Wedding Ceremony" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "genesis",
            clears: null,
            warnings: ["1 event will be updated."],
            plan: {
              eventCreates: [],
              eventUpdates: [{}],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: ["1 event will be updated."],
            },
          }),
        );
      }
      if (u.endsWith("/changes/apply"))
        return Promise.resolve(json({ summary: { changeId: "chg_1" } }));
      if (u.endsWith("/events"))
        return Promise.resolve(json([{ ...EVENTS[0], name: "Wedding Ceremony" }, EVENTS[1]]));
      if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
      if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: /Review changes before applying/i })).toBeTruthy(),
    );
    expect(screen.getByText(/1 event will be updated/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/apply"))).toBe(
        true,
      ),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(toastSuccess.mock.calls[0]![0]).toMatch(/saved/i);

    const applyCall = authFetchMock.mock.calls.find((c) =>
      String(c[0]).endsWith("/changes/apply"),
    )!;
    expect(JSON.parse(String((applyCall[1] as RequestInit).body))).toEqual({ changeId: "chg_1" });
  });

  it("sends the linked tasks the organiser chose to remove, and has the checklist and run sheet read again", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByLabelText("Event name")).toBeTruthy());
    fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "Wedding Ceremony" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "genesis",
            clears: null,
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [],
              eventRemoves: [{ id: "evt_rec", name: "Reception" }],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
              linkedTasks: [
                {
                  id: "tsk_cake",
                  title: "Set up the cake table",
                  eventId: "evt_rec",
                  frozenRunAt: "2099-06-20T17:00:00+10:00",
                  frozenTimezone: "Australia/Sydney",
                },
              ],
            },
          }),
        );
      }
      if (u.endsWith("/changes/apply"))
        return Promise.resolve(json({ summary: { changeId: "chg_1" } }));
      if (u.endsWith("/events")) return Promise.resolve(json([EVENTS[0]]));
      if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
      if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() => expect(screen.getByText("Set up the cake table")).toBeTruthy());
    fireEvent.click(screen.getByRole("checkbox", { name: /Also remove this task/i }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const applyCall = authFetchMock.mock.calls.find((c) =>
      String(c[0]).endsWith("/changes/apply"),
    )!;
    expect(JSON.parse(String((applyCall[1] as RequestInit).body))).toEqual({
      changeId: "chg_1",
      removeLinkedTasks: ["tsk_cake"],
    });
    expect(scheduleChangedMock).toHaveBeenCalledWith("wed_a");
  });

  it("apply invalidates events and guests, but NOT households (T-S2)", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByLabelText("Event name")).toBeTruthy());
    fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "Wedding Ceremony" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "genesis",
            warnings: ["1 event will be updated."],
            plan: {
              eventCreates: [],
              eventUpdates: [{}],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: ["1 event will be updated."],
            },
          }),
        );
      }
      if (u.endsWith("/changes/apply"))
        return Promise.resolve(json({ summary: { changeId: "chg_1" } }));
      if (u.endsWith("/events"))
        return Promise.resolve(json([{ ...EVENTS[0], name: "Wedding Ceremony" }, EVENTS[1]]));
      if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
      if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: /Review changes before applying/i })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());

    expect(invalidateEventsMock).toHaveBeenCalledWith("wed_a");
    expect(invalidateGuestsMock).toHaveBeenCalledWith("wed_a");
    expect(invalidateHouseholdsMock).not.toHaveBeenCalled();
  });

  async function applyRenameAgainst409(applyBody: unknown) {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByLabelText("Event name")).toBeTruthy());
    fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "Wedding Ceremony" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "genesis",
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [{}, {}],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
          }),
        );
      }
      if (u.endsWith("/changes/apply")) return Promise.resolve(json(applyBody, 409));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: /Review changes before applying/i })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
  }

  it("says an event that ends before it starts as a warning notice in the save bar", async () => {
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) {
        return Promise.resolve(json([{ ...EVENTS[0], endAt: "2026-11-14T14:00:00+11:00" }]));
      }
      return Promise.resolve(fallback(url));
    });
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    fireEvent.input(await waitFor(() => screen.getByLabelText("Event name")), {
      target: { value: "Wedding Ceremony" },
    });

    const words = await waitFor(() =>
      screen.getByText(/"Wedding Ceremony" ends before it starts\./),
    );
    expect(words.parentElement!.textContent).toMatch(/^Warning: "Wedding Ceremony" ends before/);
  });

  it("surfaces a 409 apply as a re-preview prompt", async () => {
    await applyRenameAgainst409({ error: "State changed — re-preview" });
    await waitFor(() => expect(screen.getByText("State changed — re-preview")).toBeTruthy());
  });

  it("offers to reload with the edits kept when the apply finds the head has moved", async () => {
    await applyRenameAgainst409({ error: "State changed — re-preview", reason: "head_moved" });
    await waitFor(() =>
      expect(screen.getByText(/Someone else changed the schedule/i)).toBeTruthy(),
    );
    const failure = screen
      .getAllByRole("alert")
      .find((alert) => /Someone else changed the schedule/.test(alert.textContent ?? ""))!;
    const reload = within(failure.parentElement!).getByRole("button", {
      name: /Reload and keep my edits/i,
    });
    expect(failure.contains(reload)).toBe(false);
    expect(screen.queryByRole("dialog", { name: /Review changes before applying/i })).toBeNull();
  });

  it("shows the missing-scope 409 verbatim, not the co-host wording", async () => {
    await applyRenameAgainst409({ error: "Change is missing its scope — re-preview" });
    await waitFor(() =>
      expect(screen.getByText("Change is missing its scope — re-preview")).toBeTruthy(),
    );
    expect(screen.queryByText(/changed elsewhere/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Reload and keep my edits/i })).toBeNull();
  });

  it("falls back to the co-host wording when a 409 carries no message", async () => {
    await applyRenameAgainst409({});
    await waitFor(() => expect(screen.getByText(/changed elsewhere/i)).toBeTruthy());
  });

  it("closes an expired preview and asks for Save again, not a reload", async () => {
    await applyRenameAgainst409({
      error: "This preview has expired — preview the change again",
      reason: "preview_expired",
    });
    await waitFor(() =>
      expect(screen.getByText(/Press Save changes to preview your edits again/)).toBeTruthy(),
    );
    expect(screen.getByRole("alert").textContent).toMatch(
      /Press Save changes to preview your edits again/,
    );
    expect(screen.queryByRole("dialog", { name: /Review changes before applying/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reload and keep my edits/i })).toBeNull();
    expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy();
  });

  it("deletes an event after a confirm", async () => {
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Reception")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Delete$/i })[1]!);
    expect(window.confirm).toHaveBeenLastCalledWith(
      "Delete \"Reception\"? Any RSVPs for it are discarded, every seating plan for it is deleted and its uploaded image is removed. You'll confirm the full impact before it's applied.",
    );
    await waitFor(() => expect(screen.queryByText("Reception")).toBeNull());
    expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy();
  });

  it("guards navigation and tab-close while the draft is dirty", async () => {
    primeLoad();
    const add = vi.spyOn(window, "addEventListener");
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Reception")).toBeTruthy());

    const beforeUnloadAdds = () => add.mock.calls.filter((c) => c[0] === "beforeunload").length;
    expect(confirmNavigation()).toBe(true);
    expect(beforeUnloadAdds()).toBe(0);

    fireEvent.click(screen.getAllByRole("button", { name: /^Delete$/i })[1]!);
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);
    expect(confirmNavigation()).toBe(false);
    expect(confirmSpy).toHaveBeenCalled();
    vi.unstubAllGlobals();

    await waitFor(() => expect(beforeUnloadAdds()).toBe(1));
    add.mockRestore();

    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull());
    expect(leave()).toBe(false);
  });

  async function renameAndPreview(
    onApply: (body: Record<string, unknown>) => Response,
    extra = {},
  ) {
    primeLoad();
    const view = render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
    fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
    await waitFor(() => expect(screen.getByLabelText("Event name")).toBeTruthy());
    fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "Wedding Ceremony" } });
    const save = await waitFor(() => screen.getByRole("button", { name: /Save changes/i }));

    let applied = false;
    authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: HEAD,
            warnings: [],
            clears: null,
            plan: {
              eventCreates: [],
              eventUpdates: [{}],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
            ...extra,
          }),
        );
      }
      if (u.endsWith("/changes/apply")) {
        applied = true;
        return Promise.resolve(onApply(JSON.parse(String(init?.body))));
      }
      if (applied) return Promise.resolve(json({ error: "Internal error" }, 500));
      return Promise.resolve(fallback(url));
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: /Review changes before applying/i })).toBeTruthy(),
    );
    return view;
  }

  it("drops the draft when the reload after a successful apply fails, and re-seeds on remount", async () => {
    const first = await renameAndPreview(() => json({ summary: { changeId: "chg_1" } }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() =>
      expect(screen.getByText(/Saved, but the editor could not reload/i)).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
    expect(screen.queryByText("Wedding Ceremony")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add event/i })).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(confirmNavigation()).toBe(true);

    first.unmount();
    primeLoad();
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
  });

  it("drops the draft before signing in again when the reload finds the session expired", async () => {
    await renameAndPreview(() => json({ summary: { changeId: "chg_1" } }));
    const answer = authFetchMock.getMockImplementation()!;
    let applied = false;
    authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (applied) return Promise.reject(new Error("AuthExpiredError"));
      if (String(url).endsWith("/changes/apply")) applied = true;
      return answer(url, init);
    });
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
    expect(screen.queryByText("Wedding Ceremony")).toBeNull();
    expect(confirmNavigation()).toBe(true);
  });

  it("shows a load error, not a draft, when the head cannot be read", async () => {
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/head"))
        return Promise.resolve(json({ error: "Internal error" }, 500));
      if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
      return Promise.resolve(fallback(url));
    });
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText(/Could not load the schedule/i)).toBeTruthy());
    expect(eventsFailedAccessor("wed_a")()).toBe(true);
    expect(screen.queryByRole("button", { name: /^Edit$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add event/i })).toBeNull();
  });

  it("reloads with the organiser's edits kept when the draft is older than the head", async () => {
    markEventsStaleMock.mockImplementation(() => __resetEventsCache());
    let head = "rev_1";
    let rows = EVENTS;
    const posted: Record<string, unknown>[] = [];
    authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/changes/head")) return Promise.resolve(json({ revision: head }));
      if (u.endsWith("/events")) return Promise.resolve(json(rows));
      if (u.endsWith("/changes/preview")) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        posted.push(body);
        if (body.baseRevision === "rev_1") {
          head = "rev_2";
          rows = [
            { ...EVENTS[0]!, name: "Church Ceremony" },
            EVENTS[1]!,
            { ...EVENTS[1]!, id: "evt_3", name: "Mehendi", slug: "mehendi", sortOrder: 2 },
          ];
          return Promise.resolve(
            json({ error: "State changed — reload the editor", reason: "stale_draft" }, 409),
          );
        }
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "rev_2",
            warnings: [],
            clears: null,
            plan: {
              eventCreates: [],
              eventUpdates: [],
              eventRemoves: [],
              familyCreates: [],
              familyUpdates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
          }),
        );
      }
      return Promise.resolve(fallback(url));
    });
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
    fireEvent.click(screen.getAllByRole("button", { name: /^Delete$/i })[1]!);
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));

    await waitFor(() =>
      expect(screen.getByText(/Someone else changed the schedule/i)).toBeTruthy(),
    );
    expect(screen.queryByRole("dialog", { name: /Review changes before applying/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Reload and keep my edits/i }));

    await waitFor(() => expect(screen.getByText("Mehendi")).toBeTruthy());
    expect(screen.getByText("Church Ceremony")).toBeTruthy();
    expect(screen.queryByText("Reception")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]!.baseRevision).toBe("rev_2");
    const wire = posted[1]!.desiredState as { events: { id?: string; name: string }[] };
    expect(wire.events.map((e) => [e.id, e.name])).toEqual([
      ["evt_1", "Church Ceremony"],
      ["evt_3", "Mehendi"],
    ]);
  });

  it("saves again with the head read after the last save", async () => {
    let heads = ["rev_1", "rev_2"];
    const posted: Record<string, unknown>[] = [];
    authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/changes/head")) {
        const revision = heads[0]!;
        heads = heads.length > 1 ? heads.slice(1) : heads;
        return Promise.resolve(json({ revision }));
      }
      if (u.endsWith("/changes/preview")) {
        posted.push(JSON.parse(String(init?.body)));
        return Promise.resolve(
          json({
            changeId: `chg_${posted.length}`,
            baseRevision: "x",
            warnings: [],
            clears: null,
            plan: {
              eventCreates: [],
              eventUpdates: [{}],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
          }),
        );
      }
      if (u.endsWith("/changes/apply")) {
        return Promise.resolve(json({ summary: { changeId: "chg_1" } }));
      }
      if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
      return Promise.resolve(fallback(url));
    });
    render(() => <EventsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByText("Reception")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Delete$/i })[1]!);
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: /Review changes before applying/i })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());

    await waitFor(() => expect(screen.getByText("Reception")).toBeTruthy());
    fireEvent.click(screen.getAllByRole("button", { name: /^Delete$/i })[1]!);
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted.map((p) => p.baseRevision)).toEqual(["rev_1", "rev_2"]);
  });

  it("names a save that removes every event, and confirms the count on apply", async () => {
    let applyBody: Record<string, unknown> | null = null;
    await renameAndPreview(
      (body) => {
        applyBody = body;
        return json({ summary: { changeId: "chg_1" } });
      },
      { clears: { events: 2, households: 0 } },
    );
    expect(
      screen.getByRole("dialog", { name: /Review changes before applying/i }).textContent,
    ).toMatch(/removes every event \(2\)/i);
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
    await waitFor(() => expect(applyBody).not.toBeNull());
    expect(applyBody).toEqual({ changeId: "chg_1", confirmClears: { events: 2, households: 0 } });
  });
});
