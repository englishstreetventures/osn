/** A directory listing, as the browse read answers one before it carries a calendar. */
export const LISTING = {
  id: "LA",
  name: "Acme Venue",
  description: "garden venue",
  categories: ["venue"],
  locationText: "Sydney",
  priceBand: "$$",
  priceMinMinor: null,
  priceMaxMinor: null,
  website: null,
  instagram: null,
  email: "a@x.com",
  phone: null,
  inWedding: false,
};

/** The couple's events, by day; the last on a day the vendor has not marked. */
export const EVENTS = [
  { eventId: "ev_mehndi", eventName: "Mehndi", day: "2027-02-12" },
  { eventId: "ev_ceremony", eventName: "Ceremony", day: "2027-02-14" },
  { eventId: "ev_reception", eventName: "Reception with everyone we know", day: "2027-02-14" },
  { eventId: "ev_brunch", eventName: "Farewell brunch", day: "2027-03-06" },
  { eventId: "ev_party", eventName: "Sydney party", day: "2027-04-10" },
];
export const DAYS = [
  { date: "2027-02-06", status: "available" },
  { date: "2027-02-12", status: "tentative" },
  { date: "2027-02-13", status: "available" },
  { date: "2027-02-14", status: "unavailable" },
  { date: "2027-02-20", status: "unavailable" },
  { date: "2027-02-21", status: "available" },
  { date: "2027-03-06", status: "available" },
];
export const answersFor = (days: typeof DAYS) =>
  EVENTS.flatMap((event) => {
    const status = days.find((held) => held.date === event.day)?.status;
    return status ? [{ ...event, status }] : [];
  });
export const calendar = (days = DAYS, events = EVENTS) => ({
  first: "2026-12-07",
  last: "2029-12-08",
  days,
  events,
});
export const listings = (days = DAYS) => [
  { ...LISTING, availability: answersFor(days) },
  { ...LISTING, id: "LB", name: "Quiet Quartet", categories: ["music"], availability: [] },
];
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
