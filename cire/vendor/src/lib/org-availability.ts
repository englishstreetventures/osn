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

type Mark = Omit<DayChange, "date">;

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
  /** Mark days. A change with `from` is sent with the day's saved mark in its place, and gives way to another member's. */
  readonly change: (changes: readonly DayChange[]) => void;
  /** Drop the unsaved days. One whose save was never answered goes once a read says what is stored. */
  readonly discard: () => void;
  /**
   * Send the unsaved days. Null when any was not saved; else how many of a
   * heading's days were left alone, because another member changed them first.
   */
  readonly save: () => Promise<{ leftAlone: number } | null>;
  /** Read again, keeping the unsaved days the answer still has room for. */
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

/** What a save says of a heading's days another member changed first. */
export const leftAloneWords = (count: number): string =>
  count === 1
    ? "1 day another member had changed was left as it is."
    : `${count} days another member had changed were left as they are.`;

function saveProblemWords(
  saved: number,
  left: number,
  leftAlone: number,
  status: number | null,
): string {
  const what =
    saved > 0
      ? `Saved ${saved} ${saved === 1 ? "day" : "days"}, but not the other ${left}.`
      : left === 1
        ? "1 day wasn't saved."
        : `${left} days weren't saved.`;
  const alone = leftAlone > 0 ? ` ${leftAloneWords(leftAlone)}` : "";
  return `${what}${alone} ${whySaveFailed(status)}`;
}

/**
 * Read `orgId`'s calendar now, inside the caller's owner, and hold the days
 * marked on it but not saved. They live here rather than in the calendar's
 * view, so they outlast a switch between the organisation's panes and end with
 * the organisation, never reaching another one's calendar.
 *
 * A save sends the unsaved days in requests of at most 200, one after another,
 * and stops at the first that fails: the days already saved are settled and
 * the rest keep their marks. A save outlives the view that asked for it, so
 * leaving the organisation does not cut one short.
 *
 * A mark is settled only by an answer that covers its own request. Until then
 * the day keeps whatever it is marked, back to its saved status included, since
 * the request may yet store the older mark. A save with no answer, or a 5xx,
 * may have been stored too: the calendar is read again, and its days wait for
 * that read.
 *
 * A mark made from a weekday heading, for days the vendor did not press one by
 * one, holds only over the saved mark it was made on. Another member's mark on
 * the day wins, whether a read brings it first or the API finds it.
 */
export function createOrgAvailability(authFetch: AuthFetch, orgId: string): OrgAvailability {
  const url = apiUrl(`/api/vendor/orgs/${encodeURIComponent(orgId)}/availability`);
  const [read, setRead] = createSignal<VendorCalendar | null>();
  const [loading, setLoading] = createSignal(true);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [marks, setMarks] = createSignal<ReadonlyMap<string, Mark>>(new Map());
  const [saving, setSaving] = createSignal(false);
  const [saveProblem, setSaveProblem] = createSignal<string | null>(null);

  const abort = new AbortController();
  onCleanup(() => abort.abort());

  let held = new Map<string, Mark>();
  let saved = new Map<string, DayStatus>();
  let awaiting = new Map<string, DayStatus | null>();
  const discarded = new WeakSet<Mark>();
  let turn = 0;
  let sending = false;

  const savedOn = (date: string) => saved.get(date) ?? null;
  const settled = (date: string, mark: Mark) =>
    mark.status === savedOn(date) || (mark.from !== undefined && mark.from !== savedOn(date));

  const hold = (next: Iterable<[string, Mark]>) => {
    held = new Map(next);
    setMarks(held);
  };
  const holdUnsettled = () =>
    hold([...held].filter(([date, mark]) => awaiting.has(date) || !settled(date, mark)));

  function answer(date: string) {
    const mark = held.get(date);
    const ours = awaiting.get(date) === savedOn(date);
    awaiting.delete(date);
    if (!mark) return;
    if (discarded.has(mark)) held.delete(date);
    else if (ours && mark.from !== undefined) held.set(date, { ...mark, from: savedOn(date) });
  }

  function take(calendar: VendorCalendar | null, dates: Iterable<string>) {
    turn++;
    saved = new Map(calendar?.days.map((day) => [day.date, day.status]));
    setRead(calendar);
    setProblem(null);
    held = new Map(
      [...held].filter(
        ([date]) => calendar !== null && date >= calendar.first && date <= calendar.last,
      ),
    );
    for (const date of dates) answer(date);
    holdUnsettled();
    if (held.size === 0) setSaveProblem(null);
  }

  async function load() {
    const mine = ++turn;
    try {
      const calendar = await answered(await authFetch(url, { signal: abort.signal }));
      if (mine === turn && !abort.signal.aborted) {
        take(calendar, sending ? [] : [...awaiting.keys()]);
      }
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

  async function send(part: [string, Mark][]): Promise<number> {
    const changes = part.map(([date, mark]): DayChange => ({ date, ...mark }));
    const calendar = await answered(
      await authFetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changes }),
      }),
    );
    for (const [date, mark] of part) if (held.get(date) === mark) held.delete(date);
    take(
      calendar,
      part.map(([date]) => date),
    );
    return part.filter(
      ([date, mark]) =>
        mark.from !== undefined &&
        calendar !== null &&
        date >= calendar.first &&
        savedOn(date) !== mark.status,
    ).length;
  }

  async function save(): Promise<{ leftAlone: number } | null> {
    if (sending || held.size === 0) return null;
    sending = true;
    setSaving(true);
    setSaveProblem(null);
    const all = [...held];
    awaiting = new Map(all.map(([date, mark]) => [date, mark.status]));
    let done = 0;
    let leftAlone = 0;
    try {
      for (; done < all.length; done += MAX_DAYS_A_REQUEST) {
        // oxlint-disable-next-line no-await-in-loop -- one at a time, so the first that fails stops the rest and the days it left are known
        leftAlone += await send(all.slice(done, done + MAX_DAYS_A_REQUEST));
      }
      return { leftAlone };
    } catch (err) {
      const status = statusOf(err);
      const refused = status !== null && status >= 400 && status < 500;
      awaiting = new Map(
        refused
          ? []
          : all
              .slice(done, done + MAX_DAYS_A_REQUEST)
              .map(([date, mark]) => [date, mark.status] as const),
      );
      setSaveProblem(saveProblemWords(done - leftAlone, all.length - done, leftAlone, status));
      if (abort.signal.aborted) return null;
      if (status === 401) redirectToLogin();
      if (!refused || status === 404 || status === 409) refresh();
      return null;
    } finally {
      sending = false;
      holdUnsettled();
      setSaving(false);
    }
  }

  function change(changes: readonly DayChange[]) {
    const next = new Map(held);
    for (const { date, status, from } of changes) {
      if (!awaiting.has(date) && status === savedOn(date)) next.delete(date);
      else next.set(date, from === undefined ? { status } : { status, from: savedOn(date) });
    }
    hold(next);
  }

  function discard() {
    const unknown = [...held].filter(([date]) => awaiting.has(date));
    for (const [, mark] of unknown) discarded.add(mark);
    hold(unknown);
    if (unknown.length === 0) setSaveProblem(null);
    else refresh();
  }

  const days = createMemo(() => {
    const now = new Map(read()?.days.map((day) => [day.date, day.status]));
    for (const [date, { status }] of marks()) {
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
    discard,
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
