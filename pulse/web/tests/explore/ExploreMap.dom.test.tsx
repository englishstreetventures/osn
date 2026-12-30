import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { fireEvent, render, cleanup } from "@tools/solid-testing";
import { flush } from "solid-js";
import { describe, it, expect, afterEach, vi } from "vitest";

import { ExploreMap } from "../../src/explore/ExploreMap";
import type { VenuePin } from "../../src/lib/venues";
import { makeEvent } from "../helpers/events";
import { renderRouted } from "../helpers/router";

vi.hoisted(() => vi.stubEnv("TZ", "America/Los_Angeles"));

const venueRow = (overrides: Partial<VenuePin>): VenuePin => ({
  id: "ven_x",
  orgHandle: "org",
  handle: "venue",
  name: "Some Venue",
  kind: "club",
  capacity: null,
  latitude: null,
  longitude: null,
  ...overrides,
});

const eventsWithGeo = [
  makeEvent({
    id: "evt_1",
    title: "Jazz Night",
    status: "upcoming",
    startTime: "2030-06-01T19:30:00.000Z",
    category: "music",
    venue: "The Vessel",
    latitude: 40.725,
    longitude: -73.985,
  }),
  makeEvent({
    id: "evt_2",
    title: "Ceramics Studio",
    status: "upcoming",
    startTime: "2030-06-01T18:00:00.000Z",
    category: "art",
    venue: "Clayroom",
    latitude: 40.676,
    longitude: -73.988,
  }),
];

const eventNoGeo = makeEvent({
  id: "evt_3",
  title: "Online Talk",
  status: "upcoming",
  startTime: "2030-06-01T20:00:00.000Z",
  category: "talks",
});

describe("ExploreMap", () => {
  afterEach(cleanup);

  it("renders event pins for events with coordinates", () => {
    const { container } = render(() => <ExploreMap events={eventsWithGeo} />);
    const pinSvgs = container.querySelectorAll("svg[viewBox='0 0 34 42']");
    expect(pinSvgs.length).toBe(2);
  });

  it("does not render pins for events without coordinates", () => {
    const { container } = render(() => <ExploreMap events={[eventNoGeo]} />);
    const pinSvgs = container.querySelectorAll("svg[viewBox='0 0 34 42']");
    expect(pinSvgs.length).toBe(0);
  });

  it("drops a venue with no coordinates", () => {
    const venues = [venueRow({ id: "ven_nowhere", orgHandle: "tpf", handle: "nowhere" })];
    const { container } = renderRouted(() => <ExploreMap events={[]} venues={venues} />);
    expect(container.querySelectorAll("a[href^='/venues/']").length).toBe(0);
  });

  it("hides the venue pin when an event pin sits at the same venue", () => {
    const venues = [
      venueRow({
        id: "ven_dup",
        orgHandle: "tpf",
        handle: "factory",
        latitude: 40.705,
        longitude: -73.93,
      }),
    ];
    const events = [
      makeEvent({
        id: "evt_at_venue",
        title: "Friday Residency",
        status: "upcoming",
        startTime: "2030-06-07T22:00:00.000Z",
        category: "music",
        venue: "The Factory",
        venueId: "ven_dup",
        latitude: 40.705,
        longitude: -73.93,
      }),
    ];
    const { container } = renderRouted(() => <ExploreMap events={events} venues={venues} />);
    expect(container.querySelectorAll("a[href^='/venues/']").length).toBe(0);
  });

  it("surfaces a 'See venue' link in the popover on event-pin hover when venueId resolves", async () => {
    const venues = [
      venueRow({
        id: "ven_dup",
        orgHandle: "tpf",
        handle: "factory",
        latitude: 40.705,
        longitude: -73.93,
      }),
    ];
    const events = [
      makeEvent({
        id: "evt_at_venue",
        title: "Friday Residency",
        status: "upcoming",
        startTime: "2030-06-07T22:00:00.000Z",
        category: "music",
        venue: "The Factory",
        venueId: "ven_dup",
        latitude: 40.705,
        longitude: -73.93,
      }),
    ];
    const { container, findByText } = renderRouted(() => (
      <ExploreMap events={events} venues={venues} />
    ));
    const innerPinDiv = container
      .querySelector("svg[viewBox='0 0 34 42']")
      ?.closest("div") as HTMLElement;
    const pinWrapper = innerPinDiv.parentElement as HTMLElement;
    fireEvent.mouseEnter(pinWrapper);
    const link = (await findByText(/See venue/i)) as HTMLElement;
    const anchor = link.tagName === "A" ? link : link.closest("a");
    expect(anchor?.getAttribute("href")).toBe("/venues/tpf/factory");
  });

  const coLocatedFixtures = () => ({
    venues: [
      venueRow({
        id: "ven_dup",
        orgHandle: "tpf",
        handle: "factory",
        latitude: 40.705,
        longitude: -73.93,
      }),
    ],
    events: [
      makeEvent({
        id: "evt_at_venue",
        title: "Friday Residency",
        status: "upcoming",
        startTime: "2030-06-07T22:00:00.000Z",
        category: "music",
        venue: "The Factory",
        venueId: "ven_dup",
        latitude: 40.705,
        longitude: -73.93,
      }),
    ],
  });

  it("opens the popover with the 'See venue' link on focus", async () => {
    const { venues, events } = coLocatedFixtures();
    const { container, findByText } = renderRouted(() => (
      <ExploreMap events={events} venues={venues} />
    ));
    const pin = container.querySelector(
      "button[aria-label='Friday Residency']",
    ) as HTMLButtonElement;
    fireEvent.focus(pin);
    const link = (await findByText(/See venue/i)) as HTMLElement;
    const anchor = link.tagName === "A" ? link : link.closest("a");
    expect(anchor?.getAttribute("href")).toBe("/venues/tpf/factory");
  });

  it("gives an event's time on the reader's clock", async () => {
    const { getByRole, findByText } = render(() => <ExploreMap events={eventsWithGeo} />);
    fireEvent.focus(getByRole("button", { name: "Jazz Night" }));
    expect(await findByText(/^The Vessel · 12:30 PM$/)).toBeTruthy();
  });

  it("names the heat slider and starts it at the reader's hour", () => {
    vi.useFakeTimers({
      toFake: ["Date", "Temporal"],
      now: isoToEpochMilliseconds("2026-11-15T03:40:00Z"),
    });
    try {
      const { getByRole } = render(() => <ExploreMap events={[]} />);
      const slider = getByRole("slider", { name: "Heat map hour" }) as HTMLInputElement;
      expect(slider.value).toBe("19");
      expect(slider.getAttribute("aria-valuetext")).toBe("7:00 PM");
      fireEvent.input(slider, { target: { value: "0" } });
      expect(slider.getAttribute("aria-valuetext")).toBe("12:00 AM");
    } finally {
      vi.useRealTimers();
    }
  });

  it("paints an event's heat widest at the reader's hour it starts", () => {
    const radii: number[] = [];
    const context = {
      scale() {},
      clearRect() {},
      beginPath() {},
      fill() {},
      createRadialGradient: () => ({ addColorStop() {} }),
      arc: (_x: number, _y: number, radius: number) => radii.push(radius),
    };
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(context as unknown as null);
    try {
      const { getByRole } = render(() => <ExploreMap events={[eventsWithGeo[0]!]} />);
      const slider = getByRole("slider");
      const widest = [...Array(24).keys()].map((hour) => {
        fireEvent.input(slider, { target: { value: String((hour + 1) % 24) } });
        fireEvent.input(slider, { target: { value: String(hour) } });
        flush();
        return radii.at(-1)!;
      });
      expect(widest.indexOf(Math.max(...widest))).toBe(12);
    } finally {
      getContext.mockRestore();
    }
  });

  it("dismisses the popover on Escape", async () => {
    const { venues, events } = coLocatedFixtures();
    const { container, findByText, queryByText } = renderRouted(() => (
      <ExploreMap events={events} venues={venues} />
    ));
    const pin = container.querySelector(
      "button[aria-label='Friday Residency']",
    ) as HTMLButtonElement;
    fireEvent.focus(pin);
    await findByText(/See venue/i);
    fireEvent.keyDown(pin, { key: "Escape" });
    expect(queryByText(/See venue/i)).toBeNull();
  });

  const WATER_LIGHT = "oklch(0.94 0.03 230)";
  const WATER_DARK = "oklch(0.17 0.015 220)";

  class MutationObserverStub {
    static instances: MutationObserverStub[] = [];
    targets: Node[] = [];
    constructor(private cb: MutationCallback) {
      MutationObserverStub.instances.push(this);
    }
    observe(target: Node) {
      this.targets.push(target);
    }
    disconnect() {
      this.targets = [];
    }
    trigger() {
      this.cb([], this as unknown as MutationObserver);
    }
  }

  it("updates theme-driven SVG fills when the 'dark' class is toggled on <html>", () => {
    vi.stubGlobal("MutationObserver", MutationObserverStub);
    document.documentElement.classList.remove("dark");
    document.body.classList.remove("dark");
    try {
      const { container } = render(() => <ExploreMap events={eventsWithGeo} />);
      const baseMap = container.querySelector("svg")!;
      const water = baseMap.querySelector("path")!;
      expect(water.getAttribute("fill")).toBe(WATER_LIGHT);

      const observers = MutationObserverStub.instances;
      expect(observers.some((o) => o.targets.includes(document.documentElement))).toBe(true);
      expect(observers.some((o) => o.targets.includes(document.body))).toBe(true);

      document.documentElement.classList.add("dark");
      observers.forEach((o) => o.trigger());
      flush();
      expect(water.getAttribute("fill")).toBe(WATER_DARK);

      document.documentElement.classList.remove("dark");
      observers.forEach((o) => o.trigger());
      flush();
      expect(water.getAttribute("fill")).toBe(WATER_LIGHT);
    } finally {
      vi.unstubAllGlobals();
      document.documentElement.classList.remove("dark");
      MutationObserverStub.instances = [];
    }
  });

  class ResizeObserverStub {
    static instances: ResizeObserverStub[] = [];
    constructor(private cb: ResizeObserverCallback) {
      ResizeObserverStub.instances.push(this);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    fire(width: number, height: number) {
      this.cb(
        [{ contentRect: { width, height } }] as unknown as ResizeObserverEntry[],
        this as unknown as ResizeObserver,
      );
    }
  }

  it("applies the first measurement immediately and debounces resize bursts (~100ms trailing)", () => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.useFakeTimers();
    try {
      const { container } = render(() => <ExploreMap events={eventsWithGeo} />);
      const ro = ResizeObserverStub.instances[0]!;
      const baseMap = () => container.querySelector("svg")!;

      ro.fire(500, 640);
      flush();
      expect(baseMap().getAttribute("width")).toBe("500");
      expect(baseMap().getAttribute("height")).toBe("640");

      ro.fire(510, 640);
      ro.fire(520, 640);
      ro.fire(530, 640);
      flush();
      expect(baseMap().getAttribute("width")).toBe("500");

      vi.advanceTimersByTime(99);
      flush();
      expect(baseMap().getAttribute("width")).toBe("500");

      vi.advanceTimersByTime(1);
      flush();
      expect(baseMap().getAttribute("width")).toBe("530");
      expect(baseMap().getAttribute("height")).toBe("640");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      ResizeObserverStub.instances = [];
    }
  });
});
