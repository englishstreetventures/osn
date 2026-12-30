import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

vi.mock("../../src/components/GettingStarted", () => ({
  default: (p: { weddingId: string }) => <div data-testid="getting-started">{p.weddingId}</div>,
}));

import Overview from "../../src/components/Overview";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { addDays, localDay } from "../../src/lib/days";
import { __resetEventsCache, invalidateEvents } from "../../src/lib/events-store";
import { __resetGuestsCache, invalidateGuests, setCachedGuests } from "../../src/lib/guests-store";
import { peekCachedRsvps, rsvpChangesAccessor } from "../../src/lib/rsvps-store";
import { settingsAccessor } from "../../src/lib/settings-store";
import { __resetTasksCache, ensureTasks } from "../../src/lib/tasks-store";
import type { Tier } from "../../src/lib/tiers";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";
import { NO_BUDGET } from "../test-support/vendor-budget-server";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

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
    if (url.endsWith("/tasks"))
      return Promise.resolve(json({ tasks: opts.tasks ?? [], viewerHostId: null }));
    if (url.endsWith("/budget")) return Promise.resolve(json(NO_BUDGET));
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
const inDays = (days: number, name = "Ceremony") => {
  const start = isoToEpochMilliseconds(`${addDays(localDay(epochMilliseconds()), days)}T15:00:00`);
  return { id: `ev_${name}`, name, startAt: epochMillisecondsToIso(start) };
};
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

const HEAD = /^(Countdown|Wedding month)$/;
const countdown = () => screen.getByText(HEAD).parentElement!;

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
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: [],
      events: [],
      guests: [],
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("getting-started")).toBeTruthy());
    expect(screen.queryByText(/attending across/i)).toBeNull();
  });

  it("renders a countdown, RSVP totals, and household/event counts once populated", async () => {
    routeFetch({
      settings: {
        weddingMonth: "2099-06",
        guestCountEstimate: 40,
        currency: "AUD",
        budgetTotalMinor: 5_000_00,
      },
      rsvps: RSVPS,
      events: [inDays(30)],
      guests: GUESTS,
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);

    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    await waitFor(() => expect(screen.getByText(/days to go/i)).toBeTruthy());
    const headline = screen.getByText(/days to go/i).previousElementSibling!;
    const count = headline.textContent!.trim();
    expect(count).toBe("30");
    expect(countdown().textContent).toContain("Ceremony");
    expect(within(countdown()).getAllByText(count, { exact: true })).toHaveLength(1);
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    const guestsCard = screen.getByText("Households").closest("div")!;
    expect(guestsCard.textContent).toContain("2");
  });

  it("draws a revisit at once from the caches, sending nothing", async () => {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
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
    const first = render(() => (
      <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />
    ));
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    first.unmount();
    const reads = authFetchMock.mock.calls.length;

    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    expect(document.querySelector("[data-skeleton-outline]")).toBeNull();
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    expect(authFetchMock.mock.calls.length).toBe(reads);
  });

  it("holds the outline, not Getting started, while empty rows known stale are read again", async () => {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: [],
      guests: [],
    });
    const first = render(() => (
      <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />
    ));
    await waitFor(() => expect(screen.getByTestId("getting-started")).toBeTruthy());
    first.unmount();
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

    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    expect(screen.queryByTestId("getting-started")).toBeNull();
    expect(document.querySelector("[data-skeleton-outline]")).not.toBeNull();

    releaseEvents();
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    expect(screen.queryByTestId("getting-started")).toBeNull();
  });

  it("draws the briefing at once from stale rows that are not empty", async () => {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    const first = render(() => (
      <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />
    ));
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    first.unmount();
    invalidateGuests("wed_1");

    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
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
                at: epochMillisecondsToIso(epochMilliseconds()),
              },
            ],
            digest: { available: false, enabled: true },
          }),
        );
      }
      return null;
    };
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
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
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    expect(await screen.findByText("RSVP changes since your last visit")).toBeTruthy();
    expect(feedStartedBeforePageLoaded).toBe(true);
    expect(screen.getByText(/No month yet/i)).toBeTruthy();
  });

  it("keeps the page when the RSVP-changes read fails", async () => {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/No month yet/i)).toBeTruthy());
    expect(screen.queryByText("RSVP changes since your last visit")).toBeNull();
  });

  function routeWithRefusals(refused: Record<string, number>) {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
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
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(settingsAccessor("wed_1")()).toBeNull();
  });

  it("caches nothing from a page read the API refused", async () => {
    routeWithRefusals({ "/settings": 403, "/rsvps": 500 });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    await waitFor(() =>
      expect(authFetchMock.mock.calls.map(([url]) => String(url).split("/").pop())).toEqual(
        expect.arrayContaining(["settings", "rsvps"]),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settingsAccessor("wed_1")()).toBeNull();
    expect(peekCachedRsvps("wed_1")).toBeNull();
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("keeps the digest switch's new state in the card's cache", async () => {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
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
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    const box = await screen.findByRole("switch", { name: "Email me a daily summary" });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(box).not.toBeChecked());
    expect(rsvpChangesAccessor("wed_1")()?.digest.enabled).toBe(false);
  });

  it("prompts to set a month when none is set (no fabricated countdown)", async () => {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/No month yet/i)).toBeTruthy());
    expect(screen.getByText(/Set your wedding month/i)).toBeTruthy();
  });

  it("renders the Checklist live widget and Budget live widget", async () => {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
      tasks: [],
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    expect(await screen.findByRole("button", { name: /^Checklist/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Budget/ })).toBeTruthy();
    expect(screen.queryByText(/Coming soon/i)).toBeNull();
    await waitFor(() => expect(screen.getByText(/No tasks yet/i)).toBeTruthy());
  });

  it("shows the live vendor count once the cold vendors cache resolves", async () => {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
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
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    const vendorsCard = await screen.findByRole("button", { name: /^Vendors/ });
    await waitFor(() =>
      expect(vendorsCard.textContent!.replace(/\s+/g, " ").trim()).toMatch(/3 vendors tracked/i),
    );
    expect(vendorsCard.querySelector("[data-skeleton-outline]")).toBeNull();
  });

  it.each([
    ["ivory", []],
    ["gold", ["Checklist", "Budget"]],
    ["crimson", ["Checklist", "Vendors", "Budget"]],
  ] as const)("outlines the %s plan's own cards while it loads", (tier, cards) => {
    authFetchMock.mockReturnValue(new Promise<Response>(() => {}));
    render(() => <Overview weddingId="wed_1" tier={tier} canManage onNavigate={vi.fn()} />);
    const outline = document.querySelector("[data-skeleton-outline] .overview-modules")!;
    expect([...outline.children].map((card) => card.firstElementChild?.textContent)).toEqual([
      ...cards,
    ]);
  });

  it("drops the Vendors card, and its fetch, on a plan without the list", async () => {
    routeFetch({
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
      tasks: [],
      vendors: [
        { id: "v1", weddingId: "wed_1", name: "Florist", category: "florals", status: "booked" },
      ],
    });
    render(() => <Overview weddingId="wed_1" tier="gold" canManage onNavigate={vi.fn()} />);
    await screen.findByText(/Guests/i);
    expect(screen.queryByText("Vendors")).toBeNull();
    expect(authFetchMock.mock.calls.some(([url]) => String(url).endsWith("/vendors"))).toBe(false);
  });

  it("keeps an Ivory wedding's counts, and reads neither tasks nor budget", async () => {
    authFetchMock.mockImplementation((url: string) => {
      if (url.endsWith("/settings")) {
        return Promise.resolve(
          json({ wedding: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null } }),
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
    render(() => <Overview weddingId="wed_1" tier="ivory" canManage onNavigate={vi.fn()} />);

    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
    expect(screen.queryByTestId("getting-started")).toBeNull();
    const counts = screen.getByText("Households").closest("dl")!;
    expect(counts.textContent).toMatch(/Households\s*2/);
    expect(counts.textContent).toMatch(/Events\s*1/);

    expect(screen.queryByText("Checklist")).toBeNull();
    expect(screen.queryByText("Budget")).toBeNull();
    expect(screen.queryByText("Vendors")).toBeNull();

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
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
      tasks: [],
    });
    render(() => <Overview weddingId="wed_1" tier="gold" canManage onNavigate={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/No tasks yet/i)).toBeTruthy());
    expect(screen.getByText("Budget")).toBeTruthy();
    const requested = authFetchMock.mock.calls.map(([url]) => String(url));
    expect(requested.some((url) => url.endsWith("/tasks"))).toBe(true);
    expect(requested.some((url) => url.endsWith("/budget"))).toBe(true);
  });

  describe("when the plan changes while it is open", () => {
    const POPULATED = {
      settings: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null },
      rsvps: RSVPS,
      events: EVENTS,
      guests: GUESTS,
      tasks: [],
    };
    const FAILED = /Couldn't load your/;
    const reads = (path: string) =>
      authFetchMock.mock.calls.filter(([url]) => String(url).endsWith(path)).length;
    const card = async (name: string) => (await screen.findByText(name)).closest("button")!;
    const isHollow = (one: HTMLElement) => one.querySelector("[data-skeleton-outline]") !== null;

    function holdReads(path: string) {
      const routed = authFetchMock.getMockImplementation()!;
      const answers: ((res: Response) => void)[] = [];
      authFetchMock.mockImplementation((url: string) =>
        url.endsWith(path) ? new Promise((resolve) => answers.push(resolve)) : routed(url),
      );
      return answers;
    }

    async function on(first: Tier) {
      const [tier, setTier] = createSignal<Tier>(first);
      render(() => <Overview weddingId="wed_1" tier={tier()} canManage onNavigate={vi.fn()} />);
      await waitFor(() =>
        expect(document.querySelector("[data-skeleton-outline]"), "loading outline").toBeNull(),
      );
      expect(screen.getByText(/attending across 2 events/i)).toBeTruthy();
      return (next: Tier) => {
        setTier(next);
        flush();
      };
    }

    it("reads what each plan opens, once, and shows its card waiting and never failed", async () => {
      routeFetch(POPULATED);
      const tasks = holdReads("/tasks");
      const move = await on("ivory");
      move("gold");
      const checklist = await card("Checklist");
      expect(isHollow(checklist)).toBe(true);
      expect(screen.queryByText(FAILED)).toBeNull();
      expect(screen.getByText("Loading the rest of your overview…")).toBeTruthy();
      await waitFor(() => expect(tasks).toHaveLength(1));
      tasks[0]!(json({ tasks: [], viewerHostId: null }));
      await screen.findByText(/No tasks yet/i);
      await screen.findByText(/No budget yet/i);
      await waitFor(() =>
        expect(screen.queryByText("Loading the rest of your overview…")).toBeNull(),
      );
      expect(reads("/vendors")).toBe(0);
      move("crimson");
      await screen.findByText(/No vendors yet/i);
      expect(screen.queryByText(FAILED)).toBeNull();
      expect([reads("/tasks"), reads("/budget"), reads("/vendors")]).toEqual([1, 1, 1]);
    });

    it("says that a read the plan opened has failed, in its own card alone", async () => {
      routeFetch(POPULATED);
      const tasks = holdReads("/tasks");
      const move = await on("ivory");
      move("gold");
      await waitFor(() => expect(tasks).toHaveLength(1));
      tasks[0]!(json({}, 500));
      expect(await screen.findByText(FAILED)).toHaveTextContent("your tasks");
      await screen.findByText(/No budget yet/i);
      expect(redirectSpy).not.toHaveBeenCalled();
    });

    it("sends a signed-out organiser to sign in from a read the plan opened", async () => {
      routeFetch(POPULATED);
      const tasks = holdReads("/tasks");
      const move = await on("ivory");
      move("gold");
      await waitFor(() => expect(tasks).toHaveLength(1));
      tasks[0]!(json({}, 401));
      await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    });

    it("shows no failure for a read still out when its plan was taken away, nor once it is back", async () => {
      routeFetch(POPULATED);
      const tasks = holdReads("/tasks");
      const move = await on("ivory");
      move("gold");
      await waitFor(() => expect(tasks).toHaveLength(1));
      move("ivory");
      expect(screen.queryByText("Checklist")).toBeNull();
      const stillOut = ensureTasks("wed_1", authFetchMock);
      expect(tasks).toHaveLength(1);
      tasks[0]!(json({ error: "payment_required", tier: "gold" }, 402));
      await expect(stillOut).rejects.toThrow("402");
      flush();
      expect(screen.queryByText(FAILED)).toBeNull();
      expect(screen.queryByText("Loading the rest of your overview…")).toBeNull();
      expect(redirectSpy).not.toHaveBeenCalled();
      move("gold");
      expect(isHollow(await card("Checklist"))).toBe(true);
      expect(screen.queryByText(FAILED)).toBeNull();
      await waitFor(() => expect(tasks).toHaveLength(2));
      tasks[1]!(json({ tasks: [], viewerHostId: null }));
      await screen.findByText(/No tasks yet/i);
    });
  });

  it("renders the RSVP progress bar and per-event attending breakdown", async () => {
    authFetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/settings"))
        return json({ wedding: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null } });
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
      if (url.endsWith("/tasks")) return json({ tasks: [], viewerHostId: null });
      if (url.endsWith("/events")) return json([]);
      if (url.endsWith("/guests")) return json([]);
      if (url.endsWith("/budget"))
        return json({ items: [], payments: [], budgetTotalMinor: null, currency: "AUD" });
      return json({}, 404);
    });
    setCachedGuests("wed_1", [{ familyId: "fam_a", firstName: "Al" } as never]);
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);

    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    const ceremony = await within(
      await screen.findByRole("list", { name: "Attending by event" }),
    ).findByText("Ceremony");
    expect(ceremony.closest("div,li,p")?.textContent).toMatch(/42/);
    expect(screen.getByText("Reception")).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar").length).toBeGreaterThan(0);
  });

  it("counts one event in the singular", async () => {
    routeFetch({ rsvps: [RSVPS[0]], events: EVENTS, guests: GUESTS });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    expect(await screen.findByText("attending across 1 event")).toBeTruthy();
  });

  describe("the countdown", () => {
    const JUNE = { weddingMonth: "2099-06", weddingDate: "2099-06-01", currency: "AUD" };
    const open = async (events: unknown, settings: unknown = JUNE) => {
      routeFetch({ settings, rsvps: RSVPS, events, guests: GUESTS });
      render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
      await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
      return countdown().textContent;
    };

    it.each([
      [
        "the first event of two",
        [inDays(40, "Church wedding"), inDays(12)],
        /^Countdown12days to goCeremony$/,
      ],
      [
        "the next once the first has passed",
        [inDays(-1), inDays(40, "Church wedding")],
        /^Countdown40days to goChurch wedding$/,
      ],
      [
        "a party before the wedding's month",
        [inDays(9, "Engagement party")],
        /^Countdown9days to goEngagement party$/,
      ],
      ["an event today", [inDays(0)], /^CountdownToday!Ceremony$/],
      ["an event tomorrow", [inDays(1)], /^CountdownTomorrow!Ceremony$/],
    ])("counts to %s, by name", async (_case, events, words) => {
      expect(await open(events)).toMatch(words);
      expect(countdown().textContent).not.toContain("June 2099");
    });

    it("shows the month and no number once every event has passed", async () => {
      expect(await open([inDays(-3), inDays(-40, "Engagement party")])).toBe(
        "Wedding monthJune 2099",
      );
    });

    it("shows the month of the date an older API answers alone", async () => {
      expect(await open([inDays(-3)], { weddingDate: "2099-06-20", currency: "AUD" })).toBe(
        "Wedding monthJune 2099",
      );
    });

    it("shows the month and no number when the events cannot be read", async () => {
      routeFetch({ settings: JUNE, rsvps: RSVPS, guests: GUESTS });
      const routed = authFetchMock.getMockImplementation()!;
      authFetchMock.mockImplementation((url: string) =>
        url.endsWith("/events") ? Promise.resolve(json({}, 500)) : routed(url),
      );
      render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
      await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
      expect(countdown().textContent).toBe("Wedding monthJune 2099");
      expect(redirectSpy).not.toHaveBeenCalled();
    });

    it("says the month could not be loaded, not that there is none, when the settings cannot be read", async () => {
      routeFetch({ rsvps: RSVPS, events: [inDays(-3)], guests: GUESTS });
      const routed = authFetchMock.getMockImplementation()!;
      authFetchMock.mockImplementation((url: string) =>
        url.endsWith("/settings") ? Promise.resolve(json({}, 500)) : routed(url),
      );
      render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
      await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
      expect(countdown().textContent).toBe(
        "Wedding monthError: Couldn't load your wedding month. Refresh to try again.",
      );
      expect(within(countdown()).queryByRole("button")).toBeNull();
    });

    it("says there is no month yet with neither, and sends an owner to set it", async () => {
      const onNavigate = vi.fn();
      routeFetch({
        settings: { weddingMonth: null, weddingDate: null },
        rsvps: RSVPS,
        events: [inDays(-3)],
        guests: GUESTS,
      });
      render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={onNavigate} />);
      expect(await screen.findByText("No month yet")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Set your wedding month/ }));
      expect(onNavigate).toHaveBeenCalledWith("settings", "wedding");
    });

    it("says there is no month yet, and offers no button, to anyone who cannot set it", async () => {
      routeFetch({
        settings: { weddingMonth: null, weddingDate: null },
        rsvps: RSVPS,
        events: [inDays(-3)],
        guests: GUESTS,
      });
      render(() => (
        <Overview weddingId="wed_1" tier="crimson" canManage={false} onNavigate={vi.fn()} />
      ));
      expect(await screen.findByText("No month yet")).toBeTruthy();
      expect(countdown().textContent).toBe("Wedding monthNo month yet");
      expect(within(countdown()).queryByRole("button")).toBeNull();
    });

    it("keeps Getting started alone for a wedding with a month and nothing else", async () => {
      routeFetch({ settings: JUNE, rsvps: [], events: [], guests: [] });
      render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
      expect(await screen.findByTestId("getting-started")).toBeTruthy();
      expect(screen.queryByText(HEAD)).toBeNull();
      expect(screen.queryByText("June 2099")).toBeNull();
    });
  });

  it("lists the first five events' attending counts, then how many more", async () => {
    const six = Array.from({ length: 6 }, (_, i) => ({
      ...RSVPS[0]!,
      id: `e${i + 1}`,
      name: `Event ${i + 1}`,
      attending: i,
    }));
    routeFetch({ rsvps: six, events: EVENTS, guests: GUESTS });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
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
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    const card = (await screen.findByText("Attending by event")).parentElement!;
    expect(within(card).getAllByRole("listitem")).toHaveLength(5);
    expect(within(card).queryByText(/more$/)).toBeNull();
  });

  it("draws no attending-by-event card when no event has a tally", async () => {
    routeFetch({ rsvps: [], events: EVENTS, guests: GUESTS });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    await waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
    await screen.findByText("Guests & events");
    expect(screen.queryByText("Attending by event")).toBeNull();
  });
});
