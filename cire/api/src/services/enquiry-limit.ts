import { vendorEnquiries, vendorEnquirySends } from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import type { Temporal } from "@shared/temporal";
import { and, eq, getTableColumns, gt, isNull, lte, or, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { bound, type Db, DbService, dbQuery, outerColumn } from "../db";
import { type EnquiryRefusedReason, metricEnquiryRefused } from "../metrics";

/** New enquiries a wedding may open in any 24 hours. */
export const ENQUIRIES_PER_DAY = 20;

const WINDOW = { hours: 24 } as const;

const windowStart = (now: Temporal.Instant): Temporal.Instant => now.subtract(WINDOW);

/**
 * A new enquiry that may not open yet. `limit`: the wedding opened
 * {@link ENQUIRIES_PER_DAY} in the last 24 hours, 429 `enquiry_limit`.
 * `recent`: it wrote to this listing in the last 24 hours, or the listing was
 * emailed for it, 409 `enquired_recently`. The same enquiry may open at
 * `nextAt`.
 */
export class EnquiryRefused extends Data.TaggedError("EnquiryRefused")<{
  readonly reason: EnquiryRefusedReason;
  readonly nextAt: Temporal.Instant;
}> {}

/** What each refusal is called in the route's answer and on the span. */
export const REFUSED_AS = {
  limit: "enquiry_limit",
  recent: "enquired_recently",
} as const satisfies Record<EnquiryRefusedReason, string>;

const twentiethNewest = (
  weddingId: string,
  since: Temporal.Instant,
): SQL<Temporal.Instant | null> =>
  sql`(SELECT ${vendorEnquirySends.openedAt} FROM ${vendorEnquirySends} WHERE ${vendorEnquirySends.weddingId} = ${weddingId} AND ${gt(vendorEnquirySends.openedAt, since)} ORDER BY ${vendorEnquirySends.openedAt} DESC LIMIT 1 OFFSET ${ENQUIRIES_PER_DAY - 1})`.mapWith(
    vendorEnquirySends.openedAt,
  );

const lastToListing = (
  weddingId: string,
  directoryVendorId: string,
  since: Temporal.Instant,
): SQL<Temporal.Instant | null> =>
  sql`(SELECT max(${vendorEnquirySends.openedAt}, coalesce(${vendorEnquirySends.emailAt}, ${vendorEnquirySends.openedAt})) FROM ${vendorEnquirySends} WHERE ${vendorEnquirySends.weddingId} = ${weddingId} AND ${vendorEnquirySends.directoryVendorId} = ${directoryVendorId} AND (${gt(vendorEnquirySends.openedAt, since)} OR ${gt(vendorEnquirySends.emailAt, since)}))`.mapWith(
    vendorEnquirySends.openedAt,
  );

/**
 * {@link checkEnquiryLimit} as a value: the refusal a new enquiry would get at
 * `now`, or null when it may open.
 */
export const enquiryRefusal = (
  weddingId: string,
  directoryVendorId: string,
  now: Temporal.Instant,
): Effect.Effect<EnquiryRefused | null, never, DbService> =>
  checkEnquiryLimit(weddingId, directoryVendorId, now).pipe(
    Effect.as(null),
    Effect.catchTag("EnquiryRefused", (refused) => Effect.succeed(refused)),
  );

/**
 * Whether the wedding may open an enquiry to the listing at `now`. Writes
 * nothing: {@link openingStatements} holds the same two facts, for an opening
 * that lands between this read and its write.
 */
export const checkEnquiryLimit = (
  weddingId: string,
  directoryVendorId: string,
  now: Temporal.Instant,
): Effect.Effect<void, EnquiryRefused, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const since = windowStart(now);
    const [facts] = yield* dbQuery(() =>
      db
        .select({
          twentieth: twentiethNewest(weddingId, since),
          last: lastToListing(weddingId, directoryVendorId, since),
        })
        .from(sql`(select 1)`)
        .all(),
    );
    const limit = facts?.twentieth ?? null;
    const recent = facts?.last ?? null;
    const [reason, held] =
      recent && (!limit || recent.epochMilliseconds > limit.epochMilliseconds)
        ? (["recent", recent] as const)
        : (["limit", limit] as const);
    if (held) yield* Effect.fail(new EnquiryRefused({ reason, nextAt: held.add(WINDOW) }));
  });

/** Counts a refusal and names it on the current span, then fails with it. */
export const refuseEnquiry = (refused: EnquiryRefused): Effect.Effect<never, EnquiryRefused> =>
  Effect.gen(function* () {
    yield* Effect.annotateCurrentSpan("refused", REFUSED_AS[refused.reason]);
    yield* Effect.sync(() => metricEnquiryRefused(refused.reason));
    return yield* Effect.fail(refused);
  });

const sendKey = [vendorEnquirySends.weddingId, vendorEnquirySends.directoryVendorId];

/**
 * The batch that opens an enquiry, in order: the wedding's records that limit
 * nothing any more go; `row` is stored if the wedding may open it at its
 * `createdAt` and has no enquiry to the listing, answering its id; and an
 * enquiry stored is recorded. `emails` says that the open emails the listing
 * whatever Zap does, so the record holds the next email back too.
 */
export const openingStatements = (
  db: Db,
  row: typeof vendorEnquiries.$inferSelect,
  emails: boolean,
) => {
  const since = windowStart(row.createdAt);
  const values = Object.entries(getTableColumns(vendorEnquiries)).map(
    ([key, column]) => sql`${sql.param(row[key as keyof typeof row], column)}`,
  );
  const mayOpen = and(
    isNull(twentiethNewest(row.weddingId, since)),
    isNull(lastToListing(row.weddingId, row.directoryVendorId, since)),
  );
  return [
    db
      .delete(vendorEnquirySends)
      .where(
        and(
          eq(vendorEnquirySends.weddingId, row.weddingId),
          lte(vendorEnquirySends.openedAt, since),
          or(isNull(vendorEnquirySends.emailAt), lte(vendorEnquirySends.emailAt, since)),
        ),
      ),
    db
      .insert(vendorEnquiries)
      .select(sql`SELECT ${sql.join(values, sql`, `)} WHERE ${mayOpen}`)
      .onConflictDoNothing({
        target: [vendorEnquiries.weddingId, vendorEnquiries.directoryVendorId],
      })
      .returning({ id: vendorEnquiries.id }),
    db
      .insert(vendorEnquirySends)
      .select(
        db
          .select({
            weddingId: vendorEnquiries.weddingId,
            directoryVendorId: vendorEnquiries.directoryVendorId,
            openedAt: vendorEnquiries.createdAt,
            emailAt: emails ? vendorEnquiries.createdAt : bound(null, vendorEnquirySends.emailAt),
          })
          .from(vendorEnquiries)
          .where(eq(vendorEnquiries.id, row.id)),
      )
      .onConflictDoUpdate({
        target: sendKey,
        set: { openedAt: sql`excluded.opened_at`, emailAt: sql`excluded.email_at` },
      }),
  ] as const;
};

/**
 * The record that each of `enquiries`, a condition on `vendor_enquiries`, is
 * being emailed about at `now`. It goes in the batch whose write lets the
 * email go, and names only the rows that write took. An enquiry with no record
 * gets one from its own `createdAt`, so a late email is never a new enquiry.
 */
export const lateEmailRecord = (db: Db, enquiries: SQL, now: Temporal.Instant) =>
  db
    .insert(vendorEnquirySends)
    .select(
      db
        .select({
          weddingId: vendorEnquiries.weddingId,
          directoryVendorId: vendorEnquiries.directoryVendorId,
          openedAt: vendorEnquiries.createdAt,
          emailAt: bound(now, vendorEnquirySends.emailAt),
        })
        .from(vendorEnquiries)
        .where(enquiries),
    )
    .onConflictDoUpdate({ target: sendKey, set: { emailAt: sql`excluded.email_at` } });

const recordOfEnquiry = (listingId: SQLiteColumn): SQL =>
  sql`${vendorEnquirySends.weddingId} = ${outerColumn(vendorEnquiries.weddingId)} AND ${vendorEnquirySends.directoryVendorId} = ${outerColumn(listingId)}`;

/** When the listing of the `vendor_enquiries` row around it was last emailed for that wedding. */
export const lastEmailAt: SQL<Temporal.Instant | null> =
  sql`(SELECT ${vendorEnquirySends.emailAt} FROM ${vendorEnquirySends} WHERE ${recordOfEnquiry(vendorEnquiries.directoryVendorId)})`.mapWith(
    vendorEnquirySends.emailAt,
  );

/**
 * That the listing of the `vendor_enquiries` row around it may be emailed at
 * `now`: it was not emailed for that wedding in the 24 hours before. A read
 * that joins the listing and drops some passes that table's own `id`, so that
 * SQLite looks up the record only for a listing it keeps.
 */
export const mayEmail = (
  now: Temporal.Instant,
  listingId: SQLiteColumn = vendorEnquiries.directoryVendorId,
): SQL =>
  sql`NOT EXISTS (SELECT 1 FROM ${vendorEnquirySends} WHERE ${recordOfEnquiry(listingId)} AND ${gt(vendorEnquirySends.emailAt, windowStart(now))})`;

/** {@link mayEmail} for an enquiry already read, whose listing was last emailed at `emailAt`. */
export const mayEmailAfter = (emailAt: Temporal.Instant | null, now: Temporal.Instant): boolean =>
  emailAt === null || emailAt.epochMilliseconds <= windowStart(now).epochMilliseconds;

/** One email that set out: the enquiry it was about, and the instant its record holds. */
export interface RecordedEmail {
  readonly enquiryId: string;
  readonly emailAt: Temporal.Instant;
}

/**
 * Lets go of the emails the mail service refused, so each listing may be
 * emailed again: its record's time goes, where it is still that email's own.
 * One statement for all of them, and none for none. A failure is logged and
 * holds those listings' next email back for 24 hours.
 */
export const releaseRefused = (
  refused: readonly RecordedEmail[],
): Effect.Effect<void, never, DbService> =>
  Effect.gen(function* () {
    if (refused.length === 0) return;
    const db = yield* DbService;
    const pairs = JSON.stringify(
      refused.map(({ enquiryId, emailAt }) => [enquiryId, toEpochSeconds(emailAt)]),
    );
    yield* dbQuery(() =>
      db
        .update(vendorEnquirySends)
        .set({ emailAt: null })
        .where(
          sql`(${vendorEnquirySends.weddingId}, ${vendorEnquirySends.directoryVendorId}, ${vendorEnquirySends.emailAt}) IN (SELECT ${vendorEnquiries.weddingId}, ${vendorEnquiries.directoryVendorId}, json_extract(value, '$[1]') FROM json_each(${pairs}) JOIN ${vendorEnquiries} ON ${vendorEnquiries.id} = json_extract(value, '$[0]'))`,
        )
        .run(),
    );
  }).pipe(
    Effect.catchDefect((cause) =>
      Effect.logError("[enquiries] a refused email still holds its listing's next one back", {
        emails: refused.length,
        reason: String(cause),
      }),
    ),
  );
