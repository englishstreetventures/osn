import {
  emailConfirmationAsks,
  emailSuppressions,
  events,
  families,
  guestCommsLog,
  guestEvents,
  guests,
  imports,
  removedHouseholds,
  registryClaims,
  registryContributions,
  registrySettings,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvps,
  seatingAssignments,
  weddingHosts,
  weddings,
} from "@cire/db";
import { epochSecondsToInstant, toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { and, asc, count, eq, inArray, lt, ne, not, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Cause, Data, Effect } from "effect";

import { commitBatchResults, type Db, DbService, dbQuery, outerColumn } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import { utcDay } from "../lib/calendar-day";
import {
  metricGiftSummaryUnmailed,
  metricGiftSummaryWritten,
  metricGuestDataSwept,
} from "../metrics";
import type { DeletableBucket } from "./r2-cleanup";
import { reapR2Objects } from "./r2-cleanup";
import { decodeGiftSummary } from "./registry";
import { changeClaimLive } from "./wedding-lifecycle";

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

const DATE_FIRST = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*";

function cutoffDateString(now: Temporal.Instant): string {
  return utcDay(now.subtract({ milliseconds: RETENTION_AFTER_FINAL_EVENT_MS }));
}

function yearsFrom(at: Temporal.Instant, years: number): Temporal.Instant {
  const from = at.toZonedDateTimeISO("UTC");
  const to = from.add({ years });
  return (to.day === from.day ? to : to.add({ days: 1 }).startOfDay()).toInstant();
}

/**
 * The latest `weddings.created_at` that is more than
 * {@link UNDATED_RETENTION_AFTER_CREATION_YEARS} calendar years before `at` (ms):
 * the column stores epoch SECONDS (an `instant` column), and a raw
 * expression over it bypasses the column's mapping, so the sweep compares it
 * against a bound number in that unit. A run on 29 February has no match that
 * many years back and lands on 1 March at the run's time of day; a wedding
 * created on that 1 March has its anniversary on the next one, so the cutoff
 * is the start of that day. The sweep never takes a wedding before
 * {@link creationBoundAt}, and takes it at every run after.
 */
export function creationCutoffSeconds(at: number): number {
  return toEpochSeconds(
    yearsFrom(Temporal.Instant.fromEpochMilliseconds(at), -UNDATED_RETENTION_AFTER_CREATION_YEARS),
  );
}

/**
 * When the sweep may first take a wedding by its creation:
 * {@link UNDATED_RETENTION_AFTER_CREATION_YEARS} calendar years after
 * `weddings.created_at` (epoch seconds). A wedding created on 29 February has
 * no anniversary in a year without one, and the sweep's cutoff passes it at the
 * start of 1 March, so that is its bound. The organiser portal shows this
 * instant's date in the reader's own zone; the sweep never runs before it.
 */
export function creationBoundAt(createdAtSeconds: number): Temporal.Instant {
  return yearsFrom(epochSecondsToInstant(createdAtSeconds), UNDATED_RETENTION_AFTER_CREATION_YEARS);
}

/**
 * How long before a wedding's {@link creationBoundAt} the organiser portal
 * warns its owners and editors: 90 days, the owner's choice on
 * englishstreetventures/osn#2416. In milliseconds.
 */
export const CREATION_BOUND_WARNING_MS = 90 * 24 * 60 * 60 * 1000;

const MAX_NAMED_UNDATED_EVENTS = 3;

const eventDated = sql`(${events.startAt} glob ${DATE_FIRST} and (${events.endAt} = '' or ${events.endAt} glob ${DATE_FIRST}))`;

const eventUndated = sql`((case when ${eventDated} then 0 else 1 end) = 1)`;

const creationReadable =
  sql<number>`coalesce(${outerColumn(weddings.createdAt)} < ${EPOCH_SECONDS_CEILING}, 0)`.mapWith(
    Number,
  );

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
  /** The names of the events whose date cannot be read, by `sort_order`,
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
export function creationBoundColumns(now: Temporal.Instant) {
  const ofWedding = sql`${outerColumn(events.weddingId)} = ${outerColumn(weddings.id)}`;
  const hasEvent = sql`exists (select 1 from ${events} where ${ofWedding})`;
  const hasUndatedEvent = sql`exists (select 1 from ${events} where ${ofWedding} and ${eventUndated})`;
  const createdBefore = (at: number) =>
    sql`coalesce(${outerColumn(weddings.createdAt)} < ${creationCutoffSeconds(at)}, 0)`;
  const inWindow = sql`(${outerColumn(weddings.deletedAt)} is null and ${creationReadable} and ${createdBefore(now.epochMilliseconds + CREATION_BOUND_WARNING_MS)})`;
  return {
    state: sql<CreationBoundState | null>`(case when ${inWindow} then (case when ${hasUndatedEvent} or not ${hasEvent} then (case when ${createdBefore(now.epochMilliseconds)} then 'passed' else 'near' end) end) end)`,
    noEvents: sql<number>`(case when ${inWindow} then not ${hasEvent} else 0 end)`.mapWith(Number),
    createdAt: sql<number>`${outerColumn(weddings.createdAt)}`.mapWith(Number),
  };
}

type DueWedding =
  | { readonly weddingId: string; readonly rule: "final-event"; readonly finalEventAt: string }
  | {
      readonly weddingId: string;
      readonly rule: "created";
      readonly createdAt: number;
      readonly noEvents: boolean;
    };

function stillDue(ids: readonly string[], now: Temporal.Instant) {
  const ofWedding = sql`${outerColumn(events.weddingId)} = ${outerColumn(weddings.id)}`;
  const inside = sql`exists (select 1 from ${events} where ${ofWedding} and max(${events.endAt}, ${events.startAt}) >= ${cutoffDateString(now)})`;
  const hasEvent = sql`exists (select 1 from ${events} where ${ofWedding})`;
  const hasUndatedEvent = sql`exists (select 1 from ${events} where ${ofWedding} and ${eventUndated})`;
  return and(
    inArray(weddings.id, jsonEachIn(ids)),
    not(changeClaimLive(now.epochMilliseconds)),
    sql`(case when ${hasUndatedEvent} or not ${hasEvent} then coalesce(${outerColumn(weddings.createdAt)} < ${creationCutoffSeconds(now.epochMilliseconds)}, 0) else not ${inside} end)`,
  );
}

export const retentionService = {
  /**
   * The events each of `weddingIds` holds whose date the sweep cannot read
   * (not {@link eventDated}): their names by `sort_order` then id, at
   * most {@link MAX_NAMED_UNDATED_EVENTS}, and how many there are. One
   * statement, or none for no weddings. A wedding absent from the map has no
   * such event. Names are a host's free text, so nothing here logs them.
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
   * the Art. 9(2)(a) `dietaryConsentAt`/`dietaryConsentVersion` records and
   * the hosts' `hostAttested*` ones beside them),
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
   * Every statement of the delete's batch asks again whether the wedding is
   * due, and whether a change is being applied to it. One an upload has dated
   * since the cohort was read, or whose change claim is live, keeps every row
   * and object, stores no summary, and counts as held back; the next run looks
   * at it afresh. The batch ends with a read of the weddings it took.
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
    now: Temporal.Instant = Temporal.Now.instant(),
    buckets: RetentionBuckets = {},
    notify?: GiftSummaryNotifier,
  ): Effect.Effect<number, RetentionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const cutoff = cutoffDateString(now);

      const dated = eventDated;
      const finalEventAt = sql<
        string | null
      >`max(case when ${dated} then max(${events.endAt}, ${events.startAt}) end)`;
      const noEvents = sql<number>`(count(${events.id}) = 0)`.mapWith(Number);
      const undated = sql<number>`(sum(case when ${dated} then 0 else 1 end) > 0)`.mapWith(Number);
      const createdAt = sql<
        number | null
      >`(case when ${undated} then ${outerColumn(weddings.createdAt)} end)`.mapWith(Number);
      const dueByCreation =
        sql<number>`coalesce(${createdAt} < ${creationCutoffSeconds(now.epochMilliseconds)}, 0)`.mapWith(
          Number,
        );
      const kept = sql<number>`(${undated} and not ${dueByCreation})`.mapWith(Number);
      const holdsGuestData = sql`(exists (select 1 from ${families} where ${outerColumn(families.weddingId)} = ${outerColumn(weddings.id)}) or exists (select 1 from ${imports} where ${outerColumn(imports.weddingId)} = ${outerColumn(weddings.id)}) or exists (select 1 from ${emailSuppressions} where ${outerColumn(emailSuppressions.weddingId)} = ${outerColumn(weddings.id)}) or exists (select 1 from ${emailConfirmationAsks} where ${outerColumn(emailConfirmationAsks.weddingId)} = ${outerColumn(weddings.id)}))`;
      const rows = yield* dbQuery(() =>
        db
          .select({
            weddingId: weddings.id,
            finalEventAt,
            createdAt,
            noEvents,
            kept,
            keptWeddings: sql<number>`sum(${kept}) over ()`.mapWith(Number),
          })
          .from(weddings)
          .leftJoin(events, eq(events.weddingId, weddings.id))
          .groupBy(weddings.id)
          .having(
            and(
              or(undated, lt(finalEventAt, cutoff)),
              or(sql`not ${noEvents}`, dueByCreation, sql`not ${creationReadable}`),
              holdsGuestData,
            ),
          )
          .orderBy(sql`${kept} asc`, sql`${createdAt} asc nulls first`, sql`${finalEventAt} asc`)
          .limit(MAX_WEDDINGS_PER_SWEEP)
          .all(),
      );
      const keptWeddings = rows[0]?.keptWeddings ?? 0;
      if (keptWeddings > 0) {
        yield* Effect.logWarning("guest-data retention sweep kept weddings it cannot date").pipe(
          Effect.annotateLogs({ weddings: keptWeddings }),
        );
      }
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
      const byCreation = new Set<string>();
      const withNoEvents = new Set<string>();
      for (const r of expired) {
        if (r.rule === "created") (r.noEvents ? withNoEvents : byCreation).add(r.weddingId);
      }

      if (weddingIds.length === MAX_WEDDINGS_PER_SWEEP) {
        yield* Effect.logInfo("guest-data retention sweep hit its per-run cap", {
          cap: MAX_WEDDINGS_PER_SWEEP,
        });
      }

      if (weddingIds.length === 0) {
        yield* Effect.sync(() => metricGuestDataSwept("ok", 0));
        yield* Effect.logInfo("guest-data retention sweep complete", { weddings: 0, deleted: 0 });
        return 0;
      }

      const ceilingAt = now.epochMilliseconds - GIFT_SUMMARY_HOLD_BACK_MS;
      const ceiling = cutoffDateString(Temporal.Instant.fromEpochMilliseconds(ceilingAt));
      const creationCeiling = creationCutoffSeconds(ceilingAt);
      const pastCeiling = expired.flatMap((r) =>
        (r.rule === "created" ? r.createdAt < creationCeiling : r.finalEventAt < ceiling)
          ? [r.weddingId]
          : [],
      );

      const counted = yield* countGiftSummaries(weddingIds, now, new Set(pastCeiling)).pipe(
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
      const deferred = counted?.deferred.size ?? 0;
      if (deferred > 0) {
        yield* Effect.logInfo("gift summaries deferred to the next run — listed-gift budget").pipe(
          Effect.annotateLogs({ weddings: deferred, budget: MAX_LISTED_GIFTS_PER_SWEEP }),
        );
      }

      const purge = (ids: readonly string[], toStore: ReadonlyMap<string, GiftSummary>) =>
        Effect.gen(function* () {
          const importRows = yield* dbQuery(() =>
            db
              .select({
                weddingId: imports.weddingId,
                eventsKey: imports.eventsR2Key,
                guestsKey: imports.guestsR2Key,
                beforeEventsKey: imports.beforeEventsR2Key,
                beforeGuestsKey: imports.beforeGuestsR2Key,
              })
              .from(imports)
              .where(inArray(imports.weddingId, jsonEachIn(ids)))
              .all(),
          );

          const GUESTS_DELETE_AT = 8;
          const result = yield* Effect.tryPromise({
            try: () => {
              const due = db.select({ id: weddings.id }).from(weddings).where(stillDue(ids, now));
              const households = db
                .select({ id: families.id })
                .from(families)
                .where(inArray(families.weddingId, due));
              const members = db
                .select({ id: guests.id })
                .from(guests)
                .where(inArray(guests.familyId, households));
              const itsEvents = db
                .select({ id: events.id })
                .from(events)
                .where(inArray(events.weddingId, due));
              return commitBatchResults(db, [
                db.delete(emailSuppressions).where(inArray(emailSuppressions.weddingId, due)),
                db
                  .delete(emailConfirmationAsks)
                  .where(inArray(emailConfirmationAsks.weddingId, due)),
                db.delete(guestCommsLog).where(inArray(guestCommsLog.weddingId, due)),
                db.delete(seatingAssignments).where(inArray(seatingAssignments.eventId, itsEvents)),
                db.delete(rsvpAnswers).where(inArray(rsvpAnswers.guestId, members)),
                db
                  .delete(rsvpHouseholdAnswers)
                  .where(inArray(rsvpHouseholdAnswers.familyId, households)),
                db.delete(rsvps).where(inArray(rsvps.guestId, members)),
                db.delete(guestEvents).where(inArray(guestEvents.guestId, members)),
                db.delete(guests).where(inArray(guests.familyId, households)),
                db.delete(families).where(inArray(families.weddingId, due)),
                db.delete(imports).where(inArray(imports.weddingId, due)),
                db.delete(removedHouseholds).where(inArray(removedHouseholds.weddingId, due)),
                ...(toStore.size > 0 ? storeGiftSummaries(db, toStore, now) : []),
                due,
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

          const taken = new Set((result.at(-1) as readonly { id: string }[]).map((r) => r.id));
          return {
            guestsDeleted: rowsChanged(result[GUESTS_DELETE_AT]),
            sheetKeys: importRows.flatMap((r) =>
              taken.has(r.weddingId)
                ? [r.eventsKey, r.guestsKey, r.beforeEventsKey, r.beforeGuestsKey]
                : [],
            ),
            ids: ids.filter((id) => taken.has(id)),
            stored: new Map([...toStore].filter(([id]) => taken.has(id))),
            lost: 0,
          };
        });

      const none = new Map<string, GiftSummary>();
      const firstIds =
        counted === null ? pastCeiling : weddingIds.filter((id) => !counted.deferred.has(id));
      const outcome =
        firstIds.length === 0
          ? { guestsDeleted: 0, sheetKeys: [], ids: [], stored: none, lost: 0 }
          : yield* purge(firstIds, summaries).pipe(
              Effect.map((done) => ({
                ...done,
                lost: counted === null ? done.ids.length : 0,
              })),
              Effect.catch((err) => {
                const pending = pastCeiling.filter((id) => summaries.has(id));
                return pending.length === 0
                  ? Effect.fail(err)
                  : purge(pastCeiling, none).pipe(
                      Effect.map((done) => ({
                        ...done,
                        lost: done.ids.filter((id) => summaries.has(id)).length,
                      })),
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
      const deletedByCreation = outcome.ids.filter((id) => byCreation.has(id)).length;
      if (deletedByCreation > 0) {
        yield* Effect.logWarning(
          "guest-data retention sweep deleted weddings it could not date, three years after they were created",
        ).pipe(Effect.annotateLogs({ weddings: deletedByCreation }));
      }
      const deletedWithNoEvents = outcome.ids.filter((id) => withNoEvents.has(id)).length;
      if (deletedWithNoEvents > 0) {
        yield* Effect.logInfo(
          "guest-data retention sweep deleted weddings that have no events, three years after their creation",
        ).pipe(Effect.annotateLogs({ weddings: deletedWithNoEvents }));
      }

      yield* reapR2Objects(buckets.sheets, "sheets", outcome.sheetKeys);

      const notices =
        notify && outcome.stored.size > 0
          ? yield* giftSummaryNotices(outcome.stored, retainedFromById)
          : [];
      if (notify && notices.length > 0) {
        yield* notify(notices).pipe(
          Effect.timeout("30 seconds"),
          Effect.catchCause((cause) =>
            Effect.logWarning("gift summary notices not delivered").pipe(
              // WARNING: log fixed strings here, never String(cause): a notifier's error can carry an organiser's email address.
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

interface SummaryDraft {
  claims: { reserved: number; purchased: number };
  contributions: { count: number; totals: GiftSummaryTotal[]; gifts: GiftSummaryGift[] };
  firstAt: number | null;
  lastAt: number | null;
}

const isoDay = (seconds: number): string => epochMillisecondsToIso(seconds * 1000).slice(0, 10);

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

function mergeGiftSummaries(stored: GiftSummary, fresh: GiftSummary): GiftSummary {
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
      totals: [...totals.keys()].toSorted().map((currency) => {
        const total = totals.get(currency) ?? { amountMinor: 0, count: undefined };
        return total.count === undefined
          ? { currency, amountMinor: total.amountMinor }
          : { currency, amountMinor: total.amountMinor, count: total.count };
      }),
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

function countGiftSummaries(
  weddingIds: readonly string[],
  now: Temporal.Instant,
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
    const giftCurrency = sql<string>`upper(${registryContributions.currency})`;

    const [claimRows, giftRows, storedRows] = yield* Effect.all(
      [
        dbQuery(() =>
          db
            .select({
              weddingId: registryClaims.weddingId,
              status: registryClaims.status,
              quantity: sql<number>`sum(max(${registryClaims.quantity}, 0))`.mapWith(Number),
              firstAt: sql<number>`min(${registryClaims.createdAt})`.mapWith(Number),
              lastAt: sql<number>`max(${registryClaims.createdAt})`.mapWith(Number),
            })
            .from(registryClaims)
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
              count: count(),
              amountMinor: sql<number>`sum(max(${registryContributions.amountMinor}, 0))`.mapWith(
                Number,
              ),
              firstAt: sql<number>`min(${registryContributions.createdAt})`.mapWith(Number),
              lastAt: sql<number>`max(${registryContributions.createdAt})`.mapWith(Number),
            })
            .from(registryContributions)
            .where(
              and(
                inArray(registryContributions.weddingId, jsonEachIn(ids)),
                eq(registryContributions.status, "succeeded"),
              ),
            )
            .groupBy(registryContributions.weddingId, giftCurrency)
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

    const freshCount = new Map<string, number>();
    for (const row of giftRows as Array<{ weddingId: string; count: number }>) {
      freshCount.set(row.weddingId, (freshCount.get(row.weddingId) ?? 0) + row.count);
    }
    const freshClaims = new Set(
      (claimRows as Array<{ weddingId: string }>).map((r) => r.weddingId),
    );
    const deferred = new Set<string>();
    const newListed = new Map<string, number>();
    let listed = 0;
    for (const weddingId of ids) {
      const fresh = freshCount.get(weddingId) ?? 0;
      if (fresh === 0 && !freshClaims.has(weddingId)) continue;
      const kept = Math.min(
        stored.get(weddingId)?.contributions.gifts.length ?? 0,
        GIFT_SUMMARY_MAX_LISTED,
      );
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

    const listIds = [...newListed.keys()];
    const shares = JSON.stringify([...newListed].map(([w, n]) => ({ w, n })));
    const numbered = db
      .select({
        weddingId: registryContributions.weddingId,
        amountMinor: sql<number>`max(${registryContributions.amountMinor}, 0)`
          .mapWith(Number)
          .as("listed_minor"),
        currency: giftCurrency.as("listed_currency"),
        createdAt: sql<number>`${registryContributions.createdAt}`.mapWith(Number).as("listed_at"),
        n: sql<number>`row_number() over (partition by ${registryContributions.weddingId} order by ${registryContributions.createdAt}, ${registryContributions.id})`
          .mapWith(Number)
          .as("listed_n"),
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
              .where(
                sql`${numbered.n} <= (select json_extract(value, '$.n') from json_each(${shares}) where json_extract(value, '$.w') = ${numbered.weddingId})`,
              )
              .orderBy(numbered.weddingId, sql`${numbered.n}`)
              .all(),
          );

    const summaries = new Map<string, SummaryDraft>();
    const sweptOn = utcDay(now);
    const blank = (): SummaryDraft => ({
      claims: { reserved: 0, purchased: 0 },
      contributions: { count: 0, totals: [], gifts: [] },
      firstAt: null,
      lastAt: null,
    });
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

function storeGiftSummaries(
  db: Db,
  summaries: ReadonlyMap<string, GiftSummary>,
  now: Temporal.Instant,
): BatchItem<"sqlite">[] {
  return packGiftSummaries(summaries).map(({ weddingIds, payload }) =>
    db
      .update(registrySettings)
      .set({
        giftSummaryJson: sql`(select json_extract(value, '$.summary') from json_each(${payload}) where json_extract(value, '$.weddingId') = ${outerColumn(registrySettings.weddingId)})`,
        giftSummaryAt: now,
        updatedAt: now,
      })
      .where(
        inArray(
          registrySettings.weddingId,
          db.select({ id: weddings.id }).from(weddings).where(stillDue(weddingIds, now)),
        ),
      ),
  );
}

function giftSummaryNotices(
  stored: ReadonlyMap<string, GiftSummary>,
  retainedFromById: ReadonlyMap<string, RetainedFrom>,
): Effect.Effect<readonly GiftSummaryNotice[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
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
    Effect.catchCause((cause) =>
      Effect.logError("gift summaries written, owners not read — none mailed").pipe(
        Effect.annotateLogs({ summaries: stored.size, reason: String(Cause.squash(cause)) }),
        Effect.andThen(Effect.sync(() => metricGiftSummaryUnmailed("owners_unread", stored.size))),
        Effect.as([] as readonly GiftSummaryNotice[]),
      ),
    ),
  );
}
