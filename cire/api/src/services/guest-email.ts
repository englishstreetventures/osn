import { emailSuppressions, families, guestAccountLinks, guests, weddings } from "@cire/db";
import { GUEST_EMAIL_CONSENT, guestMailbox } from "@cire/guest-email";
import { and, eq, ne, notExists, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { commitBatch, commitBatchResults, type Db, DbService, dbQuery, outerColumn } from "../db";
import { isRsvpClosed } from "../lib/rsvp-deadline";
import { metricGuestEmailChanged } from "../metrics";
import type { MailDelivery, MemberEmail } from "../schemas/claim";
import {
  hashGuestEmail,
  bindsSeat,
  forgetConfirmationsStatement,
  holdsOwnOptOut,
  suppressCurrentStatement,
  suppressReplacedStatement,
  undoStopStatements,
} from "./email-suppression";
import { resetAsksStatement } from "./guest-comms-log";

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

const stopper = alias(guests, "stopper");
const sharer = alias(guests, "sharer");

const givesUpAnAddress = (
  db: Db,
  seat: { readonly guestId: string; readonly weddingId: string },
  replacementHash: string,
): SQL =>
  sql`(${guests.id} = ${seat.guestId} and ${guests.emailHash} <> ${replacementHash} and ${notExists(
    db
      .select({ one: sql`1` })
      .from(families)
      .innerJoin(sharer, eq(sharer.familyId, families.id))
      .where(
        and(
          eq(families.weddingId, seat.weddingId),
          eq(sharer.emailHash, guests.emailHash),
          ne(sharer.id, guests.id),
        ),
      ),
  )})`;

const stoppedInHousehold = sql`exists (select 1 from ${emailSuppressions} join ${guests} as ${sql.identifier("stopper")} on ${stopper.id} = ${emailSuppressions.guestId} where ${emailSuppressions.weddingId} = ${outerColumn(families.weddingId)} and ${emailSuppressions.emailHash} = ${outerColumn(guests.emailHash)} and ${bindsSeat(outerColumn(guests.id))} and ${stopper.familyId} = ${outerColumn(guests.familyId)})`;

/**
 * The columns {@link memberMailFrom} reads, for a query over `guests` joined
 * to `families` and left-joined to `guest_account_links`. Anyone holding the
 * household's code reads the result, so it tells only what that household may
 * know:
 *
 * - A seat counts as mailed at its account when its link was made with the
 *   account-email notice, whether or not the account's address is held and
 *   whether or not its emails are stopped.
 * - Its own address counts as stopped when someone in the household stopped
 *   it. A stop made in another household is not told: a member may save any
 *   address, so the answer would say who else had stopped theirs.
 */
export const memberMailColumns = {
  email: guests.email,
  emailSource: guests.emailSource,
  delivery:
    sql<MailDelivery | null>`case when ${guestAccountLinks.emailNoticeVersion} is not null then ${"account"} when ${stoppedInHousehold} then ${"stopped"} end`.as(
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
              ? sql<number>`(select count(*) from (select 1 from ${emailSuppressions} where ${emailSuppressions.guestId} = ${member} limit ${MAX_OPT_OUTS_PER_SEAT}))`.mapWith(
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
      rsvpClosed: isRsvpClosed(row.rsvpDeadline, row.rsvpDeadlineTimezone, new Date()),
    };
    return request.countOptOuts === true ? { ...seat, optOuts: row.optOuts ?? 0 } : seat;
  });
}

export const guestEmailService = {
  resolveSeat,

  /**
   * Whether this seat itself removed `address` (already normalised), so that
   * saving it again only undoes the seat's own removal. After the RSVP
   * deadline that is the one save allowed: without it a removal made then, by
   * anyone holding the household code, could never be undone.
   */
  withdrewOwn(seat: Seat, address: string): Effect.Effect<boolean, never, DbService> {
    return Effect.gen(function* () {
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
   * this one replaces as the seat's opt-out (`guest_corrected`), forget that
   * the one it replaces was confirmed when the seat has or had an account link
   * ({@link forgetConfirmationsStatement}), write the address, and undo the
   * opt-out this seat, or a guest since deleted, made for the same address
   * ({@link undoStopStatements}). A guest may type any address, so the one
   * replaced stays confirmed while another seat has it. Another guest's opt-out
   * stays. Once the seat holds
   * {@link MAX_OPT_OUTS_PER_SEAT} opt-outs it may give back only an address it
   * withdrew itself, which takes one away. Answers with what the seat's mail
   * is once the batch has run, read inside it.
   */
  setOwn(
    seat: CountedSeat,
    address: string,
  ): Effect.Effect<MemberMail, GuestEmailTooManyChanges | GuestEmailWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [emailHash, mailboxHash] = yield* Effect.promise(() =>
        Promise.all([
          hashGuestEmail(seat.weddingId, address),
          hashGuestEmail(seat.weddingId, guestMailbox(address)),
        ]),
      );
      if (seat.optOuts >= MAX_OPT_OUTS_PER_SEAT) {
        const givesOwnBack = yield* holdsOwnOptOut({
          weddingId: seat.weddingId,
          emailHash,
          guestId: seat.guestId,
        });
        if (!givesOwnBack) return yield* Effect.fail(new GuestEmailTooManyChanges());
      }
      const now = new Date();
      const results = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            suppressReplacedStatement(db, {
              weddingId: seat.weddingId,
              guestId: seat.guestId,
              replacementHash: emailHash,
              now,
            }),
            forgetConfirmationsStatement(db, seat.weddingId, {
              leaving: givesUpAnAddress(db, seat, emailHash),
            }),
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
              .where(eq(guests.id, seat.guestId)),
            ...undoStopStatements(db, {
              weddingId: seat.weddingId,
              emailHash,
              guestId: seat.guestId,
            }),
            resetAsksStatement(db, { weddingId: seat.weddingId, mailboxHash }),
            memberMailQuery(db, eq(guests.id, seat.guestId)),
          ]),
        catch: (cause) => new GuestEmailWriteError({ cause }),
      });
      metricGuestEmailChanged("guest", "set");
      const [row] = results.at(-1) as MemberMailRow[];
      return memberMailFrom(row);
    }).pipe(Effect.withSpan("cire.guest_email.set"));
  },

  /**
   * Remove the seat's address and record its opt-out, in one batch. Removing
   * an address the hosts attested stops mail to it for the wedding; removing
   * one the guest gave themselves binds this seat alone, so typing an address
   * and removing it cannot block it for another seat, while the hosts putting
   * it back on this seat are warned. The opt-out is decided on, and takes, the
   * address the row holds when the batch runs, so an organiser's change that
   * lands between the seat read and the batch is the one recorded and cleared.
   * Removing a seat with no address changes nothing.
   */
  removeOwn(seat: Seat): Effect.Effect<void, GuestEmailWriteError, DbService> {
    return Effect.gen(function* () {
      if (seat.email === null) return;
      const db = yield* DbService;
      const now = new Date();
      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            suppressCurrentStatement(db, {
              weddingId: seat.weddingId,
              guestId: seat.guestId,
              now,
            }),
            db
              .update(guests)
              .set({
                email: null,
                emailHash: null,
                emailSource: null,
                emailConsentAt: null,
                emailConsentVersion: null,
                emailAttestedByOsnProfileId: null,
                updatedAt: now,
              })
              .where(eq(guests.id, seat.guestId)),
          ]),
        catch: (cause) => new GuestEmailWriteError({ cause }),
      });
      metricGuestEmailChanged("guest", "cleared");
    }).pipe(Effect.withSpan("cire.guest_email.clear"));
  },
};
