import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderRouted } from "../helpers/router";

vi.hoisted(() => vi.stubEnv("TZ", "America/Los_Angeles"));

const route = vi.hoisted(() => ({ setVenueHandle: (_handle: string) => {} }));

vi.mock("@solidjs/router", async () => {
  const actual = await vi.importActual<typeof import("@solidjs/router")>("@solidjs/router");
  const { createSignal } = await import("solid-js");
  const [venueHandle, setVenueHandle] = createSignal("the-pickle-factory");
  route.setVenueHandle = setVenueHandle;
  return {
    ...actual,
    useParams: () => ({
      orgHandle: "tpf-collective",
      get venueHandle() {
        return venueHandle();
      },
    }),
  };
});

const fetchVenue = vi.fn();
const fetchVenueEvents = vi.fn();
const fetchEventLineup = vi.fn();

vi.mock("../../src/lib/venues", async () => {
  const actual =
    await vi.importActual<typeof import("../../src/lib/venues")>("../../src/lib/venues");
  return {
    ...actual,
    fetchVenue: (...args: unknown[]) => fetchVenue(...args),
    fetchVenueEvents: (...args: unknown[]) => fetchVenueEvents(...args),
    fetchEventLineup: (...args: unknown[]) => fetchEventLineup(...args),
  };
});

import { VenueDetailPage } from "../../src/routes/venues/[orgHandle]/[venueHandle]";

const render = renderRouted;

const VENUE = {
  id: "ven_pf",
  orgHandle: "tpf-collective",
  handle: "the-pickle-factory",
  name: "The Pickle Factory",
  kind: "club",
  description: "A 250-cap basement room.",
  address: "13 The Oval",
  city: "London",
  country: "UK",
  latitude: 51.53,
  longitude: -0.05,
  capacity: 250,
  hours: JSON.stringify({ "5": { open: "22:00", close: "04:00" }, "1": null }),
  heroImageUrl: "https://example.com/hero.jpg",
  websiteUrl: "https://example.com",
  instagramHandle: "thepicklefactory",
  timezone: "Europe/London",
};

const EVENT_UPCOMING = {
  id: "evt_friday",
  title: "Friday Residency",
  description: "Vinyl only",
  startTime: epochMillisecondsToIso(epochMilliseconds() + 2 * 86_400_000),
  endTime: epochMillisecondsToIso(epochMilliseconds() + 2 * 86_400_000 + 7 * 3600_000),
  status: "upcoming" as const,
  imageUrl: "https://example.com/friday.jpg",
  category: "nightlife",
  priceAmount: 1500,
  priceCurrency: "GBP",
  venueId: "ven_pf",
  createdByName: "Alice",
};

const SLOTS = [
  {
    id: "lnp_1",
    eventId: "evt_friday",
    artistName: "Mara Reso",
    role: "resident" as const,
    slotStart: "2030-06-07T22:00:00.000Z",
    slotEnd: "2030-06-07T23:30:00.000Z",
    orderIndex: 0,
  },
  {
    id: "lnp_2",
    eventId: "evt_friday",
    artistName: "Anu",
    role: "headliner" as const,
    slotStart: "2030-06-07T23:30:00.000Z",
    slotEnd: "2030-06-08T01:00:00.000Z",
    orderIndex: 1,
  },
];

describe("VenueDetailPage", () => {
  beforeEach(() => {
    route.setVenueHandle("the-pickle-factory");
    flush();
    fetchVenue.mockReset();
    fetchVenueEvents.mockReset();
    fetchEventLineup.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the venue header, lineup timeline, and carousel", async () => {
    fetchVenue.mockResolvedValue(VENUE);
    fetchVenueEvents.mockResolvedValue([EVENT_UPCOMING]);
    fetchEventLineup.mockResolvedValue(SLOTS);

    const { findByText, findAllByText } = render(() => <VenueDetailPage />);

    expect(await findByText("The Pickle Factory")).toBeTruthy();
    expect((await findAllByText(/Friday Residency/)).length).toBeGreaterThan(0);
    expect(await findByText("Mara Reso")).toBeTruthy();
    expect(await findByText("Anu")).toBeTruthy();
    expect(await findByText("Headliner")).toBeTruthy();
  });

  it("dates the night on the venue's calendar and claims no other day", async () => {
    fetchVenue.mockResolvedValue(VENUE);
    fetchVenueEvents.mockResolvedValue([
      { ...EVENT_UPCOMING, startTime: "2030-06-07T23:30:00.000Z" },
    ]);
    fetchEventLineup.mockResolvedValue(SLOTS);

    const { findByText, queryByText } = render(() => <VenueDetailPage />);
    const line = await findByText(/^Next night/);
    expect(line.textContent).toMatch(/Saturday/);
    expect(line.textContent).toMatch(/\b8\b/);
    expect(await findByText("Lineup")).toBeTruthy();
    expect(queryByText(/tonight/i)).toBeNull();
  });

  it("falls back to 'Lineup to be announced.' when the event has no slots", async () => {
    fetchVenue.mockResolvedValue(VENUE);
    fetchVenueEvents.mockResolvedValue([EVENT_UPCOMING]);
    fetchEventLineup.mockResolvedValue([]);

    const { findByText } = render(() => <VenueDetailPage />);
    expect(await findByText(/Lineup to be announced/)).toBeTruthy();
  });

  it("fetches scope=upcoming and skips the past fallback when nights exist", async () => {
    fetchVenue.mockResolvedValue(VENUE);
    fetchVenueEvents.mockResolvedValue([EVENT_UPCOMING]);
    fetchEventLineup.mockResolvedValue(SLOTS);

    const { findByText } = render(() => <VenueDetailPage />);
    await findByText("The Pickle Factory");

    expect(fetchVenueEvents).toHaveBeenCalledTimes(1);
    expect(fetchVenueEvents).toHaveBeenCalledWith(
      "tpf-collective",
      "the-pickle-factory",
      "upcoming",
    );
  });

  it("falls back to the most recent past night when upcoming is empty", async () => {
    const pastEvent = {
      ...EVENT_UPCOMING,
      id: "evt_past",
      title: "Last Friday",
      status: "finished" as const,
      startTime: epochMillisecondsToIso(epochMilliseconds() - 2 * 86_400_000),
    };
    fetchVenue.mockResolvedValue(VENUE);
    fetchVenueEvents.mockImplementation((_org, _venue, scope) =>
      Promise.resolve(scope === "upcoming" ? [] : [pastEvent]),
    );
    fetchEventLineup.mockResolvedValue([]);

    const { findAllByText } = render(() => <VenueDetailPage />);
    expect((await findAllByText(/Last Friday/)).length).toBeGreaterThan(0);
    expect(fetchVenueEvents).toHaveBeenCalledWith(
      "tpf-collective",
      "the-pickle-factory",
      "past",
      1,
    );
  });

  it("shows the loading state before the venue resolves", async () => {
    let resolveVenue!: (v: typeof VENUE) => void;
    fetchVenue.mockReturnValue(
      new Promise((resolve) => {
        resolveVenue = resolve;
      }),
    );
    fetchVenueEvents.mockResolvedValue([]);
    fetchEventLineup.mockResolvedValue([]);

    const { findByText, getByText } = render(() => <VenueDetailPage />);
    expect(getByText("Loading…")).toBeTruthy();

    resolveVenue(VENUE);
    expect(await findByText("The Pickle Factory")).toBeTruthy();
  });

  it("says the venue could not be loaded when the read throws", async () => {
    fetchVenue.mockRejectedValue(new Error("offline"));
    fetchVenueEvents.mockResolvedValue([]);
    fetchEventLineup.mockResolvedValue([]);

    const { findByText, queryByText } = render(() => <VenueDetailPage />);
    expect(await findByText("Couldn't load this venue.")).toBeTruthy();
    expect(queryByText("Venue not found.")).toBeNull();
    expect(queryByText("Loading…")).toBeNull();
  });

  it("draws no part of the last venue while the next one is read", async () => {
    fetchVenue.mockResolvedValueOnce(VENUE);
    fetchVenueEvents.mockResolvedValue([]);
    fetchEventLineup.mockResolvedValue([]);
    const { findByText, getByText, queryByText } = render(() => <VenueDetailPage />);
    await findByText("The Pickle Factory");

    const next = Promise.withResolvers<typeof VENUE>();
    fetchVenue.mockReturnValueOnce(next.promise);
    route.setVenueHandle("the-oval");
    flush();
    await waitFor(() => expect(getByText("Loading…")).toBeTruthy());
    expect(queryByText("The Pickle Factory")).toBeNull();

    next.resolve({ ...VENUE, id: "ven_oval", handle: "the-oval", name: "The Oval Rooms" });
    expect(await findByText("The Oval Rooms")).toBeTruthy();
    expect(queryByText("Loading…")).toBeNull();
  });

  it("does not render hero image or website link for non-http(s) URLs", async () => {
    fetchVenue.mockResolvedValue({
      ...VENUE,
      heroImageUrl: "javascript:alert(1)",
      websiteUrl: "javascript:alert(2)",
    });
    fetchVenueEvents.mockResolvedValue([]);
    fetchEventLineup.mockResolvedValue([]);

    const { findByText, container, queryByLabelText } = render(() => <VenueDetailPage />);
    await findByText("The Pickle Factory");

    expect(container.querySelector("img")).toBeNull();
    expect(queryByLabelText("Website")).toBeNull();
    expect(queryByLabelText(/Instagram/)).toBeTruthy();
  });
});
