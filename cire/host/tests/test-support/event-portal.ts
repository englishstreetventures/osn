import { screen, waitFor } from "@tools/solid-testing";
import { expect, type Mock } from "vitest";
import { page } from "vitest/browser";

import { __resetEventsCache, type EventRow } from "../../src/lib/events-store";
import { createEventServer } from "./event-server";
import {
  type PageOptions,
  type PageRoutes,
  renderOrganiserPage,
  routeFetch,
} from "./organiser-page";
import { settle, type Theme } from "./picture-each";
import { resetViewCaches } from "./view-caches";

type Counts = readonly [invited: number, attending: number, maybe: number, declined: number];

/** The replies of `events`, by id. An event with no counts has nobody invited. */
export const repliesTo = (events: readonly EventRow[], counts: Record<string, Counts>) => ({
  events: events.flatMap(({ id, name }) => {
    const of = counts[id];
    if (!of) return [];
    const [invited, attending, maybe, declined] = of;
    const responded = attending + maybe + declined;
    return [
      {
        id,
        name,
        invited,
        attending,
        maybe,
        declined,
        responded,
        noResponse: Math.max(0, invited - responded),
        guests: [],
      },
    ];
  }),
});

/**
 * The Events page inside the portal's own bars and rail, in a window of the
 * given size: for what a layer outside the page can cover. The file hands its
 * `authFetch` mock in, as `organiser-page` asks.
 */
export async function openInPortal(
  authFetch: Mock,
  events: EventRow[],
  [width, height]: readonly [number, number],
  given: Partial<PageOptions> & {
    theme?: Theme;
    rsvps?: PageRoutes["rsvps"];
    /** Leave the replies on their way. */
    waiting?: boolean;
  } = {},
): Promise<ReturnType<typeof createEventServer>> {
  const { theme = "light", rsvps = { events: [] }, waiting = false, ...options } = given;
  const server = createEventServer(events);
  routeFetch(authFetch, { rsvps });
  const rest = authFetch.getMockImplementation()!;
  authFetch.mockImplementation((url: string, init?: RequestInit) =>
    /\/(events|changes)(\/|$)/.test(url.split("?")[0]!)
      ? server.authFetch(url, init)
      : rest(url, init),
  );
  await page.viewport(width, height);
  document.documentElement.dataset.theme = theme;
  renderOrganiserPage({ module: "events", sub: "index", ...options });
  await screen.findByRole("heading", { level: 3, name: /^(\d+ events? |Events$)/ });
  if (!waiting) {
    await waitFor(() => expect(document.querySelector("[data-replies='waiting']")).toBeNull());
  }
  await settle();
  return server;
}

/** Forgets what a case read. Call after `cleanup`. */
export function resetPortal(authFetch: Mock): void {
  authFetch.mockReset();
  __resetEventsCache();
  resetViewCaches();
  delete document.documentElement.dataset.theme;
  window.scrollTo(0, 0);
}
