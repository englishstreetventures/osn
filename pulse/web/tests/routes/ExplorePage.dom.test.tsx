import { cleanup, fireEvent } from "@tools/solid-testing";
import { vi, describe, it, expect, afterEach, beforeEach } from "vitest";

import { BBOX } from "../../src/explore/ExploreMap";
import { renderRouted } from "../helpers/router";

const mockGet = vi.fn();

import { authState, fakeSession } from "../helpers/auth";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../helpers/auth");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", () => ({
  api: {
    events: Object.assign(({ id: _id }: { id: string }) => ({ delete: vi.fn() }), {
      get: vi.fn(),
      post: vi.fn(),
      discover: {
        get: (...args: unknown[]) => mockGet(...args),
      },
    }),
  },
}));

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../helpers/toast");
  return toastMock();
});

const mockFetchVenuePins = vi.fn().mockResolvedValue([]);

vi.mock("../../src/lib/venues", async () => {
  const actual =
    await vi.importActual<typeof import("../../src/lib/venues")>("../../src/lib/venues");
  return {
    ...actual,
    fetchVenuePins: (...args: unknown[]) => mockFetchVenuePins(...args),
  };
});

vi.mock("../../src/components/CreateEventForm", () => ({
  CreateEventForm: (props: { onSuccess: () => void }) => {
    const created = document.createElement("button");
    created.type = "button";
    created.textContent = "Stand-in: event created";
    created.addEventListener("click", () => props.onSuccess());
    return created;
  },
}));

const { ExplorePage } = await import("../../src/routes/index");
const { setShowCreateForm } = await import("../../src/lib/createEventSignal");

const render = renderRouted;

const sampleEvents = [
  {
    id: "evt_1",
    title: "Jazz Night",
    status: "ongoing" as const,
    startTime: "2030-06-01T19:30:00.000Z",
    category: "music",
    venue: "The Vessel",
    location: "East Village",
    latitude: 40.725,
    longitude: -73.985,
    createdByProfileId: "usr_1",
    createdByName: "Maya Chen",
  },
  {
    id: "evt_2",
    title: "Ceramics Open Studio",
    status: "upcoming" as const,
    startTime: "2030-06-01T18:00:00.000Z",
    category: "art",
    venue: "Clayroom",
    location: "Gowanus",
    latitude: 40.676,
    longitude: -73.988,
    createdByProfileId: "usr_2",
    createdByName: "Sana Patel",
  },
  {
    id: "evt_3",
    title: "Run Club",
    status: "upcoming" as const,
    startTime: "2030-06-02T07:30:00.000Z",
    category: "outdoor",
    venue: "Prospect Park",
    location: "Park Slope",
    createdByProfileId: "usr_3",
    createdByName: "Kai Ito",
  },
];

describe("ExplorePage", () => {
  beforeEach(() => {
    authState.session = null;
    mockGet.mockReset();
  });
  afterEach(() => {
    cleanup();
    setShowCreateForm(false);
  });

  it("shows loading state while events are fetching", () => {
    mockGet.mockReturnValue(new Promise(() => {}));
    const { getByText } = render(() => <ExplorePage />);
    expect(getByText("Loading events…")).toBeTruthy();
  });

  it("keeps the cards on screen while the feed is read again after an event is created", async () => {
    authState.session = fakeSession();
    mockGet.mockResolvedValueOnce({
      data: { events: sampleEvents, nextCursor: null, series: {} },
      error: null,
    });
    const { container, findByText, queryByText } = render(() => <ExplorePage />);
    await findByText("Jazz Night");

    const reread = Promise.withResolvers<unknown>();
    mockGet.mockReturnValueOnce(reread.promise);
    setShowCreateForm(true);
    fireEvent.click(await findByText("Stand-in: event created"));

    await vi.waitFor(() => expect(container.querySelector('[aria-busy="true"]')).not.toBeNull());
    expect(queryByText("Jazz Night")).not.toBeNull();
    expect(queryByText("Loading events…")).toBeNull();
    expect(queryByText("Stand-in: event created")).toBeNull();

    reread.resolve({
      data: { events: [sampleEvents[2]], nextCursor: null, series: {} },
      error: null,
    });
    await vi.waitFor(() => expect(queryByText("Jazz Night")).toBeNull());
    expect(queryByText("Run Club")).not.toBeNull();
    expect(queryByText("Loading events…")).toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("shows only the loading line while a filter is read after the feed failed", async () => {
    mockGet.mockResolvedValueOnce({ data: null, error: { status: 500, value: "down" } });
    const { findByText, getByText, queryByText } = render(() => <ExplorePage />);
    await findByText("Failed to load events.");

    const reread = Promise.withResolvers<unknown>();
    mockGet.mockReturnValueOnce(reread.promise);
    fireEvent.click(getByText("Tonight"));

    await vi.waitFor(() => expect(getByText("Loading events…")).toBeTruthy());
    expect(queryByText("Failed to load events.")).toBeNull();
    expect(queryByText("Nothing here yet.")).toBeNull();

    reread.resolve({
      data: { events: [sampleEvents[0]], nextCursor: null, series: {} },
      error: null,
    });
    expect(await findByText("Jazz Night")).toBeTruthy();
    expect(queryByText("Loading events…")).toBeNull();
    expect(queryByText("Failed to load events.")).toBeNull();
  });

  it("says the feed failed to load when the discovery read fails", async () => {
    mockGet.mockResolvedValue({ data: null, error: { status: 500, value: "down" } });
    const { findByText, queryByText } = render(() => <ExplorePage />);
    expect(await findByText("Failed to load events.")).toBeTruthy();
    expect(queryByText("Loading events…")).toBeNull();
    expect(queryByText("Nothing here yet.")).toBeNull();
  });

  it("renders the same feed for a signed-in viewer, with no token in the request", async () => {
    authState.session = fakeSession();
    mockGet.mockResolvedValue({
      data: { events: sampleEvents, nextCursor: null, series: {} },
      error: null,
    });
    const { findByText } = render(() => <ExplorePage />);
    expect(await findByText("Jazz Night")).toBeTruthy();
    const args = mockGet.mock.calls.at(-1)![0] as { query?: Record<string, string> };
    expect(JSON.stringify(args.query ?? {})).not.toContain("tok");
  });

  it("does NOT call geolocation on chip switches", async () => {
    const geolocationSpy = vi.fn();
    Object.defineProperty(globalThis.navigator ?? {}, "geolocation", {
      value: { getCurrentPosition: geolocationSpy },
      configurable: true,
    });
    mockGet.mockResolvedValue({
      data: { events: sampleEvents, nextCursor: null, series: {} },
      error: null,
    });
    const { findByText } = render(() => <ExplorePage />);
    await findByText("Jazz Night");
    fireEvent.click((await findByText("Music")).closest("button")!);
    fireEvent.click((await findByText("Tonight")).closest("button")!);
    expect(geolocationSpy).not.toHaveBeenCalled();
  });

  it("heads the rest of the feed with no claim about when it is", async () => {
    mockGet.mockResolvedValue({
      data: { events: sampleEvents, nextCursor: null, series: {} },
      error: null,
    });
    const { findByText, getAllByRole } = render(() => <ExplorePage />);
    await findByText("Run Club");
    expect(getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Happening now",
      "On your radar",
      "More events",
    ]);
  });

  it("search filters events by venue", async () => {
    mockGet.mockResolvedValue({
      data: { events: sampleEvents, nextCursor: null, series: {} },
      error: null,
    });
    const { findByText, container } = render(() => <ExplorePage />);
    await findByText("Jazz Night");
    const input = container.querySelector("input[type='text']") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "prospect" } });
    expect(container.textContent).toContain("Run Club");
  });

  it("wires fetched venues into the map as venue pin links", async () => {
    mockGet.mockResolvedValue({
      data: { events: [], nextCursor: null, series: {} },
      error: null,
    });
    mockFetchVenuePins.mockResolvedValue([
      {
        id: "ven_1",
        orgHandle: "tpf",
        handle: "factory",
        name: "The Factory",
        kind: "club",
        capacity: null,
        latitude: 40.705,
        longitude: -73.93,
      },
    ]);
    const { container } = render(() => <ExplorePage />);
    await vi.waitFor(() => {
      expect(container.querySelector("a[href='/venues/tpf/factory']")).toBeTruthy();
    });
    expect(mockFetchVenuePins).toHaveBeenCalledWith(BBOX);
  });
});
