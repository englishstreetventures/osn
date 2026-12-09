import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import EventsEditor from "../../src/components/EventsEditor";
import {
  __resetEventsCache,
  ensureEventsLoaded,
  invalidateEvents,
  patchCachedEvent,
} from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const HEAD = "rev_head";

function fallback(url: unknown) {
  return String(url).endsWith("/changes/head") ? json({ revision: HEAD }) : json({});
}

const EVENTS = [
  {
    id: "evt_1",
    name: "Ceremony",
    slug: "ceremony",
    sortOrder: 0,
    startAt: "2026-11-14T15:00:00+11:00",
    endAt: "2026-11-14T17:00:00+11:00",
    timezone: "Australia/Sydney",
    address: "St Mary's",
    description: "",
    dressCodeDescription: null,
    dressCodePalette: null,
    pinterestUrl: null,
    mapsUrl: null,
    imageUrl: null,
    imageCrop: null,
  },
];

beforeEach(() => {
  __resetEventsCache();
  __resetGuestsCache();
  __resetHouseholdsCache();
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  __resetEventsCache();
  __resetGuestsCache();
  __resetHouseholdsCache();
});

it("shows a load error instead of seeding an empty draft when the events load resolves stale", async () => {
  let resolveEventsFetch!: (res: Response) => void;
  const eventsFetch = new Promise<Response>((resolve) => {
    resolveEventsFetch = resolve;
  });
  authFetchMock.mockImplementation((url: string) => {
    const u = String(url);
    if (u.endsWith("/events")) return eventsFetch;
    return Promise.resolve(fallback(url));
  });

  render(() => <EventsEditor weddingId="wed_a" />);

  await waitFor(() =>
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/events"))).toBe(true),
  );

  invalidateEvents("wed_a");
  resolveEventsFetch(json(EVENTS));

  await waitFor(() => expect(screen.getByText(/Could not load the schedule/i)).toBeTruthy());
  expect(screen.queryByText("Ceremony")).toBeNull();
});

it("loads the schedule fresh after the head, even with a warm cache", async () => {
  await ensureEventsLoaded("wed_a", async () => [{ ...EVENTS[0]!, name: "Stale Ceremony" }]);
  authFetchMock.mockImplementation((url: string) => {
    const u = String(url);
    if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
    return Promise.resolve(fallback(url));
  });

  render(() => <EventsEditor weddingId="wed_a" />);

  await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
  expect(screen.queryByText("Stale Ceremony")).toBeNull();
  const urls = authFetchMock.mock.calls.map((c) => String(c[0]));
  expect(urls.findIndex((u) => u.endsWith("/changes/head"))).toBeLessThan(
    urls.findIndex((u) => u.endsWith("/events")),
  );
});

it("reopens on the events it read after the head, sending nothing before they are drawn", async () => {
  authFetchMock.mockImplementation((url: string) => {
    const u = String(url);
    if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
    return Promise.resolve(fallback(url));
  });
  const first = render(() => <EventsEditor weddingId="wed_a" />);
  await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
  first.unmount();
  authFetchMock.mockClear();

  render(() => <EventsEditor weddingId="wed_a" />);
  expect(screen.getByText("Ceremony")).toBeTruthy();
  expect(authFetchMock).not.toHaveBeenCalled();
  await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
  expect(String(authFetchMock.mock.calls[0]![0])).toMatch(/\/changes\/head$/);
});

it("reads the schedule again when the cached events changed since the head was read", async () => {
  authFetchMock.mockImplementation((url: string) => {
    const u = String(url);
    if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
    return Promise.resolve(fallback(url));
  });
  const first = render(() => <EventsEditor weddingId="wed_a" />);
  await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
  first.unmount();
  patchCachedEvent("wed_a", EVENTS[0]!.id, { imageUrl: "/img.jpg" });
  authFetchMock.mockClear();

  render(() => <EventsEditor weddingId="wed_a" />);
  await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
  const urls = authFetchMock.mock.calls.map((c) => String(c[0]));
  expect(urls.findIndex((u) => u.endsWith("/changes/head"))).toBeLessThan(
    urls.findIndex((u) => u.endsWith("/events")),
  );
  expect(urls.some((u) => u.endsWith("/events"))).toBe(true);
});

async function openOnceAndClose() {
  authFetchMock.mockImplementation((url: string) => {
    const u = String(url);
    if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
    return Promise.resolve(fallback(url));
  });
  const first = render(() => <EventsEditor weddingId="wed_a" />);
  await waitFor(() => expect(screen.getByText("Ceremony")).toBeTruthy());
  first.unmount();
  authFetchMock.mockClear();
}

function holdHead() {
  const held: { answer?: (res: Response) => void } = {};
  authFetchMock.mockImplementation((url: string) => {
    const u = String(url);
    if (u.endsWith("/changes/head") && !held.answer) {
      return new Promise<Response>((resolve) => {
        held.answer = resolve;
      });
    }
    if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
    return Promise.resolve(fallback(url));
  });
  return held;
}

it("keeps the edits and says the schedule is stale when the head moved under a dirty draft", async () => {
  await openOnceAndClose();
  const head = holdHead();

  render(() => <EventsEditor weddingId="wed_a" />);
  fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
  await waitFor(() => expect(screen.getByRole("dialog", { name: /Edit event/i })).toBeTruthy());
  fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "Wedding Ceremony" } });
  await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
  head.answer!(json({ revision: "rev_moved" }));

  await waitFor(() =>
    expect(
      screen.getByText("Someone else changed the schedule since you opened the editor."),
    ).toBeTruthy(),
  );
  expect(screen.getByDisplayValue("Wedding Ceremony")).toBeTruthy();
  expect(authFetchMock).toHaveBeenCalledTimes(1);
});

it("keeps a rename made while the moved head's events are read, with the drawer still open", async () => {
  await openOnceAndClose();
  const reception = { ...EVENTS[0]!, id: "evt_2", name: "Reception", slug: "reception" };
  let releaseEvents!: () => void;
  const eventsHeld = new Promise<void>((resolve) => (releaseEvents = resolve));
  const posted: Record<string, unknown>[] = [];
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/changes/head")) return json({ revision: "rev_moved" });
    if (u.endsWith("/events")) {
      await eventsHeld;
      return json([...EVENTS, { ...reception, sortOrder: 1 }]);
    }
    if (u.endsWith("/changes/preview")) {
      posted.push(JSON.parse(String(init?.body)));
      return json({ error: "stop here" }, 500);
    }
    return fallback(url);
  });

  render(() => <EventsEditor weddingId="wed_a" />);
  await waitFor(() =>
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/events"))).toBe(true),
  );
  fireEvent.click(screen.getAllByRole("button", { name: /^Edit$/i })[0]!);
  await waitFor(() => expect(screen.getByRole("dialog", { name: /Edit event/i })).toBeTruthy());
  fireEvent.input(screen.getByLabelText("Event name"), { target: { value: "Wedding Ceremony" } });
  const working = await waitFor(
    () => screen.getByRole("button", { name: "Working…" }) as HTMLButtonElement,
  );
  expect(working.disabled).toBe(true);

  releaseEvents();
  await waitFor(() => expect(screen.getByText("Reception")).toBeTruthy());
  expect(screen.getByRole("dialog", { name: /Edit event/i })).toBeTruthy();
  expect((screen.getByLabelText("Event name") as HTMLInputElement).value).toBe("Wedding Ceremony");
  expect(
    screen.queryByText("Someone else changed the schedule since you opened the editor."),
  ).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
  await waitFor(() => expect(posted).toHaveLength(1));
  expect(posted[0]!.baseRevision).toBe("rev_moved");
  const wire = posted[0]!.desiredState as { events: { name: string }[] };
  expect(wire.events.map((e) => e.name)).toEqual(["Wedding Ceremony", "Reception"]);
});

it("stops showing a cached schedule when the head is refused once drawn", async () => {
  await openOnceAndClose();
  authFetchMock.mockImplementation(async (url: string) =>
    String(url).endsWith("/changes/head") ? json({ error: "Forbidden" }, 403) : fallback(url),
  );

  render(() => <EventsEditor weddingId="wed_a" />);
  expect(screen.getByText("Ceremony")).toBeTruthy();
  await waitFor(() => expect(screen.queryByText("Ceremony")).toBeNull());
  expect(
    screen.getByText(
      "You can no longer edit the schedule. Reload the page to see your current access.",
    ),
  ).toBeTruthy();
});

it("reads nothing more when the editor closed before the head answered", async () => {
  await openOnceAndClose();
  const head = holdHead();

  const second = render(() => <EventsEditor weddingId="wed_a" />);
  await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
  second.unmount();
  head.answer!(json({ revision: "rev_moved" }));
  await new Promise((r) => setTimeout(r, 20));

  expect(authFetchMock).toHaveBeenCalledTimes(1);
});
