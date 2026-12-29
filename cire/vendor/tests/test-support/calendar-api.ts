import type { DayChange, DayStatus, VendorCalendar } from "../../src/lib/org-availability";
import { dashboardFetch } from "./dashboard";

const START = {
  calendars: () => new Map<string, VendorCalendar>(),
  answers: () => [] as (number | "lost")[],
  sent: () => [] as DayChange[][],
};

/**
 * cire-api's calendar routes, held in memory, over the dashboard's other
 * reads. A save applies each change as the API does: one with `from` only
 * while the day still holds that.
 */
export const api = {
  calendars: START.calendars(),
  /** What the listing's own routes answer; unset, the dashboard's listing. */
  listing: undefined as unknown,
  readStatus: 200,
  /** Each save's answer in turn, then 200s: a refusal, or `lost` for a save that is stored and never answered. */
  answers: START.answers(),
  sent: START.sent(),
  reads: 0,
  /** Held open, a save or a read waits on it after the API has done its part. */
  holdSave: null as Promise<void> | null,
  holdRead: null as Promise<void> | null,
};

export function resetApi(): void {
  api.calendars = START.calendars();
  api.listing = undefined;
  api.readStatus = 200;
  api.answers = START.answers();
  api.sent = START.sent();
  api.reads = 0;
  api.holdSave = null;
  api.holdRead = null;
}

/** A promise, and what settles it. */
export function gate(): { shut: Promise<void>; open: () => void } {
  let open: () => void = () => {};
  const shut = new Promise<void>((resolve) => (open = resolve));
  return { shut, open };
}

export const FIRST = "2026-12-07";
export const LAST = "2029-12-08";

export const calendar = (
  days: Record<string, DayStatus> = {},
  over: Partial<VendorCalendar> = {},
): VendorCalendar => ({
  state: "open",
  listed: "live",
  first: FIRST,
  last: LAST,
  days: Object.entries(days).map(([date, status]) => ({ date, status })),
  ...over,
});

/** December 2026, partly marked. */
export const MARKED = {
  "2026-12-12": "booked",
  "2026-12-18": "tentative",
  "2026-12-19": "available",
  "2026-12-20": "available",
  "2026-12-24": "blocked",
  "2026-12-25": "blocked",
  "2026-12-31": "booked",
} as const;

export const storedDays = (orgId: string): Record<string, DayStatus> =>
  Object.fromEntries(api.calendars.get(orgId)!.days.map((day) => [day.date, day.status]));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function store(orgId: string, changes: DayChange[]): VendorCalendar {
  const held = api.calendars.get(orgId)!;
  const days = new Map(held.days.map((day) => [day.date, day.status]));
  for (const { date, status, from } of changes) {
    if (from !== undefined && from !== (days.get(date) ?? null)) continue;
    if (status === null) days.delete(date);
    else days.set(date, status);
  }
  const sorted = [...days].map(([date, status]) => ({ date, status }));
  sorted.sort((a, b) => (a.date < b.date ? -1 : 1));
  const next = { ...held, days: sorted };
  api.calendars.set(orgId, next);
  return next;
}

export async function calendarFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const { pathname } = new URL(String(input));
  const orgId = pathname.split("/")[4]!;
  if (pathname.endsWith("/listing") && api.listing !== undefined) {
    return json({ listing: api.listing, canEdit: true });
  }
  if (!pathname.endsWith("/availability")) return dashboardFetch(input);
  if (init?.method !== "PATCH") {
    api.reads++;
    const answer =
      api.readStatus === 200
        ? json({ availability: api.calendars.get(orgId) ?? null })
        : json({ error: "x" }, api.readStatus);
    await api.holdRead;
    return answer;
  }
  const { changes } = JSON.parse(String(init.body)) as { changes: DayChange[] };
  api.sent.push(changes);
  const status = api.answers.shift() ?? 200;
  const next = status === 200 || status === "lost" ? store(orgId, changes) : null;
  await api.holdSave;
  if (status === "lost") throw new TypeError("Failed to fetch");
  return next ? json({ availability: next }) : json({ error: "x" }, status);
}
