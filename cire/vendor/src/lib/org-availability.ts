import type { AvailabilityChange } from "@cire/ui/availability-calendar";
import { isAuthExpired } from "@shared/rp-auth";
import { type Accessor, createMemo, createSignal, onCleanup } from "solid-js";

import { apiUrl, redirectToLogin } from "./api";

type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** What a vendor marks a day. Couples read `booked` and `blocked` as unavailable. */
export type DayStatus = "available" | "tentative" | "booked" | "blocked";

export type DayChange = AvailabilityChange<DayStatus>;

/** An organisation's calendar, as `GET /api/vendor/orgs/:orgId/availability` answers it. */
export interface VendorCalendar {
  /** `awaiting_confirmation`: a claim an operator has not confirmed, which no one can mark yet. */
  state: "open" | "awaiting_confirmation";
  /** The listing's own state: couples see the calendar of a `live` one. */
  listed: string;
  /** The first and last days that can be marked, `YYYY-MM-DD`. */
  first: string;
  last: string;
  days: { date: string; status: DayStatus }[];
}

const MAX_DAYS_A_REQUEST = 200;

export interface OrgAvailability {
  /** The last read that answered: `null` for no listing, `undefined` before the first. */
  readonly read: Accessor<VendorCalendar | null | undefined>;
  readonly loading: Accessor<boolean>;
  /** Why the last read failed, or `null` once one answers. */
  readonly problem: Accessor<string | null>;
  /** Every day's mark as it would be once saved. */
  readonly days: Accessor<ReadonlyMap<string, DayStatus>>;
  /** The days whose mark differs from the saved one. */
  readonly unsaved: Accessor<ReadonlySet<string>>;
  readonly saving: Accessor<boolean>;
  /** What the last save left behind, or `null`. */
  readonly saveProblem: Accessor<string | null>;
  readonly change: (changes: readonly DayChange[]) => void;
  readonly discard: () => void;
  /** Send the unsaved days. True once every one is saved. */
  readonly save: () => Promise<boolean>;
  /** Read again, keeping the unsaved days. */
  readonly refresh: () => void;
}

class Refused extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`availability ${status}`);
    this.name = "Refused";
    this.status = status;
  }
}

const statusOf = (err: unknown): number | null =>
  isAuthExpired(err) ? 401 : err instanceof Refused ? err.status : null;

async function answered(res: Response): Promise<VendorCalendar | null> {
  if (!res.ok) throw new Refused(res.status);
  const body = (await res.json()) as { availability?: VendorCalendar | null };
  if (body.availability === undefined) throw new Refused(res.status);
  return body.availability;
}

const readProblem = (status: number | null): string => {
  if (status === 429) return "Too many requests. Wait a minute, then try again.";
  if (status === 403) return "You don't have access to this organisation's calendar.";
  return "Your calendar couldn't be read.";
};

const whySaveFailed = (status: number | null): string => {
  if (status === 429) return "Too many requests. Wait a minute, then save again.";
  if (status === 403) return "You don't have access to this organisation's calendar.";
  if (status === 404) return "This organisation has no listing any more.";
  if (status === 409) return "The listing is awaiting confirmation.";
  return "Save again to retry.";
};

function saveProblemWords(saved: number, left: number, status: number | null): string {
  const what =
    saved > 0
      ? `Saved ${saved} days, but not the other ${left}.`
      : left === 1
        ? "1 day wasn't saved."
        : `${left} days weren't saved.`;
  return `${what} ${whySaveFailed(status)}`;
}

/**
 * Read `orgId`'s calendar now, inside the caller's owner, and hold the days
 * marked on it but not saved. They live here rather than in the calendar's
 * view, so they outlast a switch between the organisation's panes and end with
 * the organisation, never reaching another one's calendar.
 *
 * A save sends the unsaved days in requests of at most 200, one after another,
 * and stops at the first that fails: the days already saved are settled and
 * the rest keep their marks. A day marked again while its save is on its way
 * stays unsaved. A save outlives the view that asked for it, so leaving the
 * organisation does not cut one short.
 */
export function createOrgAvailability(authFetch: AuthFetch, orgId: string): OrgAvailability {
  const url = apiUrl(`/api/vendor/orgs/${encodeURIComponent(orgId)}/availability`);
  const [read, setRead] = createSignal<VendorCalendar | null>();
  const [loading, setLoading] = createSignal(true);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [marks, setMarks] = createSignal<ReadonlyMap<string, DayStatus | null>>(new Map());
  const [saving, setSaving] = createSignal(false);
  const [saveProblem, setSaveProblem] = createSignal<string | null>(null);

  const abort = new AbortController();
  onCleanup(() => abort.abort());

  let held = new Map<string, DayStatus | null>();
  let saved = new Map<string, DayStatus>();
  let turn = 0;
  let sending = false;

  const hold = (next: Map<string, DayStatus | null>) => {
    held = next;
    setMarks(next);
  };

  function take(calendar: VendorCalendar | null) {
    turn++;
    saved = new Map(calendar?.days.map((day) => [day.date, day.status]));
    setRead(calendar);
    setProblem(null);
    hold(
      new Map(
        [...held].filter(
          ([date, status]) =>
            calendar !== null &&
            date >= calendar.first &&
            date <= calendar.last &&
            (saved.get(date) ?? null) !== status,
        ),
      ),
    );
  }

  async function load() {
    const mine = ++turn;
    try {
      const calendar = await answered(await authFetch(url, { signal: abort.signal }));
      if (mine === turn && !abort.signal.aborted) take(calendar);
    } catch (err) {
      if (abort.signal.aborted || mine !== turn) return;
      const status = statusOf(err);
      if (status === 401) redirectToLogin();
      setProblem(readProblem(status));
    } finally {
      if (!abort.signal.aborted) setLoading(false);
    }
  }

  function refresh() {
    setLoading(true);
    void load();
  }

  async function send(changes: DayChange[]) {
    const calendar = await answered(
      await authFetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changes }),
      }),
    );
    const rest = new Map(held);
    for (const { date, status } of changes) if (rest.get(date) === status) rest.delete(date);
    held = rest;
    take(calendar);
  }

  async function save(): Promise<boolean> {
    if (sending || held.size === 0) return false;
    sending = true;
    setSaving(true);
    setSaveProblem(null);
    const all = [...held].map(([date, status]) => ({ date, status }));
    let done = 0;
    try {
      for (; done < all.length; done += MAX_DAYS_A_REQUEST) {
        // oxlint-disable-next-line no-await-in-loop -- one at a time, so the first that fails stops the rest and the days it left are known
        await send(all.slice(done, done + MAX_DAYS_A_REQUEST));
      }
      return true;
    } catch (err) {
      const status = statusOf(err);
      if (status === 401 && !abort.signal.aborted) redirectToLogin();
      setSaveProblem(saveProblemWords(done, all.length - done, status));
      if ((status === 404 || status === 409) && !abort.signal.aborted) refresh();
      return false;
    } finally {
      sending = false;
      setSaving(false);
    }
  }

  function change(changes: readonly DayChange[]) {
    const next = new Map(held);
    for (const { date, status } of changes) {
      if (!sending && (saved.get(date) ?? null) === status) next.delete(date);
      else next.set(date, status);
    }
    hold(next);
  }

  const days = createMemo(() => {
    const now = new Map(read()?.days.map((day) => [day.date, day.status]));
    for (const [date, status] of marks()) {
      if (status === null) now.delete(date);
      else now.set(date, status);
    }
    return now;
  });
  const unsaved = createMemo(() => new Set(marks().keys()));

  void load();

  return {
    read,
    loading,
    problem,
    days,
    unsaved,
    saving,
    saveProblem,
    change,
    discard: () => {
      hold(new Map());
      setSaveProblem(null);
    },
    save,
    refresh,
  };
}

/**
 * Whether to ask the vendor to mark their days: couples can see the listing,
 * and no day after `first`, which is yesterday or today by the reader's clock,
 * holds a mark.
 */
export const needsDays = (calendar: VendorCalendar | null | undefined): boolean =>
  calendar?.state === "open" &&
  calendar.listed === "live" &&
  !calendar.days.some((day) => day.date > calendar.first);
