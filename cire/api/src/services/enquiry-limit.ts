import { directoryVendors, vendorEnquiries, vendorEnquirySends, weddingHosts } from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import type { Temporal } from "@shared/temporal";
import {
  and,
  eq,
  exists,
  getTableColumns,
  gt,
  isNotNull,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias, type SQLiteColumn } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { bound, type Db, DbService, dbQuery, outerColumn } from "../db";
import { type EnquiryRefusedReason, metricEnquiryRefused } from "../metrics";

/** New enquiries a wedding may open in any 24 hours. */
export const ENQUIRIES_PER_DAY = 20;

/** New enquiries that the weddings one person made may open between them in any 24 hours. */
export const SENDER_ENQUIRIES_PER_DAY = 40;

const WINDOW = { hours: 24 } as const;

const windowStart = (now: Temporal.Instant): Temporal.Instant => now.subtract(WINDOW);

/**
 * A new enquiry that may not open yet; the same one may open at `nextAt`.
 *
 * - `limit`: the wedding opened {@link ENQUIRIES_PER_DAY} in the last 24 hours.
 * - `sender_limit`: the weddings its sender made opened
 *   {@link SENDER_ENQUIRIES_PER_DAY} between them in that time.
 * - `recent`: the wedding wrote to this listing in the last 24 hours, or the
 *   listing was emailed for it.
 * - `sender_recent`: the same of any wedding its sender made.
 *
 * The two of the sender hold only an enquiry sent from a wedding its sender
 * made and still has a seat on, at any role.
 */
export class EnquiryRefused extends Data.TaggedError("EnquiryRefused")<{
  readonly reason: EnquiryRefusedReason;
  readonly nextAt: Temporal.Instant;
}> {}

/** Each refusal as the route's answer and the span give it. One that carries a `limit` is a 429, any other a 409. */
export const REFUSED_AS = {
  limit: { error: "enquiry_limit", scope: "wedding", limit: ENQUIRIES_PER_DAY },
  sender_limit: { error: "enquiry_limit", scope: "sender", limit: SENDER_ENQUIRIES_PER_DAY },
  recent: { error: "enquired_recently", scope: "wedding", limit: null },
  sender_recent: { error: "enquired_recently", scope: "sender", limit: null },
} as const satisfies Record<
  EnquiryRefusedReason,
  { error: string; scope: "wedding" | "sender"; limit: number | null }
>;

/** What a limit asks of a new enquiry: who sends it, from which wedding, to which listing. */
export type NewEnquiry = Pick<
  typeof vendorEnquiries.$inferSelect,
  "weddingId" | "directoryVendorId" | "createdBy"
>;

const made = alias(weddingHosts, "made");
const makerSeat = alias(weddingHosts, "maker_seat");

const madeBy = (
  seat: Record<"osnProfileId" | "addedByOsnProfileId", SQLiteColumn>,
  sender: SQL,
): SQL => sql`${seat.osnProfileId} = ${sender} AND ${seat.addedByOsnProfileId} = ${sender}`;

const senderMadeWedding = (weddingId: SQL, sender: SQL): SQL =>
  sql`EXISTS (SELECT 1 FROM ${weddingHosts} AS ${sql.identifier("maker_seat")} WHERE ${makerSeat.weddingId} = ${weddingId} AND ${madeBy(makerSeat, sender)})`;

const madeWeddings = (weddingId: SQL, sender: SQL): SQL =>
  sql`SELECT ${made.weddingId} FROM ${weddingHosts} AS ${sql.identifier("made")} WHERE ${madeBy(made, sender)} AND ${senderMadeWedding(weddingId, sender)}`;

const nthNewest = (weddingIds: SQL, nth: number, since: Temporal.Instant) =>
  sql`(SELECT ${vendorEnquirySends.openedAt} FROM ${vendorEnquirySends} WHERE ${vendorEnquirySends.weddingId} IN (${weddingIds}) AND ${gt(vendorEnquirySends.openedAt, since)} ORDER BY ${vendorEnquirySends.openedAt} DESC LIMIT 1 OFFSET ${nth - 1})`.mapWith(
    vendorEnquirySends.openedAt,
  ) as SQL<Temporal.Instant | null>;

const lastToListing = (weddingIds: SQL, directoryVendorId: string, since: Temporal.Instant) =>
  sql`(SELECT max(max(${vendorEnquirySends.openedAt}, coalesce(${vendorEnquirySends.emailAt}, ${vendorEnquirySends.openedAt}))) FROM ${vendorEnquirySends} WHERE ${vendorEnquirySends.weddingId} IN (${weddingIds}) AND ${vendorEnquirySends.directoryVendorId} = ${directoryVendorId} AND (${gt(vendorEnquirySends.openedAt, since)} OR ${gt(vendorEnquirySends.emailAt, since)}))`.mapWith(
    vendorEnquirySends.openedAt,
  ) as SQL<Temporal.Instant | null>;

const holdsBack = (
  { weddingId, directoryVendorId, createdBy }: NewEnquiry,
  since: Temporal.Instant,
) => {
  const itself = sql`${weddingId}`;
  const reach = madeWeddings(itself, sql`${createdBy}`);
  return {
    limit: nthNewest(itself, ENQUIRIES_PER_DAY, since),
    sender_limit: nthNewest(reach, SENDER_ENQUIRIES_PER_DAY, since),
    recent: lastToListing(itself, directoryVendorId, since),
    sender_recent: lastToListing(reach, directoryVendorId, since),
  } satisfies Record<EnquiryRefusedReason, SQL<Temporal.Instant | null>>;
};

const REASONS = ["limit", "sender_limit", "recent", "sender_recent"] as const;

/**
 * {@link checkEnquiryLimit} as a value: the refusal a new enquiry would get at
 * `now`, or null when it may open.
 */
export const enquiryRefusal = (
  enquiry: NewEnquiry,
  now: Temporal.Instant,
): Effect.Effect<EnquiryRefused | null, never, DbService> =>
  checkEnquiryLimit(enquiry, now).pipe(
    Effect.as(null),
    Effect.catchTag("EnquiryRefused", (refused) => Effect.succeed(refused)),
  );

/**
 * Whether `enquiry` may open at `now`. The fact that frees up last names the
 * refusal and its `nextAt`; of two in the same second, the first in the order
 * {@link EnquiryRefused} lists them. Writes nothing: {@link openingStatements}
 * holds the same facts, for an opening that lands between this read and its
 * write.
 */
export const checkEnquiryLimit = (
  enquiry: NewEnquiry,
  now: Temporal.Instant,
): Effect.Effect<void, EnquiryRefused, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const [facts] = yield* dbQuery(() =>
      db
        .select(holdsBack(enquiry, windowStart(now)))
        .from(sql`(select 1)`)
        .all(),
    );
    let last: { reason: EnquiryRefusedReason; held: Temporal.Instant } | null = null;
    for (const reason of REASONS) {
      const held = facts?.[reason] ?? null;
      if (held && (!last || held.epochMilliseconds > last.held.epochMilliseconds)) {
        last = { reason, held };
      }
    }
    if (last) {
      yield* Effect.fail(
        new EnquiryRefused({ reason: last.reason, nextAt: last.held.add(WINDOW) }),
      );
    }
  });

/** Counts a refusal and names it on the current span, then fails with it. */
export const refuseEnquiry = (refused: EnquiryRefused): Effect.Effect<never, EnquiryRefused> =>
  Effect.gen(function* () {
    const { error, scope } = REFUSED_AS[refused.reason];
    yield* Effect.annotateCurrentSpan("refused", error);
    yield* Effect.annotateCurrentSpan("refused_scope", scope);
    yield* Effect.sync(() => metricEnquiryRefused(refused.reason));
    return yield* Effect.fail(refused);
  });

const sendKey = [vendorEnquirySends.weddingId, vendorEnquirySends.directoryVendorId];

/**
 * The batch that opens an enquiry, in order: the wedding's records that limit
 * nothing any more go; `row` is stored if {@link checkEnquiryLimit} lets it
 * open at its `createdAt`, its listing is still there and the wedding has no
 * enquiry to it, answering its id; and an enquiry stored is recorded. `emails`
 * says that the open emails the listing whatever Zap does, so the record holds
 * the next email back too.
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
    ...Object.values(holdsBack(row, since)).map((fact) => isNull(fact)),
    exists(
      db
        .select({ one: sql`1` })
        .from(directoryVendors)
        .where(eq(directoryVendors.id, row.directoryVendorId)),
    ),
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

const itsWedding = outerColumn(vendorEnquiries.weddingId);
const itsSender = outerColumn(vendorEnquiries.createdBy);

/** Whether the sender of the `vendor_enquiries` row around it made its wedding and still has a seat on it. */
export const senderMade: SQL<boolean> = senderMadeWedding(itsWedding, itsSender).mapWith(Boolean);

const recordsForSender = (listingId: SQLiteColumn): SQL =>
  sql`${vendorEnquirySends.weddingId} IN (SELECT ${itsWedding} UNION ALL ${madeWeddings(itsWedding, itsSender)}) AND ${vendorEnquirySends.directoryVendorId} = ${outerColumn(listingId)}`;

const lastEmailIn = (records: SQL): SQL<Temporal.Instant | null> =>
  sql`(SELECT max(${vendorEnquirySends.emailAt}) FROM ${vendorEnquirySends} WHERE ${records})`.mapWith(
    vendorEnquirySends.emailAt,
  ) as SQL<Temporal.Instant | null>;

/**
 * When the listing of the `vendor_enquiries` row around it was last emailed
 * for that wedding, or, where its sender made the wedding, for any they made.
 */
export const lastEmailAt = lastEmailIn(recordsForSender(vendorEnquiries.directoryVendorId));

/** When the listing of the `vendor_enquiries` row around it was last emailed for that wedding alone. */
export const weddingEmailAt = lastEmailIn(
  sql`${vendorEnquirySends.weddingId} = ${itsWedding} AND ${vendorEnquirySends.directoryVendorId} = ${outerColumn(vendorEnquiries.directoryVendorId)}`,
);

/**
 * That the listing of the `vendor_enquiries` row around it may be emailed at
 * `now`: {@link lastEmailAt} is not in the 24 hours before. A read that joins
 * the listing and drops some passes that table's own `id`, so that SQLite looks
 * up the records only for a listing it keeps.
 */
export const mayEmail = (
  now: Temporal.Instant,
  listingId: SQLiteColumn = vendorEnquiries.directoryVendorId,
): SQL =>
  sql`NOT EXISTS (SELECT 1 FROM ${vendorEnquirySends} WHERE ${recordsForSender(listingId)} AND ${gt(vendorEnquirySends.emailAt, windowStart(now))})`;

/** That a chat may open for the `vendor_enquiries` row around it: its vendor has its email already, or {@link mayEmail}. */
export const mayDeliver = (now: Temporal.Instant, listingId?: SQLiteColumn): SQL =>
  sql`(${isNotNull(vendorEnquiries.emailedAt)} OR ${mayEmail(now, listingId)})`;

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
