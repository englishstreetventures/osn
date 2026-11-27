// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Overview is the module shell's home. It rolls up the shared caches (events +
 * guests) plus a settings + rsvps read into: a countdown to the wedding date,
 * RSVP totals across events, guests/schedule counts, and honest "coming soon"
 * snapshot cards for the Phase-1 planning modules (NO fabricated numbers — the
 * repo's no-mock-data rule). A brand-new wedding (no events, no guests) shows the
 * Getting-started checklist as its empty-state instead.
 */

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

// GettingStarted fetches its own snapshot — stub it so this suite stays on the
// Overview's own glue rather than the checklist's fetches.
vi.mock("../../src/components/GettingStarted", () => ({
  default: (p: { weddingId: string }) => <div data-testid="getting-started">{p.weddingId}</div>,
}));

import Overview from "../../src/components/Overview";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetEventsCache, invalidateEvents } from "../../src/lib/events-store";
import { __resetGuestsCache, invalidateGuests, setCachedGuests } from "../../src/lib/guests-store";
import { peekCachedRsvps, rsvpChangesAccessor } from "../../src/lib/rsvps-store";
import { settingsAccessor } from "../../src/lib/settings-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Route the six Overview fetches (settings, rsvps, events, guests, tasks, vendors) by
 *  URL so the order the component fires them in doesn't matter. */
function routeFetch(opts: {
  settings?: unknown;
  rsvps?: unknown;
  events?: unknown;
  guests?: unknown;
  tasks?: unknown;
  vendors?: unknown;
}) {
  authFetchMock.mockImplementation((url: string) => {
    if (url.endsWith("/settings")) return Promise.resolve(json({ wedding: opts.settings ?? {} }));
    if (url.endsWith("/rsvps")) return Promise.resolve(json({ events: opts.rsvps ?? [] }));
    if (url.endsWith("/events")) return Promise.resolve(json(opts.events ?? []));
    if (url.endsWith("/guests")) return Promise.resolve(json(opts.guests ?? []));
    if (url.endsWith("/tasks")) return Promise.resolve(json({ tasks: opts.tasks ?? [] }));
    if (url.endsWith("/vendors")) return Promise.resolve(json({ vendors: opts.vendors ?? [] }));
    return Promise.resolve(json({}, 404));
  });
}

const GUESTS = [
  {
    familyId: "fam_a",
    publicId: "P1",
    familyName: "A",
    firstName: "Al",
    lastName: "A",
    events: ["e1"],
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
  },
  {
    familyId: "fam_a",
    publicId: "P1",
    familyName: "A",
    firstName: "Bo",
    lastName: "A",
    events: ["e1"],
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
  },
  {
    familyId: "fam_b",
    publicId: "P2",
    familyName: "B",
    firstName: "Cy",
    lastName: "B",
    events: ["e1"],
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
  },
];
const EVENTS = [{ id: "e1", name: "Ceremony" }];
const RSVPS = [
  {
    id: "e1",
    name: "Ceremony",
    invited: 10,
    attending: 6,
    declined: 2,
    maybe: 1,
    responded: 9,
    noResponse: 1,
  },
  {
    id: "e2",
    name: "Reception",
    invited: 8,
    attending: 4,
    declined: 1,
    maybe: 0,
    responded: 5,
    noResponse: 3,
  },
];

describe("Overview", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    __resetBudgetCache();
    __resetEventsCache();
    __resetGuestsCache();
    __resetTasksCache();
    __resetVendorsCache();
  });

  it("shows the getting-started empty-state for a brand-new wedding", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: [],
      events: [],
      guests: [],
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("getting-started")).toBeTruthy());
    // No stat cards for an empty wedding — the checklist IS the home.
    expect(screen.queryByText(/attending across/i)).toBeNull();
  });

  it("renders a countdown, RSVP totals, and household/event counts once populated", async () => {
    // A future date so the countdown is a positive day count.
    const future = new Date();
    future.setDate(future.getDate() + 30);
    const iso = future.toISOString().slice(0, 10);
    routeFetch({
      settings: {
        weddingDate: iso,
        guestCountEstimate: 40,
        currency: "AUD",
        budgetTotalMinor: 5_000_00,
      },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);

    // Loaded first: the outline drawn meanwhile holds sample cards with the
    // same words.
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    // Countdown: ~30 days out (allow ±1 for the local-midnight rounding boundary).
    await waitFor(() => expect(screen.getByText(/days to go/i)).toBeTruthy());
    // The day count is shown ONCE (a headline number + a "days to go" label) —
    // no second line repeating the same figure (product-owner de-dupe). The exact
    // count floats ±1 across the local-midnight boundary, so read whatever the
    // headline renders and assert no OTHER element on the page holds that same
    // bare number (the old markup printed it twice: a big "30" + "30 days to go").
    // The figure comes just before its label.
    const headline = screen.getByText(/days to go/i).previousElementSibling!;
    const count = headline.textContent!.trim();
    expect(count).toMatch(/^\d+$/);
    // getAllByText(exact) matches only elements whose OWN text is exactly `count`.
    expect(screen.getAllByText(count, { exact: true })).toHaveLength(1);
    // RSVP roll-up: attending = 6 + 4 = 10 across 2 events.
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    // Households deduped from the repeated-per-member rows: fam_a + fam_b = 2.
    const guestsCard = screen.getByText("Households").closest("div")!;
    expect(guestsCard.textContent).toContain("2");
  });

  it("draws a revisit at once from the caches, sending nothing", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    const routed = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation((url: string) =>
      url.endsWith("/rsvp-changes")
        ? Promise.resolve(
            json({
              households: 0,
              truncated: false,
              items: [],
              digest: { available: false, enabled: true },
            }),
          )
        : routed(url),
    );
    const first = render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    // The outline drawn while it loads holds sample replies with the same
    // words, so the loaded page is the one with no outline.
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    first.unmount();
    const reads = authFetchMock.mock.calls.length;

    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    // Drawn in the mount itself: no placeholder, no request.
    expect(document.querySelector("[data-skeleton-outline]")).toBeNull();
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    expect(authFetchMock.mock.calls.length).toBe(reads);
  });

  it("holds the outline, not Getting started, while empty rows known stale are read again", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: [],
      guests: [],
    });
    const first = render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("getting-started")).toBeTruthy());
    first.unmount();
    // A spreadsheet import filled the events and guests since; the caches
    // still hold the empty rows, marked stale.
    invalidateEvents("wed_1");
    invalidateGuests("wed_1");
    let releaseEvents!: () => void;
    const eventsHeld = new Promise<void>((resolve) => (releaseEvents = resolve));
    const routed = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/events")) {
        await eventsHeld;
        return json(EVENTS);
      }
      if (url.endsWith("/guests")) return json(GUESTS);
      return routed(url);
    });

    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    expect(screen.queryByTestId("getting-started")).toBeNull();
    expect(document.querySelector("[data-skeleton-outline]")).not.toBeNull();

    releaseEvents();
    // The outline drawn while it loads holds sample replies with the same
    // words, so the loaded page is the one with no outline.
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    expect(screen.queryByTestId("getting-started")).toBeNull();
  });

  it("draws the briefing at once from stale rows that are not empty", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    const first = render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    // The outline drawn while it loads holds sample replies with the same
    // words, so the loaded page is the one with no outline.
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    first.unmount();
    // A schedule save leaves the guests stale; it cannot empty the list.
    invalidateGuests("wed_1");

    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    expect(document.querySelector("[data-skeleton-outline]")).toBeNull();
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
  });

  it("starts the RSVP-changes read with its own and shows the card once the page loads", async () => {
    let feedStartedBeforePageLoaded = false;
    let settingsRequested = false;
    const inner = (url: string) => {
      if (url.endsWith("/rsvp-changes")) {
        feedStartedBeforePageLoaded = !settingsRequested;
        return Promise.resolve(
          json({
            households: 1,
            truncated: false,
            items: [
              {
                familyId: "fam_a",
                familyName: "A",
                kinds: ["reply_new"],
                at: new Date().toISOString(),
              },
            ],
            digest: { available: false, enabled: true },
          }),
        );
      }
      return null;
    };
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    const routed = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation((url: string) => {
      const feed = inner(url);
      if (feed) return feed;
      if (url.endsWith("/settings")) settingsRequested = true;
      return routed(url);
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    expect(await screen.findByText("RSVP changes since your last visit")).toBeTruthy();
    expect(feedStartedBeforePageLoaded).toBe(true);
    // The rest of the page is there too.
    expect(screen.getByText(/No date yet/i)).toBeTruthy();
  });

  it("keeps the page when the RSVP-changes read fails", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/No date yet/i)).toBeTruthy());
    expect(screen.queryByText("RSVP changes since your last visit")).toBeNull();
  });

  /** The page's reads as `routeFetch` answers them, except `refused` paths. */
  function routeWithRefusals(refused: Record<string, number>) {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    const routed = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation((url: string) => {
      const path = Object.keys(refused).find((p) => url.endsWith(p));
      return path ? Promise.resolve(json({ error: "refused" }, refused[path])) : routed(url);
    });
  }

  it("sends a signed-out organiser to sign in from a page read, and caches nothing", async () => {
    routeWithRefusals({ "/settings": 401 });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(settingsAccessor("wed_1")()).toBeNull();
  });

  it("caches nothing from a page read the API refused", async () => {
    routeWithRefusals({ "/settings": 403, "/rsvps": 500 });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() =>
      expect(authFetchMock.mock.calls.map(([url]) => String(url).split("/").pop())).toEqual(
        expect.arrayContaining(["settings", "rsvps"]),
      ),
    );
    // Let both answers settle before looking at what they left.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settingsAccessor("wed_1")()).toBeNull();
    expect(peekCachedRsvps("wed_1")).toBeNull();
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("keeps the digest switch's new state in the card's cache", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    const routed = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith("/rsvp-changes/digest")) {
        return Promise.resolve(json({ enabled: JSON.parse(String(init?.body)).enabled }));
      }
      if (url.endsWith("/rsvp-changes")) {
        return Promise.resolve(
          json({
            households: 0,
            truncated: false,
            items: [],
            digest: { available: true, enabled: true },
          }),
        );
      }
      return routed(url);
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    const box = await screen.findByRole("checkbox", { name: "Email me a daily summary" });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(box).not.toBeChecked());
    expect(rsvpChangesAccessor("wed_1")()?.digest.enabled).toBe(false);
  });

  it("prompts to set a date when none is set (no fabricated countdown)", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/No date yet/i)).toBeTruthy());
    expect(screen.getByText(/Set your wedding date/i)).toBeTruthy();
  });

  it("renders the Checklist live widget and Budget live widget", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
      tasks: [],
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    // Both Checklist and Budget cards are live (no "Soon" badge, no "Coming soon" text).
    await waitFor(() => expect(screen.getByText("Checklist")).toBeTruthy());
    expect(screen.getByText("Budget")).toBeTruthy();
    // Budget is a live widget — no "Soon" or "Coming soon".
    expect(screen.queryByText(/Coming soon/i)).toBeNull();
    // Checklist shows the live empty state (tasks loaded, none open).
    await waitFor(() => expect(screen.getByText(/No tasks yet/i)).toBeTruthy());
  });

  /**
   * Regression test for #620: `vendorCount` used to read
   * `cache.get(weddingId)?.vendors() ?? null`, so from a COLD cache the
   * optional chain short-circuited before the accessor ran, `vendorCountValue`
   * registered zero dependencies, and the Vendors card never left "Loading
   * your vendors…" even once the fetch resolved. This starts the cache cold
   * (no `setCachedVendors` before render, unlike the pre-seeded tests
   * elsewhere in this file) so the widget can only pass if the memo actually
   * subscribes to the load.
   */
  it("shows the live vendor count once the cold vendors cache resolves", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
      tasks: [],
      vendors: [
        { id: "v1", weddingId: "wed_1", name: "Florist", category: "florals", status: "booked" },
        { id: "v2", weddingId: "wed_1", name: "Caterer", category: "catering", status: "quoted" },
        { id: "v3", weddingId: "wed_1", name: "DJ", category: "music", status: "researching" },
      ],
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    // The vendors cache starts cold (nothing seeded before render), so this
    // can only pass if `vendorCountValue` actually subscribes to the load —
    // the #620 bug left it permanently stuck on the "Loading your vendors…"
    // fallback because the memo captured its (dependency-free) `null` value
    // before the fetch ever resolved. The count ("3") sits in its own <span>
    // inside the card's <p>, so match on the card's normalised text instead
    // of a single text node.
    const vendorsCard = (await screen.findByText("Vendors")).closest("button")!;
    await waitFor(() =>
      expect(vendorsCard.textContent!.replace(/\s+/g, " ").trim()).toMatch(/3 vendors tracked/i),
    );
    expect(vendorsCard.textContent).not.toMatch(/Loading your vendors…/i);
  });

  it("drops the Vendors card, and its fetch, when the module is locked", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
      tasks: [],
      vendors: [
        { id: "v1", weddingId: "wed_1", name: "Florist", category: "florals", status: "booked" },
      ],
    });
    render(() => <Overview weddingId="wed_1" tier="gold" onNavigate={vi.fn()} />);
    // Wait for the rest of Overview, so the absence below is a real absence
    // rather than a snapshot taken before the resource settled.
    await screen.findByText(/Guests/i);
    expect(screen.queryByText("Vendors")).toBeNull();
    // A card the wedding cannot open is not worth a round trip. The shell would
    // coerce the module back to Overview anyway, so the count has no reader.
    expect(authFetchMock.mock.calls.some(([url]) => String(url).endsWith("/vendors"))).toBe(false);
  });

  /**
   * An Ivory wedding: the API answers 402 to `/tasks` and `/budget`. A refused
   * tasks read used to reject the whole snapshot, which blanked the guest and
   * event counts and dropped the page onto the getting-started empty state.
   * The routes here answer 402 exactly as the API does, so a regression that
   * fetched them would show up as the counts going missing, not only as the
   * request below.
   */
  it("keeps an Ivory wedding's counts, and reads neither tasks nor budget", async () => {
    authFetchMock.mockImplementation((url: string) => {
      if (url.endsWith("/settings")) {
        return Promise.resolve(
          json({ wedding: { weddingDate: null, currency: "AUD", budgetTotalMinor: null } }),
        );
      }
      if (url.endsWith("/rsvps")) return Promise.resolve(json({ events: RSVPS }));
      if (url.endsWith("/events")) return Promise.resolve(json(EVENTS));
      if (url.endsWith("/guests")) return Promise.resolve(json(GUESTS));
      if (url.endsWith("/tasks") || url.endsWith("/budget") || url.endsWith("/vendors")) {
        return Promise.resolve(json({ error: "payment_required", tier: "gold" }, 402));
      }
      return Promise.resolve(json({}, 404));
    });
    render(() => <Overview weddingId="wed_1" tier="ivory" onNavigate={vi.fn()} />);

    // The populated page, not the empty state: households and events counted.
    // The outline drawn while it loads holds sample replies with the same
    // words, so the loaded page is the one with no outline.
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    expect(screen.queryByTestId("getting-started")).toBeNull();
    const counts = screen.getByText("Households").closest("dl")!;
    expect(counts.textContent).toMatch(/Households\s*2/);
    expect(counts.textContent).toMatch(/Events\s*1/);

    // No card for a module the tier does not include.
    expect(screen.queryByText("Checklist")).toBeNull();
    expect(screen.queryByText("Budget")).toBeNull();
    expect(screen.queryByText("Vendors")).toBeNull();

    // And no read of one: each would be a guaranteed 402.
    const requested = authFetchMock.mock.calls.map(([url]) => String(url));
    for (const path of ["/tasks", "/budget", "/vendors"]) {
      expect(
        requested.some((url) => url.endsWith(path)),
        `${path} requested`,
      ).toBe(false);
    }
  });

  it("shows the Checklist and Budget cards on Gold and reads both", async () => {
    routeFetch({
      settings: { weddingDate: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
      tasks: [],
    });
    render(() => <Overview weddingId="wed_1" tier="gold" onNavigate={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/No tasks yet/i)).toBeTruthy());
    expect(screen.getByText("Budget")).toBeTruthy();
    const requested = authFetchMock.mock.calls.map(([url]) => String(url));
    expect(requested.some((url) => url.endsWith("/tasks"))).toBe(true);
    expect(requested.some((url) => url.endsWith("/budget"))).toBe(true);
  });

  it("renders the RSVP progress bar and per-event attending breakdown", async () => {
    authFetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/settings"))
        return json({ wedding: { weddingDate: null, currency: "AUD", budgetTotalMinor: null } });
      if (url.endsWith("/rsvps"))
        return json({
          events: [
            {
              id: "e1",
              name: "Ceremony",
              invited: 50,
              attending: 42,
              declined: 3,
              maybe: 1,
              responded: 46,
              noResponse: 4,
            },
            {
              id: "e2",
              name: "Reception",
              invited: 60,
              attending: 48,
              declined: 2,
              maybe: 0,
              responded: 50,
              noResponse: 10,
            },
          ],
        });
      if (url.endsWith("/tasks")) return json({ tasks: [] });
      if (url.endsWith("/events")) return json([]);
      if (url.endsWith("/guests")) return json([]);
      if (url.endsWith("/budget"))
        return json({ items: [], payments: [], budgetTotalMinor: null, currency: "AUD" });
      return json({}, 404);
    });
    setCachedGuests("wed_1", [{ familyId: "fam_a", firstName: "Al" } as never]);
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={() => {}} />);

    // Loaded first: the outline drawn meanwhile holds a sample "Ceremony" too.
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    // Per-event line for the Ceremony shows its attending count.
    const ceremony = await screen.findByText("Ceremony");
    expect(ceremony.closest("div,li,p")?.textContent).toMatch(/42/);
    expect(screen.getByText("Reception")).toBeInTheDocument();
    // The RSVP progress bar is present.
    expect(screen.getAllByRole("progressbar").length).toBeGreaterThan(0);
  });
  it("counts a date gone by in days ago, and one event in the singular", async () => {
    const past = new Date();
    past.setDate(past.getDate() - 3);
    routeFetch({
      settings: { weddingDate: past.toISOString().slice(0, 10), currency: "AUD" },
      rsvps: [RSVPS[0]],
      events: EVENTS,
      guests: GUESTS,
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    expect(screen.getByText(/days ago$/)).toBeTruthy();
    expect(screen.queryByText(/to go$/)).toBeNull();
    expect(screen.getByText("attending across 1 event")).toBeTruthy();
  });

  it("lists the first five events' attending counts, then how many more", async () => {
    const six = Array.from({ length: 6 }, (_, i) => ({
      ...RSVPS[0]!,
      id: `e${i + 1}`,
      name: `Event ${i + 1}`,
      attending: i,
    }));
    routeFetch({ rsvps: six, events: EVENTS, guests: GUESTS });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    // The card's label says "Attending" once; a row is the event and its
    // figure alone, and the list carries the label as its name.
    const list = await screen.findByRole("list", { name: "Attending by event" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      "Event 10",
      "Event 21",
      "Event 32",
      "Event 43",
      "Event 54",
      "+1 more",
    ]);
  });

  it("lists five events with no line for more", async () => {
    const five = Array.from({ length: 5 }, (_, i) => ({
      ...RSVPS[0]!,
      id: `e${i + 1}`,
      name: `E${i}`,
    }));
    routeFetch({ rsvps: five, events: EVENTS, guests: GUESTS });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    const card = (await screen.findByText("Attending by event")).parentElement!;
    expect(within(card).getAllByRole("listitem")).toHaveLength(5);
    expect(within(card).queryByText(/more$/)).toBeNull();
  });

  it("draws no attending-by-event card when no event has a tally", async () => {
    routeFetch({ rsvps: [], events: EVENTS, guests: GUESTS });
    render(() => <Overview weddingId="wed_1" tier="crimson" onNavigate={vi.fn()} />);
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    await screen.findByText("Guests & events");
    expect(screen.queryByText("Attending by event")).toBeNull();
  });
});
