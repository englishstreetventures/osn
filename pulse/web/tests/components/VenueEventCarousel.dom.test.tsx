import { cleanup } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VenueEventCarousel } from "../../src/components/VenueEventCarousel";
import type { VenueEvent } from "../../src/lib/venues";
import { renderRouted } from "../helpers/router";

vi.hoisted(() => vi.stubEnv("TZ", "America/Los_Angeles"));

const evt = (overrides: Partial<VenueEvent>): VenueEvent => ({
  id: "evt_1",
  title: "Friday Residency",
  description: null,
  startTime: "2030-06-07T22:00:00.000Z",
  endTime: "2030-06-08T05:00:00.000Z",
  status: "upcoming",
  imageUrl: null,
  category: "nightlife",
  priceAmount: 1500,
  priceCurrency: "GBP",
  venueId: "ven_pf",
  createdByName: null,
  ...overrides,
});

describe("VenueEventCarousel", () => {
  afterEach(cleanup);

  it("renders the empty-state copy when there are no events", () => {
    const { getByText } = renderRouted(() => <VenueEventCarousel events={[]} />);
    expect(getByText(/No upcoming events programmed/i)).toBeTruthy();
  });

  it("renders each event card with a link to its detail page", () => {
    const { getAllByRole } = renderRouted(() => (
      <VenueEventCarousel
        events={[evt({ id: "evt_a", title: "Card A" }), evt({ id: "evt_b", title: "Card B" })]}
      />
    ));
    const links = getAllByRole("link").filter((a) =>
      a.getAttribute("href")?.startsWith("/events/"),
    );
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/events/evt_a", "/events/evt_b"]);
  });

  it("dates a card on the reader's clock", () => {
    const { getByText } = renderRouted(() => (
      <VenueEventCarousel events={[evt({ startTime: "2030-06-08T02:15:00.000Z" })]} />
    ));
    const date = getByText(/7:15/).textContent;
    expect(date).toMatch(/Fri/);
    expect(date).toMatch(/\b7\b.*7:15/);
  });

  it("hides the prev/next chevrons when the carousel does not need scrolling", () => {
    const { queryByLabelText } = renderRouted(() => (
      <VenueEventCarousel events={[evt({})]} heading="Programme" />
    ));
    expect(queryByLabelText(/Scroll programme left/i)).toBeNull();
    expect(queryByLabelText(/Scroll programme right/i)).toBeNull();
  });
});
