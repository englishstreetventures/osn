import { emailSuppressions, families, guestAccountLinks, guests, weddings } from "@cire/db";
import { GUEST_EMAIL_CONSENT } from "@cire/guest-email";
import { Temporal } from "@shared/temporal";
import { and, eq, isNotNull, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { commitBatchResults, type Db, DbService, dbQuery, outerColumn } from "../db";
import { isRsvpClosed } from "../lib/rsvp-deadline";
import { metricGuestEmailChanged } from "../metrics";
import type { MailDelivery, MemberEmail } from "../schemas/claim";
import {
  hashGuestEmail,
  holdsOwnOptOut,
  isLinkStop,
  leaveUnsubscribesStatement,
  NO_ADDRESS,
  optsOutSeat,
  seatHolds,
  storedAddressListed,
  suppressCurrentStatement,
  suppressReplacedStatement,
  undoOptOutStatement,
  unsubscribedSeat,
  unsubscribesSeat,
} from "./email-suppression";
import { resetAsksStatement } from "./guest-comms-log";
import {
  awaitMailStatement,
  countSaveStatement,
  dropOtherAddressStatement,
  dropWaitingStatement,
  keepWaitingStatement,
} from "./guest-mail-waiting";
import type { PromisedMail, SaveCounting } from "./saved-address-mail";

/**
 * The most opt-outs one seat may hold before it may give no new address.
 * Each removal of a different address adds a row, as does replacing an address
 * the hosts added, so without a cap one household session could grow the
 * wedding's suppression list without end. A guest reaches it only by
 * withdrawing this many different addresses, and at it may still give back one
 * they withdrew, which removes a row.
 */
export const MAX_OPT_OUTS_PER_SEAT = 10;

/** Why the seat cannot take an address. Each maps to one refusal. */
export type SeatRefusal = "not_a_guest" | "member_step_off" | "member_required" | "member_changed";

export class GuestEmailSeatRefused extends Data.TaggedError("GuestEmailSeatRefused")<{
  readonly reason: SeatRefusal;
}> {}

class GuestEmailTooManyChanges extends Data.TaggedError("GuestEmailTooManyChanges") {}

class GuestEmailWriteError extends Data.TaggedError("GuestEmailWriteError")<{
  readonly cause: unknown;
}> {}

interface SeatRequest {
  readonly familyId: string;
  readonly sessionMember: string | null;
  readonly bodyMember: string;
  readonly memberStepOff: Promise<ReadonlySet<string>>;
  readonly countOptOuts?: boolean;
}

/** The chosen member's seat, resolved once per request. */
interface Seat {
  readonly guestId: string;
  readonly weddingId: string;
  readonly email: string | null;
  /** The wedding's RSVP deadline has passed: the seat takes no new address. */
  readonly rsvpClosed: boolean;
}

/** A seat about to take an address: its opt-outs counted up to the cap. */
interface CountedSeat extends Seat {
  /** Its household, whose saves of a day are counted. */
  readonly familyId: string;
  /**
   * How many opt-outs this seat has made, counted no further than
   * {@link MAX_OPT_OUTS_PER_SEAT}: the save asks only whether it is there.
   */
  readonly optOuts: number;
}

/** A member's own address, if they have one, and where their wedding emails go when not simply there. */
export interface MemberMail {
  readonly email?: MemberEmail;
  readonly delivery?: MailDelivery;
}

/** What a save answers: the member's mail, and the email it made, if it made one. */
export interface SavedAddress extends MemberMail {
  readonly promised?: PromisedMail;
}

const SET_WRITE_INDEX = 3;
const REMOVE_WRITE_INDEX = 2;

const seatGone = () => Effect.fail(new GuestEmailSeatRefused({ reason: "member_required" }));

const stopper = alias(guests, "stopper");

const madeInHousehold = (why: SQL) =>
  storedAddressListed(
    sql`${why} and exists (select 1 from ${guests} as ${sql.identifier("stopper")} where ${stopper.id} = ${emailSuppressions.guestId} and ${stopper.familyId} = ${outerColumn(guests.familyId)})`,
  );

const optedOutInHousehold = madeInHousehold(optsOutSeat);

const unsubscribedInHousehold = unsubscribedSeat(madeInHousehold(unsubscribesSeat));

/**
 * The columns {@link memberMailFrom} reads, for a query over `guests` joined
 * to `families` and left-joined to `guest_account_links`. Anyone holding the
 * household's code reads the result, so it tells only what that household may
 * know:
 *
 * - A seat counts as mailed at its account when its link was made with the
 *   account-email notice, whether or not the account's address is held and
 *   whether or not its emails are stopped.
 * - Its own address counts as unsubscribed when that was done from an email to
 *   someone in the household or to their linked account, and so does a seat whose
 *   address an unsubscribe took away. It counts as stopped when someone in the
 *   household removed or corrected it. What another household did is not told: a
 *   member may save any address, so the answer would say who else had stopped theirs.
 */
export const memberMailColumns = {
  email: guests.email,
  emailSource: guests.emailSource,
  delivery:
    sql<MailDelivery | null>`case when ${guestAccountLinks.emailNoticeVersion} is not null then ${"account"} when ${optedOutInHousehold} then ${"stopped"} when ${unsubscribedInHousehold} then ${"unsubscribed"} end`.as(
      "delivery",
    ),
};

interface MemberMailRow {
  readonly email: string | null;
  readonly emailSource: MemberEmail["source"] | null;
  readonly delivery: MailDelivery | null;
}

const memberMailQuery = (db: Db, member: SQL | undefined) =>
  db
    .select(memberMailColumns)
    .from(guests)
    .innerJoin(families, eq(families.id, guests.familyId))
    .leftJoin(guestAccountLinks, eq(guestAccountLinks.guestId, guests.id))
    .where(member);

/** A {@link memberMailColumns} row as the household's API answers it. */
export function memberMailFrom(row: MemberMailRow | undefined): MemberMail {
  if (!row) return {};
  return {
    email:
      row.email !== null && row.emailSource !== null
        ? { address: row.email, source: row.emailSource }
        : undefined,
    delivery: row.delivery ?? undefined,
  };
}

function resolveSeat(
  request: SeatRequest & { readonly countOptOuts: true },
): Effect.Effect<CountedSeat, GuestEmailSeatRefused, DbService>;
function resolveSeat(request: SeatRequest): Effect.Effect<Seat, GuestEmailSeatRefused, DbService>;
function resolveSeat(
  request: SeatRequest,
): Effect.Effect<Seat | CountedSeat, GuestEmailSeatRefused, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const refuse = (reason: SeatRefusal) => Effect.fail(new GuestEmailSeatRefused({ reason }));
    const member = request.sessionMember ?? "";
    const [row] = yield* dbQuery(() =>
      db
        .select({
          kind: families.kind,
          weddingId: families.weddingId,
          guestId: guests.id,
          email: guests.email,
          rsvpDeadline: weddings.rsvpDeadline,
          rsvpDeadlineTimezone: weddings.rsvpDeadlineTimezone,
          optOuts:
            request.countOptOuts === true
              ? sql<number>`(select count(*) from (select 1 from ${emailSuppressions} where ${emailSuppressions.guestId} = ${member} and not ${isLinkStop} limit ${MAX_OPT_OUTS_PER_SEAT}))`.mapWith(
                  Number,
                )
              : sql<null>`null`,
        })
        .from(families)
        .innerJoin(weddings, eq(weddings.id, families.weddingId))
        .leftJoin(
          guests,
          and(
            eq(guests.familyId, families.id),
            eq(guests.id, member),
            sql`${guests.plusOneOfGuestId} IS NULL`,
          ),
        )
        .where(eq(families.id, request.familyId))
        .all(),
    );
    const memberStepOff = yield* Effect.promise(() => request.memberStepOff);
    if (!row || row.kind !== "guest") return yield* refuse("not_a_guest");
    if (memberStepOff.has(row.weddingId)) return yield* refuse("member_step_off");
    if (request.sessionMember === null || row.guestId === null) {
      return yield* refuse("member_required");
    }
    if (request.bodyMember !== request.sessionMember) return yield* refuse("member_changed");
    const seat: Seat = {
      guestId: row.guestId,
      weddingId: row.weddingId,
      email: row.email,
      rsvpClosed: isRsvpClosed(row.rsvpDeadline, row.rsvpDeadlineTimezone, Temporal.Now.instant()),
    };
    return request.countOptOuts === true
      ? { ...seat, familyId: request.familyId, optOuts: row.optOuts ?? 0 }
      : seat;
  });
}

export const guestEmailService = {
  resolveSeat,

  /**
   * Whether `address` (already normalised) is no new one to this seat: it holds
   * it, removed it itself, or had it until an unsubscribe took it away. After
   * the RSVP deadline a save of one is the only save allowed: without it a
   * removal made then, by anyone holding the household code, could never be
   * undone, and an unsubscribed address could not be asked to confirm again.
   */
  isOwnAddress(seat: Seat, address: string): Effect.Effect<boolean, never, DbService> {
    return Effect.gen(function* () {
      if (seat.email === address) return true;
      const emailHash = yield* Effect.promise(() => hashGuestEmail(seat.weddingId, address));
      return yield* holdsOwnOptOut({
        weddingId: seat.weddingId,
        emailHash,
        guestId: seat.guestId,
      });
    });
  },

  /** {@link MemberMail} of one household member; empty for a guest outside
   *  `familyId`. One read. */
  memberMail(familyId: string, guestId: string): Effect.Effect<MemberMail, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        memberMailQuery(db, and(eq(guests.id, guestId), eq(guests.familyId, familyId))).all(),
      );
      return memberMailFrom(row);
    });
  },

  /**
   * Store `address` (already normalised and valid) as the seat's own, under
   * the guest's consent, in one batch: record an address the hosts added that
   * this one replaces as the seat's opt-out (`guest_corrected`), write the
   * address, and undo the opt-out this seat, or a guest since deleted, made for
   * the same address ({@link undoOptOutStatement}). Another guest's opt-out
   * stays, and so does an unsubscribe, whoever made it: the next send asks the
   * mailbox to confirm. Once the seat holds {@link MAX_OPT_OUTS_PER_SEAT}
   * opt-outs it may give back only an address it withdrew itself, which takes
   * one away. Answers with what the seat's mail
   * is once the batch has run, read inside it; a seat removed since it was
   * read is refused as {@link resolveSeat} refuses one it cannot find.
   *
   * With `counting`, the save counts for its household's day and, within that,
   * makes the email that says so ({@link awaitMailStatement}): `promised`, for the
   * caller to send once it has answered. An email that already waits for the
   * seat stays for the same address and goes for another, and one that went to
   * the seat's linked account and nobody answered stays whatever the address.
   */
  setOwn(
    seat: CountedSeat,
    address: string,
    {
      counting,
      now = Temporal.Now.instant(),
    }: { readonly counting?: SaveCounting; readonly now?: Temporal.Instant } = {},
  ): Effect.Effect<
    SavedAddress,
    GuestEmailSeatRefused | GuestEmailTooManyChanges | GuestEmailWriteError,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const emailHash = yield* Effect.promise(() => hashGuestEmail(seat.weddingId, address));
      if (seat.optOuts >= MAX_OPT_OUTS_PER_SEAT) {
        const givesOwnBack = yield* holdsOwnOptOut({
          weddingId: seat.weddingId,
          emailHash,
          guestId: seat.guestId,
        });
        if (!givesOwnBack) return yield* Effect.fail(new GuestEmailTooManyChanges());
      }
      const { guestId, familyId, weddingId } = seat;
      const sendId = crypto.randomUUID();
      const tag = counting && (yield* Effect.promise(() => counting.tag(address)));
      const mailed =
        tag === undefined
          ? []
          : [
              countSaveStatement(db, { guestId, familyId, tag, now }),
              awaitMailStatement(
                db,
                { guestId, familyId, tag, now },
                sendId,
                unsubscribedInHousehold,
              ),
            ];
      const results = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            leaveUnsubscribesStatement(db, {
              weddingId: seat.weddingId,
              guestId: seat.guestId,
              keeping: emailHash,
            }),
            suppressReplacedStatement(db, {
              weddingId: seat.weddingId,
              guestId: seat.guestId,
              replacementHash: emailHash,
              now,
            }),
            dropOtherAddressStatement(db, guestId, address),
            db
              .update(guests)
              .set({
                email: address,
                emailHash,
                emailSource: "guest",
                emailConsentAt: now,
                emailConsentVersion: GUEST_EMAIL_CONSENT.version,
                emailAttestedByOsnProfileId: null,
                updatedAt: now,
              })
              .where(eq(guests.id, seat.guestId))
              .returning({ id: guests.id }),
            undoOptOutStatement(db, {
              weddingId: seat.weddingId,
              emailHash,
              guestId: seat.guestId,
            }),
            resetAsksStatement(
              db,
              { weddingId: seat.weddingId, emailHash },
              seatHolds({ guestId: seat.guestId, emailHash }),
            ),
            keepWaitingStatement(db, guestId, now),
            ...mailed,
            memberMailQuery(db, eq(guests.id, seat.guestId)),
          ]),
        catch: (cause) => new GuestEmailWriteError({ cause }),
      });
      if ((results[SET_WRITE_INDEX] as readonly unknown[]).length === 0) return yield* seatGone();
      metricGuestEmailChanged("guest", "set");
      const [row] = results.at(-1) as MemberMailRow[];
      const mail = memberMailFrom(row);
      const awaits = mailed.length > 0 && (results.at(-2) as unknown[]).length > 0;
      return awaits ? { ...mail, promised: { guestId, weddingId, savedAt: now, sendId } } : mail;
    }).pipe(Effect.withSpan("cire.guest_email.set"));
  },

  /**
   * Remove the seat's address and record its opt-out, in one batch. Removing
   * an address the hosts attested stops mail to it for the wedding; removing
   * one the guest gave themselves binds this seat alone, so typing an address
   * and removing it cannot block it for another seat, while the hosts putting
   * it back on this seat are warned. An unsubscribe of the address stays beside
   * it. The opt-out is decided on, and takes, the
   * address the row holds when the batch runs, so an organiser's change that
   * lands between the seat read and the batch is the one recorded and cleared, and
   * an unsubscribe that lands there leaves nothing to record.
   * Removing from a seat with no address changes nothing and is not counted,
   * and a seat removed since it was read is refused as {@link resolveSeat}
   * refuses one it cannot find.
   */
  removeOwn(
    seat: Seat,
  ): Effect.Effect<void, GuestEmailSeatRefused | GuestEmailWriteError, DbService> {
    return Effect.gen(function* () {
      if (seat.email === null) return;
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const results = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            leaveUnsubscribesStatement(
              db,
              { weddingId: seat.weddingId, guestId: seat.guestId },
              isNotNull(guests.emailHash),
            ),
            suppressCurrentStatement(db, {
              weddingId: seat.weddingId,
              guestId: seat.guestId,
              now,
            }),
            db
              .update(guests)
              .set({ ...NO_ADDRESS, updatedAt: now })
              .where(and(eq(guests.id, seat.guestId), isNotNull(guests.email)))
              .returning({ id: guests.id }),
            dropWaitingStatement(db, seat.guestId),
          ]),
        catch: (cause) => new GuestEmailWriteError({ cause }),
      });
      if ((results[REMOVE_WRITE_INDEX] as readonly unknown[]).length === 0) {
        const [left] = yield* dbQuery(() =>
          db.select({ id: guests.id }).from(guests).where(eq(guests.id, seat.guestId)).all(),
        );
        return yield* left ? Effect.void : seatGone();
      }
      metricGuestEmailChanged("guest", "cleared");
    }).pipe(Effect.withSpan("cire.guest_email.clear"));
  },
};
