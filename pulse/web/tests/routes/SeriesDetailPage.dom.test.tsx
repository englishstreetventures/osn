import { cleanup, fireEvent, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SeriesInstance, SeriesSummary } from "../../src/lib/series";
import { renderRouted } from "../helpers/router";

const route = vi.hoisted(() => ({ setId: (_id: string) => {} }));

vi.mock("@solidjs/router", async () => {
  const actual = await vi.importActual<typeof import("@solidjs/router")>("@solidjs/router");
  const { createSignal } = await import("solid-js");
  const [id, setId] = createSignal("srs_1");
  route.setId = setId;
  return {
    ...actual,
    useParams: () => ({
      get id() {
        return id();
      },
    }),
  };
});

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../helpers/auth");
  return rpAuthSolidMock();
});

const mockSeries = vi.fn();
const mockInstances = vi.fn();
vi.mock("../../src/lib/series", () => ({
  fetchSeries: (...args: unknown[]) => mockSeries(...args),
  fetchSeriesInstances: (...args: unknown[]) => mockInstances(...args),
}));

const { default: SeriesDetailPage } = await import("../../src/routes/series/[id]");

function series(id: string, title: string): SeriesSummary {
  return {
    id,
    title,
    description: null,
    location: null,
    venue: null,
    category: null,
    rrule: "FREQ=WEEKLY;COUNT=4",
    dtstart: "2030-06-01T19:00:00.000Z",
    until: null,
    timezone: "Europe/London",
    status: "active",
    createdByProfileId: "usr_host",
    createdByName: "Kai Ito",
  };
}

function night(id: string, title: string): SeriesInstance {
  return {
    id,
    title,
    description: null,
    location: null,
    venue: null,
    latitude: null,
    longitude: null,
    category: null,
    startTime: "2030-06-01T19:00:00.000Z",
    endTime: null,
    status: "upcoming",
    imageUrl: null,
    seriesId: "srs_1",
    instanceOverride: false,
    createdByProfileId: "usr_host",
    createdByName: "Kai Ito",
  };
}

describe("SeriesDetailPage", () => {
  beforeEach(() => {
    route.setId("srs_1");
    flush();
    mockSeries.mockImplementation((id: string) => Promise.resolve(series(id, "Weekly Jam")));
    mockInstances.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    mockSeries.mockReset();
    mockInstances.mockReset();
  });

  it("says the series could not be loaded when the read throws", async () => {
    mockSeries.mockRejectedValue(new Error("offline"));
    const { findByText, queryByText } = renderRouted(() => <SeriesDetailPage />);
    expect(await findByText("Couldn't load this series.")).toBeTruthy();
    expect(queryByText("Series not found.")).toBeNull();
    expect(queryByText("Loading…")).toBeNull();
  });

  it("says a series that does not exist is not found", async () => {
    mockSeries.mockResolvedValue(null);
    const { findByText, queryByText } = renderRouted(() => <SeriesDetailPage />);
    expect(await findByText("Series not found.")).toBeTruthy();
    expect(queryByText("Couldn't load this series.")).toBeNull();
  });

  it("hides the last tab's nights while the next tab is read", async () => {
    const past = Promise.withResolvers<SeriesInstance[]>();
    mockInstances.mockImplementation((_id: string, scope: string) =>
      scope === "upcoming" ? Promise.resolve([night("evt_next", "Next Night")]) : past.promise,
    );
    const { findByText, getByRole, getByText, queryByText } = renderRouted(() => (
      <SeriesDetailPage />
    ));
    await findByText("Next Night");

    fireEvent.click(getByRole("tab", { name: "Past" }));
    await waitFor(() => expect(getByText("Loading…")).toBeTruthy());
    expect(queryByText("Next Night")).toBeNull();
    expect(queryByText("No past instances.")).toBeNull();

    past.resolve([night("evt_last", "Last Night")]);
    expect(await findByText("Last Night")).toBeTruthy();
    expect(queryByText("Next Night")).toBeNull();
    expect(queryByText("Loading…")).toBeNull();
  });

  it("says a tab's nights could not be loaded when that read throws", async () => {
    mockInstances.mockImplementation((_id: string, scope: string) =>
      scope === "upcoming" ? Promise.resolve([]) : Promise.reject(new Error("offline")),
    );
    const { findByText, getByRole, queryByText } = renderRouted(() => <SeriesDetailPage />);
    await findByText("No upcoming instances.");

    fireEvent.click(getByRole("tab", { name: "Past" }));
    expect(await findByText("Couldn't load past instances.")).toBeTruthy();
    expect(queryByText("No past instances.")).toBeNull();
    expect(queryByText("Loading…")).toBeNull();
  });

  it("draws no part of the last series while the next one is read", async () => {
    const { findByText, getByText, queryByText } = renderRouted(() => <SeriesDetailPage />);
    await findByText("Weekly Jam");

    const next = Promise.withResolvers<SeriesSummary>();
    mockSeries.mockReturnValueOnce(next.promise);
    route.setId("srs_2");
    flush();
    await waitFor(() => expect(getByText("Loading…")).toBeTruthy());
    expect(queryByText("Weekly Jam")).toBeNull();

    next.resolve(series("srs_2", "Monthly Social"));
    expect(await findByText("Monthly Social")).toBeTruthy();
    expect(queryByText("Loading…")).toBeNull();
  });
});
