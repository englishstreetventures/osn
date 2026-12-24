import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SeatingView from "../../src/components/SeatingView";
import { __resetEventsCache, type EventRow, setCachedEvents } from "../../src/lib/events-store";
import type { SeatingChart, SeatingGuest, SeatingTable } from "../../src/lib/seating-api";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

const floorModule = vi.hoisted(() => {
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  return { arrived, arrive };
});
vi.mock("../../src/components/seating/FloorView", async (importOriginal) => {
  await floorModule.arrived;
  return importOriginal();
});

const event = (id: string, name: string, sortOrder: number): EventRow => ({
  id,
  name,
  slug: id,
  sortOrder,
  startAt: "2027-03-01T18:00",
  endAt: "",
  timezone: "Australia/Sydney",
  address: null,
  description: "",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  imageUrl: null,
  imageCrop: null,
});

const table: SeatingTable = {
  id: "t1",
  name: "Table 1",
  capacity: 4,
  sortOrder: 0,
  kind: "round",
  xCm: null,
  yCm: null,
  rotation: 0,
  seatsA: null,
};

const smith = (id: string, firstName: string): SeatingGuest => ({
  id,
  firstName,
  lastName: "Smith",
  rsvp: "attending",
  withdrawn: false,
  tableId: null,
  seat: null,
  householdId: "h_smith",
});

const ROOM = { ratio: "3:2", widthCm: null, lengthCm: null } as const;
const PLANS = [
  { id: "p1", name: "Plan 1", selected: true, room: ROOM },
  { id: "p2", name: "Plan 2", selected: false, room: ROOM },
];

const chartOf = (eventId: string, planId: string): SeatingChart => ({
  event: { id: eventId, name: eventId },
  plans: PLANS,
  planId,
  tables: [table],
  guests: [smith("g_cy", "Cy"), smith("g_di", "Di")],
  features: [],
  households: [{ id: "h_smith", name: "The Smiths" }],
});

beforeEach(() => {
  class WideResizeObserver {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe() {
      this.callback(
        [{ contentRect: { width: 900 } } as unknown as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      );
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", WideResizeObserver);
  setCachedEvents("wed_1", [event("e_rec", "Reception", 0), event("e_cer", "Ceremony", 1)]);
  authFetch.mockImplementation(async (url: string) => {
    const eventId = /\/events\/([^/?]+)/.exec(url)![1]!;
    const planId = /[?&]plan=([^&]+)/.exec(url)?.[1] ?? "p1";
    return Response.json(chartOf(eventId, planId));
  });
});

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  __resetEventsCache();
  vi.unstubAllGlobals();
});

const show = () =>
  render(() => (
    <SeatingView weddingId="wed_1" weddingSlug="w" canEdit={true} canManage={true} view="floor" />
  ));

const toggle = () => screen.findByRole("button", { name: "Seat 2 together: The Smiths" });
const floor = () => screen.findByRole("group", { name: /^Floor plan/ });
const banner = () => document.querySelector("[data-pick-banner]");
const chairMenu = () => document.querySelector("[data-chair-menu]");

function press(element: Element) {
  fireEvent.click(element);
  flush();
}

async function openMenuAndPick() {
  floorModule.arrive();
  await floor();
  press(document.querySelector('[data-chairs="t1"] > [data-seat="0"]')!);
  await waitFor(() => expect(chairMenu()).not.toBeNull());
  press(await toggle());
  await waitFor(() => expect(banner()).not.toBeNull());
  expect(chairMenu()).not.toBeNull();
}

async function expectDropped() {
  await waitFor(async () => expect((await toggle()).getAttribute("aria-pressed")).toBe("false"));
  await floor();
  expect(banner()).toBeNull();
  expect(chairMenu()).toBeNull();
}

// WARNING: the late-module test must run first: once the floor's module has arrived it stays loaded.
describe("SeatingView's pick on the floor", () => {
  it("keeps a household picked before the floor's module has arrived", async () => {
    show();
    press(await toggle());
    expect(screen.queryByRole("group", { name: /^Floor plan/ })).toBeNull();
    floorModule.arrive();
    await floor();
    flush();
    expect(banner()).not.toBeNull();
    expect(banner()!.textContent).toContain("Seating The Smiths: 2 together.");
    expect((await toggle()).getAttribute("aria-pressed")).toBe("true");
  });

  it("drops the pick and closes the chair menu when the plan changes", async () => {
    show();
    await openMenuAndPick();
    fireEvent.change(screen.getByLabelText("Plan"), { target: { value: "p2" } });
    await waitFor(() =>
      expect(authFetch.mock.calls.some(([url]) => String(url).endsWith("plan=p2"))).toBe(true),
    );
    await expectDropped();
  });

  it("drops the pick and closes the chair menu when the event changes", async () => {
    show();
    await openMenuAndPick();
    fireEvent.change(screen.getByLabelText("Event"), { target: { value: "e_cer" } });
    await waitFor(() =>
      expect(authFetch.mock.calls.some(([url]) => String(url).includes("e_cer"))).toBe(true),
    );
    await expectDropped();
  });
});
