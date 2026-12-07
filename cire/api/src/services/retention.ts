import {
  emailSuppressions,
  events,
  families,
  guestEvents,
  guests,
  imports,
  registryClaims,
  registryContributions,
  registrySettings,
  rsvps,
  seatingAssignments,
  weddingHosts,
  weddings,
} from "@cire/db";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { and, asc, eq, inArray, lt, ne, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Cause, Data, Effect } from "effect";

import { commitBatchResults, type Db, DbService, dbQuery, outerColumn } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import {
  metricGiftSummaryUnmailed,
  metricGiftSummaryWritten,
  metricGuestDataSwept,
} from "../metrics";
import type { DeletableBucket } from "./r2-cleanup";
import { reapR2Objects } from "./r2-cleanup";
import { decodeGiftSummary } from "./registry";

/**
 * R2 bindings the retention sweep reaps into. Optional — a deployment missing
 * the binding (local dev / misconfig) still purges the D1 rows; the orphaned
 * objects are logged + counted as errors by {@link reapR2Objects}.
 *
 *  - `sheets` — the `cire-sheets` bucket (binding `SHEETS`): every object an
 *    `imports` row names — the uploaded sheets (`events_r2_key` /
 *    `guests_r2_key`) and an applied change's before-image
 *    (`before_events_r2_key` / `before_guests_r2_key`). The sweep deletes the
 *    `imports` rows, so these objects ARE orphaned by it and must be reaped
 *    here; `sheet-reconcile.ts` reaps any whose delete fails.
 *
 * NOTE — the `cire-assets` invite images (`wedding_invite_customisations`'
 * per-slot image keys + `events.event_image_key`) are deliberately NOT reaped here:
 * the retention sweep KEEPS the wedding + events shell + the published invite,
 * so those rows survive and keep pointing at their objects (the invite stays
 * live). Deleting them would 404 the live invite and dangle the DB keys. A whole
 * wedding's images go when its owners delete it: the daily purge
 * (`maintenanceSweeps.purgeDeletedWeddings`) reaps both buckets with
 * {@link reapR2Objects}, and `asset-reconcile.ts` reaps whatever a failed
 * best-effort delete leaves behind.
 */
interface RetentionBuckets {
  sheets?: DeletableBucket;
}

class RetentionWriteError extends Data.TaggedError("RetentionWriteError")<{
  op: "sweep";
  reason: string;
}> {}

/**
 * Guest-data retention window. cire's published guest privacy notice
 * (`cire/ui/src/guest-privacy-notice.astro`, on the guest site and
 * cireweddings.com), the hosts' notice (`cire/landing/src/pages/privacy/hosts.astro`)
 * and the common page (`cire/landing/src/pages/privacy/index.astro`) promise guest
 * data is deleted **1 year after the final wedding event**. This constant encodes
 * that window; change it here (and those pages' copy) to move the line. 365 days
 * in milliseconds. A wedding with an event the sweep cannot date, or with no
 * events, has the second bound below, which the same pages state.
 */
export const RETENTION_AFTER_FINAL_EVENT_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Guest-data retention for a wedding the sweep cannot date — one with an event
 * whose date it cannot read, or one with no events: this many calendar years
 * after the wedding was created (`weddings.created_at`), whatever the dates of
 * its other events say. A wedding planned further ahead than that can lose its
 * guest data before a readable event of it, and one more than this old loses
 * it at the first run after its last event is removed; the owner chose this.
 * The same three privacy notices state it, and the parting email says "three
 * years have passed", so the years are calendar years: the anniversary is
 * never early.
 */
export const UNDATED_RETENTION_AFTER_CREATION_YEARS = 3;

/**
 * Below this, a stored `weddings.created_at` reads as epoch seconds: 10^10
 * seconds is the year 2286, and 10^10 milliseconds is April 1970, so a value
 * in milliseconds from any real wedding is at or above it.
 */
const EPOCH_SECONDS_CEILING = 10_000_000_000;

/**
 * How long past its retention date a wedding is held back while its parting
 * gift summary keeps failing. The sweep runs daily, so this is 30 runs; after
 * it, the wedding's guest data is deleted without the summary, and the loss is
 * logged at error level. 30 days in milliseconds.
 */
export const GIFT_SUMMARY_HOLD_BACK_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Most weddings one sweep will take. The cohort is every wedding past its
 * retention date — a year after its last event, or three years after its
 * creation for one the sweep cannot date or with no events — that still holds
 * something the sweep deletes: a household, an import or an email opt-out.
 * After a run of failed crons, or a busy season a year later, it can be
 * arbitrarily large.
 *
 * The cap bounds work, not bound parameters. D1 allows 100 per statement
 * (wiki/shared/d1-limits.md), fewer than this cohort or its households, so
 * every id list below rides as ONE `json_each` parameter (`jsonEachIn`); an
 * `IN (...)` binding each id would throw past 100 and stop a
 * compliance-obligated delete for good, since the same weddings head the next
 * run's cohort.
 *
 * A swept wedding keeps its events but leaves the cohort, because it no longer
 * holds a household or an import, so the remainder is the next run's work.
 * Capping here rather than per-query bounds the whole chain at once — the
 * aggregates, the deletes, the batched writes and the email cohort all inherit
 * it.
 */
export const MAX_WEDDINGS_PER_SWEEP = 250;

/**
 * Most money gifts one wedding's kept record lists one by one. Past it the
 * count and the totals still cover every gift, and the record says how many
 * were not listed. 200 keeps the parting email well under the size at which
 * Gmail clips a message (about 102 KB of HTML), which a test pins.
 */
export const GIFT_SUMMARY_MAX_LISTED = 200;

/**
 * Most listed gifts one sweep run will write, summed over its weddings — each
 * wedding's stored list plus its new gifts, capped at
 * {@link GIFT_SUMMARY_MAX_LISTED}. Every listed gift is read, folded, encoded
 * into the stored summary and rendered once per owner into the email, all
 * inside the one cron invocation every job shares on Workers Free (10 ms of
 * CPU, wiki/shared/free-tier-limits.md). At 1,000 that work measured about
 * 1.3 ms with three owners a wedding, inside the 2 ms this part of the sweep
 * may spend; 1,500 measured at that line (`wiki/cire/cire-registry.md`
 * §What the couple keeps has the figures). A wedding that would pass it waits
 * for the next run, unless it is past the hold-back ceiling
 * ({@link GIFT_SUMMARY_HOLD_BACK_MS}): the privacy notice's window outranks the
 * budget, so that wedding is taken, but lists only as many new gifts as the
 * budget still has room for and counts the rest as not listed. A wedding that
 * lists nothing this run — no money gift, or a returning wedding with nothing
 * new, whose stored record is left as it is — never waits.
 */
export const MAX_LISTED_GIFTS_PER_SWEEP = 1_000;

/**
 * Longest JSON payload one summary-store statement binds, in characters (the
 * payload is ASCII, so also bytes). D1's documented ceiling for a string value
 * is 2 MB (developers.cloudflare.com/d1/platform/limits); a run's summaries are
 * packed into as few statements as stay under this, all in the delete's batch.
 */
export const GIFT_SUMMARY_STORE_CHUNK_CHARS = 60_000;

/**
 * The shape a stored Start or End must have for the sweep to read a date from
 * it: a zero-padded `YYYY-MM-DD` and the `T` that follows it, as both write
 * doors store (`lib/event-time.ts`). A GLOB pattern of 44 bytes; D1 refuses one
 * over 50 (developers.cloudflare.com/d1/platform/limits). It checks the shape,
 * not that the date exists.
 */
const DATE_FIRST = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*";

/**
 * The sweep compares only Starts and Ends of the {@link DATE_FIRST} shape, so a
 * lexical comparison of their `MAX` against a `YYYY-MM-DD` cutoff is exact (the
 * 10-char cutoff sorts strictly before any same-day `YYYY-MM-DDThh:mm:ss…`
 * instant) — no date parsing needed. Returns the `YYYY-MM-DD` for
 * `now - RETENTION_AFTER_FINAL_EVENT_MS`.
 */
function cutoffDateString(now: Date): string {
  const cutoff = new Date(now.getTime() - RETENTION_AFTER_FINAL_EVENT_MS);
  return cutoff.toISOString().slice(0, 10);
}

/**
 * The latest `weddings.created_at` that is more than
 * {@link UNDATED_RETENTION_AFTER_CREATION_YEARS} calendar years before `at` (ms):
 * the column stores epoch SECONDS (`integer({ mode: "timestamp" })`), and a raw
 * expression over it bypasses drizzle's Date mapping, so the sweep compares it
 * against a bound number in that unit. A run on 29 February has no match that
 * many years back and lands on 1 March at the run's time of day; a wedding
 * created on that 1 March has its anniversary on the next one, so the cutoff
 * is the start of that day. The sweep never takes a wedding before
 * {@link creationBoundAt}, and takes it at every run after.
 */
export function creationCutoffSeconds(at: number): number {
  const run = new Date(at);
  const cutoff = new Date(at);
  cutoff.setUTCFullYear(run.getUTCFullYear() - UNDATED_RETENTION_AFTER_CREATION_YEARS);
  if (cutoff.getUTCMonth() !== run.getUTCMonth()) cutoff.setUTCHours(0, 0, 0, 0);
  return Math.floor(cutoff.getTime() / 1000);
}

/**
 * When the sweep may first take a wedding by its creation:
 * {@link UNDATED_RETENTION_AFTER_CREATION_YEARS} calendar years after
 * `weddings.created_at` (epoch seconds). A wedding created on 29 February has
 * no anniversary in a year without one, and the sweep's cutoff passes it at the
 * start of 1 March, so that is its bound. The organiser portal shows this
 * instant's date in the reader's own zone; the sweep never runs before it.
 */
export function creationBoundAt(createdAtSeconds: number): Date {
  const created = new Date(createdAtSeconds * 1000);
  const bound = new Date(created.getTime());
  bound.setUTCFullYear(created.getUTCFullYear() + UNDATED_RETENTION_AFTER_CREATION_YEARS);
  if (bound.getUTCMonth() !== created.getUTCMonth()) bound.setUTCHours(0, 0, 0, 0);
  return bound;
}

/**
 * How long before a wedding's {@link creationBoundAt} the organiser portal
 * warns its owners and editors: 90 days, the owner's choice on
 * englishstreetventures/osn#2416. In milliseconds.
 */
export const CREATION_BOUND_WARNING_MS = 90 * 24 * 60 * 60 * 1000;

/** Most events the warning names; the rest are counted. */
const MAX_NAMED_UNDATED_EVENTS = 3;

/**
 * 1 when an event can be dated: its Start, and its End unless it is the ""
 * no-stated-end sentinel, have the {@link DATE_FIRST} shape. Only such a value
 * compares exactly against a cutoff as text.
 *
 * Plain `sql`, never `.as(…)`, here and in the sweep: an aliased expression
 * renders as its bare alias inside HAVING and ORDER BY, which would move the
 * cutoff rule onto a result-column alias.
 */
const eventDated = sql`(${events.startAt} glob ${DATE_FIRST} and (${events.endAt} = '' or ${events.endAt} glob ${DATE_FIRST}))`;

/**
 * 1 when an event cannot be dated. A check that comes out NULL counts as one
 * that cannot, as the sweep's own count does.
 */
const eventUndated = sql`((case when ${eventDated} then 0 else 1 end) = 1)`;

/**
 * 1 when the wedding's stored creation time reads as epoch seconds: a number
 * below the ceiling. Text sorts after every number, and a comparison that
 * comes out NULL is 0.
 */
const creationReadable = sql<number>`coalesce(${outerColumn(weddings.createdAt)} < ${EPOCH_SECONDS_CEILING}, 0)`;

/** Where a wedding stands against its three years from creation. */
export type CreationBoundState = "near" | "passed";

/**
 * What the organiser portal is told about a wedding close to, or past, its
 * three years from creation; absent for every other wedding.
 */
export interface GuestDataBound {
  /** `near`: the sweep would take it at a run {@link CREATION_BOUND_WARNING_MS}
   *  from now. `passed`: it would take it now. */
  state: CreationBoundState;
  /** Why it is on this bound: an event whose date cannot be read, or no events. */
  reason: "unreadable-date" | "no-events";
  /** {@link creationBoundAt}, as an ISO instant. */
  from: string;
  /** The names of the events whose date cannot be read, in the editor's order,
   *  at most three; empty for a wedding with no events. */
  events: string[];
  /** How many events cannot be dated. */
  eventCount: number;
}

/**
 * The columns that say where each wedding stands against its three years from
 * creation, for a select over `weddings` (with or without other tables). The
 * same tests as the sweep's: a wedding it cannot date (an event that is not
 * {@link eventDated}, or no events) whose creation time reads is `passed` when
 * {@link creationCutoffSeconds} at `now` takes it, and `near` when it would
 * take it {@link CREATION_BOUND_WARNING_MS} later. No extra statement.
 *
 * The creation test comes first, in its own CASE, so `events` is read only for
 * a live wedding inside the window: every other wedding a list holds — young,
 * or soft-deleted and restorable — costs no `events` row. Inside it, at most
 * two probes of `events_wedding_id_sort_idx`.
 */
export function creationBoundColumns(now: Date) {
  const ofWedding = sql`${outerColumn(events.weddingId)} = ${outerColumn(weddings.id)}`;
  const hasEvent = sql`exists (select 1 from ${events} where ${ofWedding})`;
  const hasUndatedEvent = sql`exists (select 1 from ${events} where ${ofWedding} and ${eventUndated})`;
  const createdBefore = (at: number) =>
    sql`coalesce(${outerColumn(weddings.createdAt)} < ${creationCutoffSeconds(at)}, 0)`;
  const inWindow = sql`(${outerColumn(weddings.deletedAt)} is null and ${creationReadable} and ${createdBefore(now.getTime() + CREATION_BOUND_WARNING_MS)})`;
  return {
    state: sql<CreationBoundState | null>`(case when ${inWindow} then (case when ${hasUndatedEvent} or not ${hasEvent} then (case when ${createdBefore(now.getTime())} then 'passed' else 'near' end) end) end)`,
    noEvents: sql<number>`(case when ${inWindow} then not ${hasEvent} else 0 end)`,
    createdAt: sql<number>`${outerColumn(weddings.createdAt)}`,
  };
}

/**
 * A wedding the sweep found due, and what its retention counts from: its final
 * event, or, for a wedding with an event it cannot date or with no events, its
 * creation in epoch seconds.
 */
type DueWedding =
  | { readonly weddingId: string; readonly rule: "final-event"; readonly finalEventAt: string }
  | {
      readonly weddingId: string;
      readonly rule: "created";
      readonly createdAt: number;
      /** It has no events, rather than an event the sweep cannot date. */
      readonly noEvents: boolean;
    };

export const retentionService = {
  /**
   * The events each of `weddingIds` holds whose date the sweep cannot read
   * (not {@link eventDated}): their names in the editor's order (`sort_order`,
   * then id), at most {@link MAX_NAMED_UNDATED_EVENTS}, and how many there are.
   * One statement, or none for no weddings. A wedding absent from the map has
   * no such event. Names are a host's free text, so nothing here logs them.
   */
  undatedEventNames(
    weddingIds: readonly string[],
  ): Effect.Effect<Map<string, { names: string[]; count: number }>, never, DbService> {
    return Effect.gen(function* () {
      const named = new Map<string, { names: string[]; count: number }>();
      if (weddingIds.length === 0) return named;
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db
          .select({ weddingId: events.weddingId, name: events.name })
          .from(events)
          .where(and(inArray(events.weddingId, jsonEachIn(weddingIds)), eventUndated))
          .orderBy(asc(events.weddingId), asc(events.sortOrder), asc(events.id))
          .all(),
      );
      for (const row of rows) {
        const entry = named.get(row.weddingId) ?? { names: [], count: 0 };
        if (entry.names.length < MAX_NAMED_UNDATED_EVENTS) entry.names.push(row.name);
        entry.count += 1;
        named.set(row.weddingId, entry);
      }
      return named;
    }).pipe(Effect.withSpan("cire.retention.undatedEventNames"));
  },

  /**
   * Enforce the guest-data retention promise of the privacy notices.
   *
   * For every wedding whose **latest event date** is more than
   * `RETENTION_AFTER_FINAL_EVENT_MS` before `now` (or, for one the sweep cannot
   * date or with no events, see Selection below), delete the personal data:
   * the wedding's `rsvps` (names + RSVP status + special-category dietary text +
   * the Art. 9(2)(a) `dietaryConsentAt`/`dietaryConsentVersion` records),
   * `guests`, and `families` rows, plus its `imports` bookkeeping rows. The
   * wedding/events shell is intentionally **kept** — it carries no guest PII and
   * deleting it would orphan the published invite + slug.
   *
   * Selection: the sweep reads a date from a stored Start or End only when it
   * has the {@link DATE_FIRST} shape, so its lexical comparison against a
   * `YYYY-MM-DD` cutoff is exact. A wedding is due a year after its final
   * event only when every event's `start_at`, and every `end_at` but the `""`
   * no-stated-end sentinel, has that shape. A wedding with any other value is
   * never dated on a guess — `TBD` sorts after every date, `1st Nov 2026`
   * before every cutoff. It is due {@link UNDATED_RETENTION_AFTER_CREATION_YEARS}
   * calendar years after `weddings.created_at`, whatever its dated events say,
   * and kept until then. While it is kept and holds guest data, every run
   * counts it in one warning line, and a run that deletes such weddings counts
   * them in another. Both lines carry the count and nothing else.
   *
   * A wedding with **no events** has nothing to date either, and is due on the
   * same bound, however it came to have none: never given one, or every one
   * removed. Until then it is the ordinary in-progress-setup case, so it is
   * not read and not counted. One whose `created_at` does not read as epoch
   * seconds is kept, and counted in the same warning line as the weddings the
   * sweep cannot date. A run that deletes weddings with no events counts them
   * in a line of its own, at info.
   *
   * Each event's **effective end** is `end_at`, falling back to `start_at`
   * when `end_at` is `""` (End is optional in the events sheet) — `""` sorts
   * before every date, so the scalar `max(end_at, start_at)` picks the right
   * one. The latest event is the aggregate MAX of that, and "final event > 1
   * year ago" is `< cutoff` (strict — a wedding whose final event is *exactly*
   * at the cutoff is kept one more day; the `YYYY-MM-DD` cutoff sorts before
   * any same-day instant). A wedding that holds no household, no import and no
   * email opt-out has nothing left to delete and is not selected, so weddings
   * already swept never fill the per-run cap.
   *
   * No gift is deleted without its record, for up to 30 days. The gift
   * summaries are counted first and written in the same D1 batch as the
   * delete, so they commit together or not at all. If the gifts cannot be
   * counted, or the batch does not commit, nothing is deleted that run: the
   * weddings still hold their households, the next run tries them again, and
   * every run that holds them back logs an error. A wedding more than
   * {@link GIFT_SUMMARY_HOLD_BACK_MS} past its retention date is the
   * exception: it is deleted without its summary, and the loss is logged.
   * See {@link countGiftSummaries}.
   *
   * R2 reaping: the deleted `imports` rows reference personal-data R2 objects
   * that D1's `ON DELETE cascade` can NEVER reach — the uploaded guest/event
   * sheets and each applied change's before-image (the four key columns of
   * `imports`, in the `cire-sheets` bucket, which carry guest PII). **Ordering
   * is collect-then-delete-then-reap**: we read every sheet key for the expired
   * weddings BEFORE the D1 deletes (once the `imports` rows are gone the keys
   * are unrecoverable), delete the D1 rows, then best-effort delete the R2
   * objects. A failed object
   * delete is logged + counted but never aborts the sweep (better to orphan a
   * few objects than to leave a cohort's PII in D1) — see {@link reapR2Objects}.
   * Reaping happens AFTER the rows are gone so a reap failure can't leave a live
   * row pointing at a deleted object.
   *
   * The `cire-assets` invite images are intentionally NOT touched — those rows
   * survive (the invite stays live); see {@link RetentionBuckets}.
   *
   * Run from the Worker's `scheduled` cron handler, which passes the `SHEETS`
   * binding via `buckets`. Returns the number of guest rows deleted (the
   * metric/log subject).
   */
  sweepExpiredGuestData(
    now: Date = new Date(),
    buckets: RetentionBuckets = {},
    /**
     * Optional delivery of the parting summaries — see {@link GiftSummaryNotifier}.
     * Optional because the sweep's obligation is the deletion: a deployment with
     * no ARC key or no mail transport still sweeps on time, silently.
     */
    notify?: GiftSummaryNotifier,
  ): Effect.Effect<number, RetentionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const cutoff = cutoffDateString(now);

      // An event the sweep can date (`eventDated`, shared with the organiser
      // portal's warning). Plain `sql` below too, for the reason given there.
      const dated = eventDated;
      // Each wedding's latest effective end over the events it can date; NULL
      // when it can date none. The inner two-arg max() is SQLite's SCALAR max —
      // it picks each row's effective end (end_at, or start_at when end_at is
      // the "" sentinel, since "" sorts lexically before any ISO date). Without
      // it a wedding whose events are all open-ended would aggregate to
      // max("") = "" < cutoff and be swept immediately.
      const finalEventAt = sql<
        string | null
      >`max(case when ${dated} then max(${events.endAt}, ${events.startAt}) end)`;
      // 1 when the wedding has no events: its group is the one row of NULLs
      // the LEFT JOIN below gives a wedding with no event row.
      const noEvents = sql<number>`(count(${events.id}) = 0)`;
      // 1 when the wedding has an event the sweep cannot date, or has no
      // events, else 0. A check that comes out NULL falls to the ELSE, so a
      // value it cannot judge keeps the wedding; the row of NULLs of a wedding
      // with no events falls there too, which makes it one the sweep cannot
      // date.
      const undated = sql<number>`(sum(case when ${dated} then 0 else 1 end) > 0)`;
      // When a wedding the sweep cannot date was created, in epoch seconds;
      // NULL for every other wedding. Read from the wedding's own row, which
      // the join already holds: a wedding with no events has no event row to
      // reach it through.
      const createdAt = sql<
        number | null
      >`(case when ${undated} then ${outerColumn(weddings.createdAt)} end)`;
      // 1 when that wedding was created more than three years before the run.
      // A stored value the comparison cannot judge comes out 0 and keeps the
      // wedding: text sorts after every number, and a value in milliseconds
      // reads as a date far in the future.
      const dueByCreation = sql<number>`coalesce(${createdAt} < ${creationCutoffSeconds(now.getTime())}, 0)`;
      // `creationReadable` (module scope): the stored creation time reads as
      // epoch seconds.
      // 1 when the sweep keeps the wedding as one it cannot date: it is one,
      // and is not yet three years old.
      const kept = sql<number>`(${undated} and not ${dueByCreation})`;
      // Only weddings that still hold something this sweep deletes: every
      // guest-data table but one hangs off `families` (guests, rsvps,
      // guest_events, claims, contributions, sessions, links), the sheet keys
      // live on `imports`, and the email suppressions hang off the wedding
      // itself, so a wedding whose households are all gone can still hold
      // them. A swept wedding keeps its events, so without this the oldest
      // swept weddings would fill the cap on every run and no newer wedding
      // would ever be reached. In HAVING, after the date tests, so the probes
      // run once per wedding that passes them rather than once per event row;
      // the wedding id is `outerColumn` so each probe correlates to its group.
      const holdsGuestData = sql`(exists (select 1 from ${families} where ${outerColumn(families.weddingId)} = ${outerColumn(weddings.id)}) or exists (select 1 from ${imports} where ${outerColumn(imports.weddingId)} = ${outerColumn(weddings.id)}) or exists (select 1 from ${emailSuppressions} where ${outerColumn(emailSuppressions.weddingId)} = ${outerColumn(weddings.id)}))`;
      const rows = yield* dbQuery(() =>
        db
          // finalEventAt is selected as well as filtered on: the gift summary
          // email dates the retained year from it, and this is the only read
          // of `events` the sweep makes.
          .select({
            weddingId: weddings.id,
            finalEventAt,
            createdAt,
            noEvents,
            kept,
            // The weddings kept as ones the sweep cannot date, over every
            // group HAVING passes. A window value is taken before LIMIT, so
            // the count is whole even when due weddings fill the cap.
            keptWeddings: sql<number>`sum(${kept}) over ()`,
          })
          // Driven from the weddings, so a wedding with no events forms a
          // group of its own; one statement still, the sweep's only read of
          // `events`.
          .from(weddings)
          .leftJoin(events, eq(events.weddingId, weddings.id))
          .groupBy(weddings.id)
          // A wedding whose events all read, once its final event is past the
          // cutoff; and every wedding with an event the sweep cannot date,
          // whatever its other dates say: due once it is three years old, and
          // read before then so it can be counted. A wedding with no events
          // only once it is due, or when its creation time cannot be read:
          // before that it is being set up, and there is nothing to count.
          .having(
            and(
              or(undated, lt(finalEventAt, cutoff)),
              or(sql`not ${noEvents}`, dueByCreation, sql`not ${creationReadable}`),
              holdsGuestData,
            ),
          )
          // Bounded — see MAX_WEDDINGS_PER_SWEEP. Due weddings first, so a
          // kept wedding takes only a place no due wedding needs. Among them,
          // the weddings whose dates all read (createdAt NULL) lead, the
          // longest-overdue first, so a backlog drains oldest-first instead
          // of leaving the same tail behind on every run; then the weddings
          // due by their creation, oldest first.
          .orderBy(sql`${kept} asc`, sql`${createdAt} asc nulls first`, sql`${finalEventAt} asc`)
          .limit(MAX_WEDDINGS_PER_SWEEP)
          .all(),
      );
      // A count only, never an id or a stored value: a host's free text in a
      // Start or End is theirs, not the log's.
      const keptWeddings = rows[0]?.keptWeddings ?? 0;
      if (keptWeddings > 0) {
        yield* Effect.logWarning("guest-data retention sweep kept weddings it cannot date").pipe(
          Effect.annotateLogs({ weddings: keptWeddings }),
        );
      }
      // Due, with the date its retention counts from: the final event for a
      // wedding whose events all read, its creation for one due by that. The
      // delete below acts on this read: an event edit that commits while the
      // run is under way does not stop it. Re-checking the dates in each
      // delete would have to hold back the gift summary written in the same
      // batch as well, or a later run would count its gifts twice.
      const expired = rows.flatMap((r): DueWedding[] =>
        r.kept !== 0
          ? []
          : r.createdAt !== null
            ? [
                {
                  weddingId: r.weddingId,
                  rule: "created",
                  createdAt: r.createdAt,
                  noEvents: r.noEvents !== 0,
                },
              ]
            : r.finalEventAt !== null
              ? [{ weddingId: r.weddingId, rule: "final-event", finalEventAt: r.finalEventAt }]
              : [],
      );
      const weddingIds = expired.map((r) => r.weddingId);
      const retainedFromById = new Map(
        expired.map((r): [string, RetainedFrom] => [
          r.weddingId,
          r.rule === "created"
            ? { rule: r.rule, on: isoDay(r.createdAt) }
            : { rule: r.rule, on: r.finalEventAt.slice(0, 10) },
        ]),
      );
      // Due by creation for an event the sweep cannot date, and for having no
      // events: each has its own log line.
      const byCreation = new Set<string>();
      const withNoEvents = new Set<string>();
      for (const r of expired) {
        if (r.rule === "created") (r.noEvents ? withNoEvents : byCreation).add(r.weddingId);
      }

      if (weddingIds.length === MAX_WEDDINGS_PER_SWEEP) {
        // Not an error: the next scheduled run takes the remainder. Logged so a
        // backlog that never drains is visible rather than silent.
        yield* Effect.logInfo("guest-data retention sweep hit its per-run cap", {
          cap: MAX_WEDDINGS_PER_SWEEP,
        });
      }

      if (weddingIds.length === 0) {
        yield* Effect.sync(() => metricGuestDataSwept("ok", 0));
        yield* Effect.logInfo("guest-data retention sweep complete", { weddings: 0, deleted: 0 });
        return 0;
      }

      // The hold-back has a ceiling. A wedding more than
      // GIFT_SUMMARY_HOLD_BACK_MS past its retention date is deleted without
      // its record rather than kept indefinitely: the privacy notice's window
      // outranks the keepsake. Measured from its retention date: a year after
      // the final event, or, for a wedding due by its creation, three years
      // after that creation, whatever its dated events say. With the cron
      // running daily, that is the run count since it fell due for a wedding
      // that joined the cohort on time. One that joins late — kept for an
      // event the sweep could not date until a host fixed it, whose final
      // event a host moved back, whose dates all read until a revert brought
      // back one that does not, or whose last event was removed long after
      // its three years — can be past the ceiling on its first run here, with
      // one attempt at its record.
      const ceilingAt = now.getTime() - GIFT_SUMMARY_HOLD_BACK_MS;
      const ceiling = cutoffDateString(new Date(ceilingAt));
      const creationCeiling = creationCutoffSeconds(ceilingAt);
      // Read before the count, which never defers a wedding past it.
      const pastCeiling = expired.flatMap((r) =>
        (r.rule === "created" ? r.createdAt < creationCeiling : r.finalEventAt < ceiling)
          ? [r.weddingId]
          : [],
      );

      // ── COUNT THE COUPLE'S RECORD, BEFORE TAKING THE DETAIL AWAY ──────────
      // Gifts are guest data: claims and contributions both hang off
      // `families`, so the delete below cascades them away and the couple's
      // record of what arrived goes with it. That window is deliberate (cire
      // holds no funds and has no record-keeping duty of its own), but a
      // record vanishing unannounced is not. A parting summary — counts,
      // totals and each money gift's amount and day, no household, no name, no
      // note — lands on `registry_settings`, which this sweep keeps.
      // `wiki/compliance/retention.md` §Contributions.
      //
      // Counted first. If the gifts cannot be counted, nothing is deleted this
      // run except the weddings past the hold-back ceiling: one read covers
      // the cohort, so a failed one cannot say which weddings had gifts, and
      // deleting any of them could take gifts with no record left. The rest
      // keep their households, so the next run counts them again.
      const counted = yield* countGiftSummaries(weddingIds, now, new Set(pastCeiling)).pipe(
        // Cause-level: `dbQuery` surfaces a failed query as a defect.
        Effect.catchCause((cause) =>
          Effect.logError("gift summaries not written — held back from the delete").pipe(
            Effect.annotateLogs({
              weddings: weddingIds.length,
              reason: String(Cause.squash(cause)),
            }),
            Effect.andThen(
              Effect.sync(() => metricGiftSummaryWritten("read_failed", weddingIds.length)),
            ),
            Effect.as(null),
          ),
        ),
      );
      // A gift needs a published registry, so its settings row should exist.
      // A summary with no row to land on is neither stored nor mailed; holding
      // the wedding back would only wait for a row nothing creates.
      const summaries = new Map(
        counted === null
          ? []
          : [...counted.summaries].filter(([weddingId]) => counted.withRow.has(weddingId)),
      );
      const rowless = counted === null ? 0 : counted.summaries.size - summaries.size;
      if (rowless > 0) {
        yield* Effect.logWarning("gift summaries had no registry row to land on — not mailed").pipe(
          Effect.annotateLogs({ weddings: rowless }),
        );
      }
      // Not an error: these lead the next run's cohort. Logged so a backlog
      // that keeps waiting is visible rather than silent.
      const deferred = counted?.deferred.size ?? 0;
      if (deferred > 0) {
        yield* Effect.logInfo("gift summaries deferred to the next run — listed-gift budget").pipe(
          Effect.annotateLogs({ weddings: deferred, budget: MAX_LISTED_GIFTS_PER_SWEEP }),
        );
      }

      /**
       * Delete `ids`' guest data, and store `toStore` in the same batch.
       *
       * The keys are read first: every R2 key the about-to-be-deleted `imports`
       * rows reference, uploads and before-images alike, BEFORE deleting them —
       * once the rows are gone the keys are unrecoverable (D1 cascade never
       * reaches R2). These live in the `cire-sheets` bucket and carry guest
       * PII, so they MUST be reaped. (The `cire-assets` invite images are
       * deliberately untouched — see the sweep docstring + RetentionBuckets.)
       *
       * Family ids in scope — `guests` is keyed by `family_id`, not
       * `wedding_id`, so guests are deleted via their families. `rsvps` is
       * keyed by `guest_id`; ON DELETE CASCADE from families → guests → rsvps
       * would handle the children, but the deletes are explicit (parent-last)
       * so the sweep does not depend on FK cascade being enabled on every
       * driver, and so the guest delete result gives an exact reclaimed-row
       * count for the metric.
       */
      const purge = (ids: readonly string[], toStore: ReadonlyMap<string, GiftSummary>) =>
        Effect.gen(function* () {
          // Both reads are keyed only on `ids`, so they run together.
          const [importRows, familyRows] = yield* Effect.all(
            [
              dbQuery(() =>
                db
                  .select({
                    eventsKey: imports.eventsR2Key,
                    guestsKey: imports.guestsR2Key,
                    beforeEventsKey: imports.beforeEventsR2Key,
                    beforeGuestsKey: imports.beforeGuestsR2Key,
                  })
                  .from(imports)
                  .where(inArray(imports.weddingId, jsonEachIn(ids)))
                  .all(),
              ),
              dbQuery(() =>
                db
                  .select({ id: families.id })
                  .from(families)
                  .where(inArray(families.weddingId, jsonEachIn(ids)))
                  .all(),
              ),
            ],
            { concurrency: "unbounded" },
          );
          // The before keys are NULL on rows that never applied or whose
          // before-image was pruned; the reaper drops nulls.
          const sheetKeys = importRows.flatMap((r) => [
            r.eventsKey,
            r.guestsKey,
            r.beforeEventsKey,
            r.beforeGuestsKey,
          ]);
          const familyIds = familyRows.map((r) => r.id);

          // Where the guests delete lands in the batch, for the count below.
          let guestsDeleteAt: number | null = null;
          const result = yield* Effect.tryPromise({
            try: () => {
              // The wedding's email opt-outs first: they are children of
              // `guests` too (`guest_id` SET NULL), so deleting them before
              // the guests leaves that action nothing to rewrite. Kept no
              // longer than the addresses they stop mail to.
              const stmts: BatchItem<"sqlite">[] = [
                db
                  .delete(emailSuppressions)
                  .where(inArray(emailSuppressions.weddingId, jsonEachIn(ids))),
              ];
              if (familyIds.length > 0) {
                // seats + rsvps + guest_events → guests (children) before
                // families (parent). guest_events and the seats included for
                // the same reason as rsvps: the sweep's stated contract is to
                // not depend on FK cascade. Every household of these weddings
                // goes, so every seat, in every plan, at their events goes;
                // reached through the events, whose ids lead the seats'
                // `(event_id, guest_id)` index.
                stmts.push(
                  db.delete(seatingAssignments).where(
                    inArray(
                      seatingAssignments.eventId,
                      db
                        .select({ id: events.id })
                        .from(events)
                        .where(inArray(events.weddingId, jsonEachIn(ids))),
                    ),
                  ),
                );
                stmts.push(
                  db.delete(rsvps).where(
                    inArray(
                      rsvps.guestId,
                      db
                        .select({ id: guests.id })
                        .from(guests)
                        .where(inArray(guests.familyId, jsonEachIn(familyIds))),
                    ),
                  ),
                );
                stmts.push(
                  db.delete(guestEvents).where(
                    inArray(
                      guestEvents.guestId,
                      db
                        .select({ id: guests.id })
                        .from(guests)
                        .where(inArray(guests.familyId, jsonEachIn(familyIds))),
                    ),
                  ),
                );
                guestsDeleteAt = stmts.length;
                stmts.push(
                  db.delete(guests).where(inArray(guests.familyId, jsonEachIn(familyIds))),
                );
                stmts.push(db.delete(families).where(inArray(families.id, jsonEachIn(familyIds))));
              }
              // imports bookkeeping (the uploaded-sheet PII references). The R2
              // objects behind these are reaped AFTER this batch commits —
              // their keys were collected above, pre-delete. Always present, so
              // the batch is never empty. The statements are in FK order,
              // children first, which the bun:sqlite fallback keeps.
              //
              // The summaries go in the SAME batch, last. On D1 a batch commits
              // or fails as one, so a stored summary always describes rows that
              // are already gone — and adding a returning wedding's new gifts to
              // it can never count a row twice. A failed batch stores no summary
              // and deletes nothing. On bun:sqlite, which runs the statements
              // one by one, last still means no summary is stored while its
              // rows remain.
              return commitBatchResults(db, [
                ...stmts,
                db.delete(imports).where(inArray(imports.weddingId, jsonEachIn(ids))),
                ...(toStore.size > 0 ? storeGiftSummaries(db, toStore, now) : []),
              ]);
            },
            catch: (e) => new RetentionWriteError({ op: "sweep", reason: String(e) }),
          }).pipe(
            Effect.tapError((err) =>
              Effect.logError("guest-data delete batch failed", { reason: err.reason }).pipe(
                Effect.andThen(
                  toStore.size > 0
                    ? Effect.logError(
                        "gift summaries not written — held back from the delete",
                      ).pipe(
                        Effect.annotateLogs({ weddings: toStore.size }),
                        Effect.andThen(
                          Effect.sync(() => metricGiftSummaryWritten("write_failed", toStore.size)),
                        ),
                      )
                    : Effect.void,
                ),
              ),
            ),
          );

          // The guests delete sits where it was pushed (after the seat, rsvp
          // and guest_events child deletes), and is absent with no families;
          // report the guest count as the subject.
          const guestsDeleted =
            guestsDeleteAt !== null && Array.isArray(result)
              ? rowsChanged(result[guestsDeleteAt])
              : 0;
          return { guestsDeleted, sheetKeys, ids, stored: toStore, lost: 0 };
        });

      // One attempt with every summary. If the gifts could not be counted, only
      // the weddings past the ceiling are deleted, with no summary. If the
      // batch with the summaries fails, the weddings past the ceiling get one
      // more attempt without theirs, and the rest wait for the next run.
      const none = new Map<string, GiftSummary>();
      const firstIds =
        counted === null ? pastCeiling : weddingIds.filter((id) => !counted.deferred.has(id));
      const outcome =
        firstIds.length === 0
          ? { guestsDeleted: 0, sheetKeys: [], ids: [], stored: none, lost: 0 }
          : yield* purge(firstIds, summaries).pipe(
              Effect.map((done) => ({
                ...done,
                // Uncounted, so none of these weddings' gifts was recorded.
                lost: counted === null ? firstIds.length : 0,
              })),
              Effect.catch((err) => {
                const pending = pastCeiling.filter((id) => summaries.has(id));
                return pending.length === 0
                  ? Effect.fail(err)
                  : purge(pastCeiling, none).pipe(
                      Effect.map((done) => ({ ...done, lost: pending.length })),
                    );
              }),
            );
      if (outcome.lost > 0) {
        yield* Effect.logError(
          "gift summaries not written — deleted past the 30-day hold-back",
        ).pipe(
          Effect.annotateLogs({ weddings: outcome.lost }),
          Effect.andThen(Effect.sync(() => metricGiftSummaryWritten("abandoned", outcome.lost))),
        );
      }
      if (outcome.stored.size > 0) {
        yield* Effect.sync(() => metricGiftSummaryWritten("ok", outcome.stored.size));
      }
      const guestsDeleted = outcome.guestsDeleted;

      yield* Effect.sync(() => metricGuestDataSwept("ok", guestsDeleted));
      yield* Effect.logInfo("guest-data retention sweep complete", {
        weddings: outcome.ids.length,
        deleted: guestsDeleted,
        summaries: outcome.stored.size,
        heldBack: weddingIds.length - outcome.ids.length,
      });
      // A count only, like the line for the weddings it keeps: never an id, a
      // stored Start or End, or a creation date.
      const deletedByCreation = outcome.ids.filter((id) => byCreation.has(id)).length;
      if (deletedByCreation > 0) {
        yield* Effect.logWarning(
          "guest-data retention sweep deleted weddings it could not date, three years after they were created",
        ).pipe(Effect.annotateLogs({ weddings: deletedByCreation }));
      }
      // At info, not warning: a wedding with no events is not data that should
      // not exist, as an unreadable date is. A count only, like the lines above.
      const deletedWithNoEvents = outcome.ids.filter((id) => withNoEvents.has(id)).length;
      if (deletedWithNoEvents > 0) {
        yield* Effect.logInfo(
          "guest-data retention sweep deleted weddings that have no events, three years after their creation",
        ).pipe(Effect.annotateLogs({ weddings: deletedWithNoEvents }));
      }

      // ── REAP R2 OBJECTS (best-effort, post-delete) ─────────────────────────
      // The `imports` rows are gone; now delete the sheet objects they pointed
      // at. Best-effort (logs + counts failures, never throws) so an R2
      // hiccup can't fail the sweep or leave guest PII stuck in D1. Keys were
      // collected before the deletes above.
      yield* reapR2Objects(buckets.sheets, "sheets", outcome.sheetKeys);

      // ── TELL THE COUPLE, LAST ─────────────────────────────────────────────
      // After the deletes have committed, and deliberately so: the email says
      // the detail is gone, so it must not go out while it is still there.
      // Only stored summaries are mailed, and the owners are read only when
      // there is one, so a cohort with no gifts pays for none of it.
      //
      // One attempt, no retry, no queue. The notifier cannot fail (error
      // channel `never`) but it can HANG — an unreachable mail host or a stuck
      // osn-api — and a cron sweep that waits on a mailbox is a sweep that
      // stops running. The timeout bounds that, the catch swallows what the
      // timeout raises, and neither can reach the sweep's own error channel.
      const notices =
        notify && outcome.stored.size > 0
          ? yield* giftSummaryNotices(outcome.stored, retainedFromById)
          : [];
      if (notify && notices.length > 0) {
        yield* notify(notices).pipe(
          Effect.timeout("30 seconds"),
          Effect.catchCause((cause) =>
            Effect.logWarning("gift summary notices not delivered").pipe(
              // Fixed strings, never `String(cause)`. `notify` is a
              // caller-supplied function type: whatever a future notifier puts
              // in an error message would land in this log line, and the thing
              // it is holding is an organiser's email address. The two shapes
              // that can reach here — the timeout above, or a defect from a
              // notifier whose error channel says it has none — are worth
              // telling apart, and neither name carries data.
              Effect.annotateLogs({
                reason: Cause.hasFails(cause) ? "timeout" : "defect",
                weddings: notices.length,
              }),
            ),
          ),
        );
      }

      return guestsDeleted;
    }).pipe(
      // Cause-level, not `tapError`: a failed `dbQuery` read is a defect, and
      // must count and log like the typed delete failure (which is logged where
      // it is raised, above).
      Effect.tapCause((cause) =>
        Effect.sync(() => metricGuestDataSwept("error")).pipe(
          Effect.andThen(
            Cause.hasDies(cause)
              ? Effect.logError("guest-data retention sweep failed").pipe(
                  Effect.annotateLogs({ reason: String(Cause.squash(cause)) }),
                )
              : Effect.void,
          ),
        ),
      ),
      Effect.withSpan("cire.retention.sweepExpiredGuestData"),
    );
  },
};

/** One currency's money gifts in a kept summary. */
export interface GiftSummaryTotal {
  /** Upper-case ISO code, as given. */
  currency: string;
  amountMinor: number;
  /**
   * How many gifts make up `amountMinor`. Absent on a total written before the
   * count was kept, and on any total merged with one of those — a count nobody
   * can know is left out rather than guessed.
   */
  count?: number;
}

/** One money gift in a kept summary: what arrived, in what, and on which day. */
export interface GiftSummaryGift {
  /** ISO day the gift was given. */
  on: string;
  /** As given, in minor units of `currency`. */
  amountMinor: number;
  /** Upper-case ISO code, as given. */
  currency: string;
}

/**
 * The shape written into `registry_settings.gift_summary_json`.
 *
 * No household, no name, no note: the sweep exists to delete who gave what and
 * what they wrote, so a summary carrying any of those would be the deletion
 * undone in the row next door. It keeps the counts, the per-currency totals and
 * — so the couple can still see each gift they were given — the amount,
 * currency and day of each money gift. cire never converts money: every gift is
 * recorded in the wedding's currency, whatever currency the guest paid it in on
 * Stripe's page, and one given before the couple changed that currency stays in
 * its own.
 */
export interface GiftSummary {
  /** When the detail was deleted, ISO date. */
  sweptOn: string;
  /**
   * The span the counted gifts arrived over, ISO days, both ends inclusive.
   *
   * A count with no dates on it is a number, not a record — "18 gifts" says
   * nothing about the wedding it belongs to once the rows are gone. Taken from
   * the same rows as the counts, so the two can never describe different sets:
   * a released claim and an unsettled charge fall outside the range for exactly
   * the reason they fall outside the totals. Equal to each other on a wedding
   * whose gifts all arrived on one day, which is a fact about that wedding and
   * not a fault.
   */
  firstGiftOn: string;
  lastGiftOn: string;
  /** Gifts reserved from the list, and how many of them were marked purchased. */
  claims: { reserved: number; purchased: number };
  /**
   * Money gifts that actually settled: how many, the total per currency, and
   * each one oldest first — at most {@link GIFT_SUMMARY_MAX_LISTED}. `count`
   * covers every gift; `count - gifts.length` were not listed one by one (past
   * the cap, or kept in a summary written before gifts were listed).
   */
  contributions: { count: number; totals: GiftSummaryTotal[]; gifts: GiftSummaryGift[] };
}

/**
 * A summary mid-fold, before it is written.
 *
 * Same counts as {@link GiftSummary}, but the arrival span is still in epoch
 * SECONDS — the two source queries each report their own min and max, and "the
 * earlier of two dates" is only cheap while they are still numbers. Rendered to
 * ISO days once, at the write.
 */
interface SummaryDraft {
  claims: { reserved: number; purchased: number };
  contributions: { count: number; totals: GiftSummaryTotal[]; gifts: GiftSummaryGift[] };
  firstAt: number | null;
  lastAt: number | null;
}

/**
 * An epoch-SECONDS timestamp as an ISO calendar day.
 *
 * `integer({ mode: "timestamp" })` stores seconds in SQLite, and the raw
 * `min()`/`max()` aggregates below hand back the stored integer rather than a
 * Date — drizzle's timestamp mapping only runs on a column selected whole. So
 * the ×1000 is ours to do, and it fails silently if we forget: the JSON still
 * writes, it just dates every gift to 1970.
 */
const isoDay = (seconds: number): string => new Date(seconds * 1000).toISOString().slice(0, 10);

/**
 * The date a swept wedding's retention counted from, and which rule set it:
 * `final-event`, a year after the last event, or `created`, three years after
 * the wedding was created, for a wedding with an event the sweep cannot date or
 * with no events. `on` is that `YYYY-MM-DD`.
 */
export interface RetainedFrom {
  readonly rule: "final-event" | "created";
  readonly on: string;
}

/**
 * What the sweep hands its notifier: one wedding's parting summary, plus the
 * facts the email needs that the summary itself does not carry — who owns the
 * wedding (OSN profile ids, because cire holds no address), what the couple
 * named it, which currency they think in, and when the retained period started.
 */
export interface GiftSummaryNotice {
  readonly weddingId: string;
  readonly weddingName: string;
  /** Every owner of the wedding, in seat order. Never empty: a wedding with no
   *  owner to mail drops out before a notice is built. */
  readonly ownerOsnProfileIds: readonly string[];
  readonly currency: string;
  /** The date the retained period started, and the rule that set it. */
  readonly retainedFrom: RetainedFrom;
  readonly summary: GiftSummary;
}

/**
 * Delivery of the parting summaries, supplied by the caller.
 *
 * The error channel is `never` and the context is `never` by contract: the
 * sweep will not carry a mail transport in its requirements, and delivery must
 * not be able to fail the deletion. Whoever builds one handles its own
 * failures (see `cire/api/src/lib/gift-summary-email.ts`).
 */
type GiftSummaryNotifier = (
  notices: readonly GiftSummaryNotice[],
) => Effect.Effect<void, never, never>;

/**
 * A wedding's summary from an earlier sweep with this sweep's new gifts added
 * in. A wedding comes back into the cohort when it gains a household after
 * being swept — a re-import, or the host's own preview household — and the
 * record has to cover every gift ever deleted, not only the latest rows.
 */
function mergeGiftSummaries(stored: GiftSummary, fresh: GiftSummary): GiftSummary {
  // Per currency: amounts add; counts add only while both sides know theirs.
  // Keyed upper-case, as the read groups: a stored summary keeps whatever case
  // its rows had.
  const totals = new Map<string, { amountMinor: number; count: number | undefined }>();
  for (const total of [...stored.contributions.totals, ...fresh.contributions.totals]) {
    const currency = total.currency.toUpperCase();
    const seen = totals.get(currency);
    totals.set(currency, {
      amountMinor: (seen?.amountMinor ?? 0) + total.amountMinor,
      count:
        seen === undefined
          ? total.count
          : seen.count === undefined || total.count === undefined
            ? undefined
            : seen.count + total.count,
    });
  }
  return {
    sweptOn: fresh.sweptOn,
    firstGiftOn: stored.firstGiftOn < fresh.firstGiftOn ? stored.firstGiftOn : fresh.firstGiftOn,
    lastGiftOn: stored.lastGiftOn > fresh.lastGiftOn ? stored.lastGiftOn : fresh.lastGiftOn,
    claims: {
      reserved: stored.claims.reserved + fresh.claims.reserved,
      purchased: stored.claims.purchased + fresh.claims.purchased,
    },
    contributions: {
      count: stored.contributions.count + fresh.contributions.count,
      // Code order, as the read below sorts them.
      totals: [...totals.keys()].toSorted().map((currency) => {
        const total = totals.get(currency) ?? { amountMinor: 0, count: undefined };
        return total.count === undefined
          ? { currency, amountMinor: total.amountMinor }
          : { currency, amountMinor: total.amountMinor, count: total.count };
      }),
      // Oldest first, and the oldest are the ones kept past the cap: a list
      // that dropped the earliest gifts would no longer start where the
      // record's `firstGiftOn` says it does.
      gifts: [...stored.contributions.gifts, ...fresh.contributions.gifts]
        .toSorted((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0))
        .slice(0, GIFT_SUMMARY_MAX_LISTED)
        .map((gift) => ({
          on: gift.on,
          amountMinor: gift.amountMinor,
          currency: gift.currency.toUpperCase(),
        })),
    },
  };
}

/**
 * Count each expiring wedding's gifts into the summary it will keep: the
 * claims and contributions aggregates, folded per wedding, the money gifts
 * listed one by one, merged into any summary an earlier sweep stored. A
 * wedding with no gifts has no entry in `summaries`; `withRow` is the weddings
 * with a `registry_settings` row for a summary to land on; `deferred` is the
 * weddings this run leaves for the next one because their listed gifts would
 * pass {@link MAX_LISTED_GIFTS_PER_SWEEP} — never one in `forced`, the weddings
 * past the hold-back ceiling. Fails as a whole — the reads span the cohort, so
 * a failed one cannot say which weddings had gifts.
 */
function countGiftSummaries(
  weddingIds: readonly string[],
  now: Date,
  forced: ReadonlySet<string>,
): Effect.Effect<
  {
    summaries: Map<string, GiftSummary>;
    withRow: ReadonlySet<string>;
    deferred: ReadonlySet<string>;
  },
  never,
  DbService
> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const ids = [...weddingIds];
    // Every currency read below is upper-cased, as `contributionsByCurrency` in
    // registry.ts keys its groups: the column has no case constraint and is
    // compared case-sensitively, so the raw values would split one currency
    // across two summary lines.
    const giftCurrency = sql<string>`upper(${registryContributions.currency})`;

    // Grouped in SQLite, not folded in JS. The row counts here scale with how
    // many gifts a cohort of weddings received, not with how many weddings are
    // expiring — a popular list is thousands of claims — and every one of those
    // rows would otherwise cross the D1 wire to be added up. Grouped, the answer
    // is a handful of rows per wedding whatever the traffic was.
    //
    // All three reads are keyed only on `ids`, so they run together. The third
    // reads each wedding's settings row: whether it has one, and the summary an
    // earlier sweep stored there, which only a wedding that came back into the
    // cohort has.
    const [claimRows, giftRows, storedRows] = yield* Effect.all(
      [
        dbQuery(() =>
          db
            .select({
              weddingId: registryClaims.weddingId,
              status: registryClaims.status,
              // Clamped per row, inside the sum: a single negative quantity must not
              // subtract from the gifts the couple really were given.
              quantity: sql<number>`sum(max(${registryClaims.quantity}, 0))`,
              // Epoch SECONDS, not Dates: a raw aggregate bypasses the timestamp
              // mapping drizzle applies to a column selected whole. Grouped with the
              // counts and filtered by the same WHERE, so the range can only ever
              // describe the rows the counts describe.
              firstAt: sql<number>`min(${registryClaims.createdAt})`,
              lastAt: sql<number>`max(${registryClaims.createdAt})`,
            })
            .from(registryClaims)
            // A released claim is a tombstone, not a gift — it is what the couple did
            // NOT receive, and counting it would overstate the record.
            .where(
              and(
                inArray(registryClaims.weddingId, jsonEachIn(ids)),
                ne(registryClaims.status, "released"),
              ),
            )
            .groupBy(registryClaims.weddingId, registryClaims.status)
            .all(),
        ),
        dbQuery(() =>
          db
            .select({
              weddingId: registryContributions.weddingId,
              currency: giftCurrency,
              count: sql<number>`count(*)`,
              amountMinor: sql<number>`sum(max(${registryContributions.amountMinor}, 0))`,
              // Epoch SECONDS, same as the claims query above. Under the same
              // `status = 'succeeded'` filter, so a charge that never settled moves
              // neither the totals nor the dates.
              firstAt: sql<number>`min(${registryContributions.createdAt})`,
              lastAt: sql<number>`max(${registryContributions.createdAt})`,
            })
            .from(registryContributions)
            .where(
              and(
                inArray(registryContributions.weddingId, jsonEachIn(ids)),
                // Only money that actually moved. A pending or failed row is not a gift.
                eq(registryContributions.status, "succeeded"),
              ),
            )
            .groupBy(registryContributions.weddingId, giftCurrency)
            // Sorted here rather than in JS: the summary is a record somebody reads,
            // and a stable currency order is part of it being one.
            .orderBy(giftCurrency)
            .all(),
        ),
        dbQuery(() =>
          db
            .select({
              weddingId: registrySettings.weddingId,
              json: registrySettings.giftSummaryJson,
              at: registrySettings.giftSummaryAt,
            })
            .from(registrySettings)
            .where(inArray(registrySettings.weddingId, jsonEachIn(ids)))
            .all(),
        ),
      ],
      { concurrency: "unbounded" },
    );

    const stored = new Map(
      storedRows.flatMap((row) => {
        const summary = decodeGiftSummary(row.json, row.at);
        return summary ? [[row.weddingId, summary] as const] : [];
      }),
    );

    // ── THE LISTED-GIFT BUDGET ───────────────────────────────────────────
    // A wedding with a new gift of either kind writes a summary — its stored
    // list plus its new gifts, capped — and mails it; one with none writes and
    // mails nothing, so lists nothing this run. Walked in cohort order —
    // longest overdue first. A wedding that lists nothing is always taken. A
    // wedding past the ceiling is always taken, but lists only as many new
    // gifts as the budget still has room for, the rest counted as not listed:
    // the privacy notice's year outranks the list, and the list may not take
    // the run past its CPU. Any other wedding is taken only while it fits;
    // the rest wait for the next run, where they lead the cohort.
    //
    // A stored list is re-encoded whatever the budget says, so it is always
    // charged. That is the one part not cut: only a wedding swept before that
    // came back with something new has one, and it holds at most
    // GIFT_SUMMARY_MAX_LISTED.
    const freshCount = new Map<string, number>();
    for (const row of giftRows as Array<{ weddingId: string; count: number }>) {
      freshCount.set(row.weddingId, (freshCount.get(row.weddingId) ?? 0) + row.count);
    }
    const freshClaims = new Set(
      (claimRows as Array<{ weddingId: string }>).map((r) => r.weddingId),
    );
    const deferred = new Set<string>();
    /** How many NEW gifts each taken wedding lists — the rows to read. */
    const newListed = new Map<string, number>();
    let listed = 0;
    for (const weddingId of ids) {
      const fresh = freshCount.get(weddingId) ?? 0;
      if (fresh === 0 && !freshClaims.has(weddingId)) continue;
      const kept = Math.min(
        stored.get(weddingId)?.contributions.gifts.length ?? 0,
        GIFT_SUMMARY_MAX_LISTED,
      );
      // New gifts all postdate the stored ones (that sweep deleted every gift
      // row it counted), so the merge keeps the stored list first and only
      // this many new ones can survive it.
      const room = Math.min(fresh, GIFT_SUMMARY_MAX_LISTED - kept);
      if (forced.has(weddingId)) {
        listed += kept;
        const take = Math.max(0, Math.min(room, MAX_LISTED_GIFTS_PER_SWEEP - listed));
        listed += take;
        if (take > 0) newListed.set(weddingId, take);
      } else if (listed + kept + room <= MAX_LISTED_GIFTS_PER_SWEEP) {
        listed += kept + room;
        if (room > 0) newListed.set(weddingId, room);
      } else {
        deferred.add(weddingId);
      }
    }

    // ── EACH MONEY GIFT, ONE BY ONE ──────────────────────────────────────
    // Only for the weddings this run lists new gifts for, numbered per wedding
    // oldest first and cut in SQLite at each wedding's own share. Every
    // succeeded row of those weddings is walked to number it — rows the
    // grouped read above has already walked once — but only the listed ones
    // cross the D1 wire, and those are bounded by the budget.
    const listIds = [...newListed.keys()];
    const shares = JSON.stringify([...newListed].map(([w, n]) => ({ w, n })));
    const numbered = db
      .select({
        weddingId: registryContributions.weddingId,
        // Clamped as the totals are, so the list and the totals agree.
        amountMinor: sql<number>`max(${registryContributions.amountMinor}, 0)`.as("listed_minor"),
        currency: giftCurrency.as("listed_currency"),
        // Epoch SECONDS: an expression, so drizzle's timestamp mapping does not
        // run on it.
        createdAt: sql<number>`${registryContributions.createdAt}`.as("listed_at"),
        n: sql<number>`row_number() over (partition by ${registryContributions.weddingId} order by ${registryContributions.createdAt}, ${registryContributions.id})`.as(
          "listed_n",
        ),
      })
      .from(registryContributions)
      .where(
        and(
          inArray(registryContributions.weddingId, jsonEachIn(listIds)),
          eq(registryContributions.status, "succeeded"),
        ),
      )
      .as("numbered");
    const listRows =
      listIds.length === 0
        ? []
        : yield* dbQuery(() =>
            db
              .select({
                weddingId: numbered.weddingId,
                amountMinor: numbered.amountMinor,
                currency: numbered.currency,
                createdAt: numbered.createdAt,
              })
              .from(numbered)
              // Each wedding's share rides in one bound JSON parameter.
              .where(
                sql`${numbered.n} <= (select json_extract(value, '$.n') from json_each(${shares}) where json_extract(value, '$.w') = ${numbered.weddingId})`,
              )
              .orderBy(numbered.weddingId, sql`${numbered.n}`)
              .all(),
          );

    const summaries = new Map<string, SummaryDraft>();
    const sweptOn = now.toISOString().slice(0, 10);
    const blank = (): SummaryDraft => ({
      claims: { reserved: 0, purchased: 0 },
      contributions: { count: 0, totals: [], gifts: [] },
      firstAt: null,
      lastAt: null,
    });
    /**
     * Widen a draft's span to cover one query's min and max.
     *
     * Null is "this query had no rows for this wedding", not a date — a wedding
     * with claims and no cash gifts must not have its range pulled to the epoch
     * by the query that found nothing.
     */
    const widen = (draft: SummaryDraft, first: number | null, last: number | null): void => {
      if (first !== null) {
        draft.firstAt = draft.firstAt === null ? first : Math.min(draft.firstAt, first);
      }
      if (last !== null) {
        draft.lastAt = draft.lastAt === null ? last : Math.max(draft.lastAt, last);
      }
    };

    for (const row of claimRows as Array<{
      weddingId: string;
      status: string;
      quantity: number;
      firstAt: number | null;
      lastAt: number | null;
    }>) {
      if (deferred.has(row.weddingId)) continue;
      const summary = summaries.get(row.weddingId) ?? blank();
      const quantity = row.quantity ?? 0;
      if (row.status === "purchased") summary.claims.purchased += quantity;
      else summary.claims.reserved += quantity;
      widen(summary, row.firstAt, row.lastAt);
      summaries.set(row.weddingId, summary);
    }

    for (const row of giftRows as Array<{
      weddingId: string;
      currency: string;
      count: number;
      amountMinor: number;
      firstAt: number | null;
      lastAt: number | null;
    }>) {
      if (deferred.has(row.weddingId)) continue;
      const summary = summaries.get(row.weddingId) ?? blank();
      summary.contributions.count += row.count;
      summary.contributions.totals.push({
        currency: row.currency,
        amountMinor: row.amountMinor ?? 0,
        count: row.count,
      });
      widen(summary, row.firstAt, row.lastAt);
      summaries.set(row.weddingId, summary);
    }

    // Ordered by wedding, then oldest first, so each list is already in order.
    for (const row of listRows as Array<{
      weddingId: string;
      amountMinor: number;
      currency: string;
      createdAt: number;
    }>) {
      summaries.get(row.weddingId)?.contributions.gifts.push({
        on: isoDay(row.createdAt),
        amountMinor: row.amountMinor ?? 0,
        currency: row.currency,
      });
    }

    // The span falls back to the sweep date rather than going absent. Every
    // row that produced a count also carried a `created_at`, so a null here
    // would mean the counts came from nowhere; saying "on the day we swept" is
    // wrong by at most a year, where a missing field would leave the portal
    // deciding what to print out of nothing.
    const merged = new Map(
      [...summaries].map(([weddingId, draft]) => {
        const fresh: GiftSummary = {
          sweptOn,
          firstGiftOn: draft.firstAt === null ? sweptOn : isoDay(draft.firstAt),
          lastGiftOn: draft.lastAt === null ? sweptOn : isoDay(draft.lastAt),
          claims: draft.claims,
          contributions: draft.contributions,
        };
        const earlier = stored.get(weddingId);
        return [weddingId, earlier ? mergeGiftSummaries(earlier, fresh) : fresh];
      }),
    );
    return {
      summaries: merged,
      withRow: new Set(storedRows.map((row) => row.weddingId)),
      deferred,
    };
  });
}

/**
 * Pack a run's summaries into JSON payloads of at most `budget` characters
 * each, one per store statement. A summary is never split; one that is longer
 * than the budget on its own rides alone. At the listed-gift budget this is a
 * handful of payloads, against the 50 statements a D1 batch takes
 * (`MAX_STATEMENTS_PER_BATCH`).
 */
export function packGiftSummaries(
  summaries: ReadonlyMap<string, GiftSummary>,
  budget: number = GIFT_SUMMARY_STORE_CHUNK_CHARS,
): { weddingIds: string[]; payload: string }[] {
  const packs: { weddingIds: string[]; entries: string[]; length: number }[] = [];
  for (const [weddingId, summary] of summaries) {
    const entry = JSON.stringify({ weddingId, summary: JSON.stringify(summary) });
    const last = packs.at(-1);
    // `[` + entries joined by `,` + `]`.
    if (last && last.length + 1 + entry.length + 1 <= budget) {
      last.weddingIds.push(weddingId);
      last.entries.push(entry);
      last.length += 1 + entry.length;
    } else {
      packs.push({ weddingIds: [weddingId], entries: [entry], length: 1 + entry.length });
    }
  }
  return packs.map((pack) => ({
    weddingIds: pack.weddingIds,
    payload: `[${pack.entries.join(",")}]`,
  }));
}

/**
 * The statements that store every summary on its wedding's `registry_settings`
 * row, for the sweep's delete batch — one per pack from
 * {@link packGiftSummaries}. Each pack's summaries ride in ONE bound JSON
 * parameter, unpacked with `json_each`, so a statement binds four parameters
 * whatever the pack holds (D1 allows 100). On D1 the batch commits or fails as
 * one, so every pack lands with the delete or none does; bun:sqlite, which runs
 * only locally and in tests, runs the statements one by one.
 */
function storeGiftSummaries(
  db: Db,
  summaries: ReadonlyMap<string, GiftSummary>,
  now: Date,
): BatchItem<"sqlite">[] {
  return packGiftSummaries(summaries).map(({ weddingIds, payload }) =>
    db
      .update(registrySettings)
      .set({
        giftSummaryJson: sql`(select json_extract(value, '$.summary') from json_each(${payload}) where json_extract(value, '$.weddingId') = ${outerColumn(registrySettings.weddingId)})`,
        giftSummaryAt: now,
        updatedAt: now,
      })
      .where(inArray(registrySettings.weddingId, jsonEachIn(weddingIds))),
  );
}

/**
 * Build the notice for each stored summary: the wedding's owners (OSN profile
 * ids, oldest seat first), its name and its currency. A soft-deleted wedding,
 * or one whose row has gone, has no owner to mail and drops out.
 */
function giftSummaryNotices(
  stored: ReadonlyMap<string, GiftSummary>,
  retainedFromById: ReadonlyMap<string, RetainedFrom>,
): Effect.Effect<readonly GiftSummaryNotice[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    // One query for the lot: each wedding row joined to its owner seats, one
    // row per owner, oldest seat first.
    const ownerRows = yield* dbQuery(() =>
      db
        .select({
          id: weddings.id,
          displayName: weddings.displayName,
          currency: weddings.currency,
          ownerOsnProfileId: weddingHosts.osnProfileId,
        })
        .from(weddings)
        .innerJoin(
          weddingHosts,
          and(eq(weddingHosts.weddingId, weddings.id), eq(weddingHosts.role, "owner")),
        )
        // A soft-deleted wedding's owners are not mailed; its summary row is
        // still written, so a restore finds it.
        .where(and(inArray(weddings.id, jsonEachIn([...stored.keys()])), weddingIsLive))
        .orderBy(asc(weddingHosts.createdAt))
        .all(),
    );
    const byWedding = new Map<
      string,
      { displayName: string; currency: string; owners: string[] }
    >();
    for (const row of ownerRows) {
      const entry = byWedding.get(row.id) ?? {
        displayName: row.displayName,
        currency: row.currency,
        owners: [],
      };
      entry.owners.push(row.ownerOsnProfileId);
      byWedding.set(row.id, entry);
    }

    return [...byWedding].flatMap(([weddingId, w]) => {
      const summary = stored.get(weddingId);
      // Every stored summary belongs to a wedding of this run's cohort, so
      // both are set; a notice without either would say something untrue.
      const retainedFrom = retainedFromById.get(weddingId);
      if (!summary || !retainedFrom) return [];
      return [
        {
          weddingId,
          weddingName: w.displayName,
          ownerOsnProfileIds: w.owners,
          currency: w.currency,
          retainedFrom,
          summary,
        },
      ];
    });
  }).pipe(
    // Cause-level: `dbQuery` surfaces a failed query as a defect. The summaries
    // are stored, so the line must not say they were lost: what failed is
    // finding who to tell.
    Effect.catchCause((cause) =>
      Effect.logError("gift summaries written, owners not read — none mailed").pipe(
        Effect.annotateLogs({ summaries: stored.size, reason: String(Cause.squash(cause)) }),
        Effect.andThen(Effect.sync(() => metricGiftSummaryUnmailed("owners_unread", stored.size))),
        Effect.as([] as readonly GiftSummaryNotice[]),
      ),
    ),
  );
}
