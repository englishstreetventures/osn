import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup } from "@tools/solid-testing";
import { describe, it, expect, afterEach, vi } from "vitest";

import { ExploreCard } from "../../src/explore/ExploreCard";
import { makeEvent } from "../helpers/events";
import { renderRouted } from "../helpers/router";

const render = renderRouted;

const baseEvent = makeEvent({
  id: "evt_1",
  title: "Rooftop Jazz Session",
  status: "upcoming",
  startTime: "2030-06-01T19:30:00.000Z",
  category: "music",
  venue: "The Vessel",
  location: "East Village",
  createdByProfileId: "usr_host",
  createdByName: "Maya Chen",
});

describe("ExploreCard", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("calls an event later the same day Today, and one after midnight Tomorrow", () => {
    vi.useFakeTimers({
      toFake: ["Date", "Temporal"],
      now: isoToEpochMilliseconds("2030-06-01T09:00"),
    });
    const label = (local: string) => {
      const startTime = epochMillisecondsToIso(isoToEpochMilliseconds(local));
      const { container, unmount } = render(() => (
        <ExploreCard event={{ ...baseEvent, startTime }} />
      ));
      const text = container.textContent;
      unmount();
      return text;
    };
    expect(label("2030-06-01T23:30")).toContain("Today");
    expect(label("2030-06-02T00:30")).toContain("Tomorrow");
  });

  it("draws no stamp, clock or separator for a time that cannot be read", () => {
    const event = { ...baseEvent, startTime: "nope", location: null };
    const { container, getByText } = render(() => <ExploreCard event={event} />);
    expect(getByText("Rooftop Jazz Session")).toBeTruthy();
    expect(container.textContent).not.toContain("·");
    expect(container.querySelector(".date-stamp")).toBeNull();
  });

  it("omits host row when createdByName is absent", () => {
    const event = { ...baseEvent, createdByName: null };
    const { container } = render(() => <ExploreCard event={event} />);
    expect(container.textContent).not.toContain("Hosted by");
  });

  it("renders 'Part of …' series banner when series prop is provided", () => {
    const { container, getByText } = render(() => (
      <ExploreCard event={baseEvent} series={{ id: "series_yoga", title: "Sunrise Yoga" }} />
    ));
    expect(getByText("Part of Sunrise Yoga")).toBeTruthy();
    const card = container.querySelector("a[href='/events/evt_1']");
    expect(card?.classList.contains("rounded-t-none")).toBe(true);
  });

  it("does not render the series banner when series prop is null/undefined", () => {
    const { container } = render(() => <ExploreCard event={baseEvent} series={null} />);
    expect(container.textContent).not.toContain("Part of");
    const card = container.querySelector("a[href='/events/evt_1']");
    expect(card?.classList.contains("rounded-t-none")).toBe(false);
  });

  it("does not render 'Happening now' tag for upcoming events", () => {
    const { queryByText } = render(() => <ExploreCard event={baseEvent} />);
    expect(queryByText("Happening now")).toBeNull();
  });

  it("uses gradient placeholder when no imageUrl", () => {
    const { container } = render(() => <ExploreCard event={baseEvent} />);
    const media = container.querySelector(".ph-1");
    expect(media).toBeTruthy();
    const pattern = container.querySelector(".ph-pattern");
    expect(pattern).toBeTruthy();
  });

  it("falls back to ph-4 for unknown category", () => {
    const event = { ...baseEvent, category: "unknown" };
    const { container } = render(() => <ExploreCard event={event} />);
    expect(container.querySelector(".ph-4")).toBeTruthy();
  });

  it("omits separator dot when only venue or only location", () => {
    const venueOnly = { ...baseEvent, location: null };
    const { container } = render(() => <ExploreCard event={venueOnly} />);
    const dots = container.querySelectorAll('span[aria-hidden="true"]');
    expect(Array.from(dots).filter((d) => d.textContent?.trim() === "·")).toHaveLength(0);
  });
});
