import { families, guestAccountLinks, guests, organiserSessions, rsvps } from "@cire/db";
import { parseGuestEmail } from "@cire/guest-email";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatch, commitBatchResults, DbService, dbQuery, driverErrorText } from "../db";
import type { Db } from "../db";
import { epochSeconds } from "../db/live-wedding";
import { type GuestNames, namesGuest } from "../lib/guest-name-match";
import type { AccountLinkMatchResult } from "../metrics";
import { carryAccountStopStatements, confirmAfreshStatement } from "./email-suppression";
import { organiserSessionService } from "./organiser-session";
import type { ValidatedOrganiserSession } from "./organiser-session";
import type { OsnAccountResolver, OsnProfileDisplayResolver } from "./osn-bridge";

const MEMBER_MATCH_RESOLVE_WAIT = "1 second";

class GuestNotInFamily extends Data.TaggedError("GuestNotInFamily")<{
  reason: "unknown_guest";
}> {}

class GuestNotInWedding extends Data.TaggedError("GuestNotInWedding") {}

class PlusOneSeatNotLinkable extends Data.TaggedError("PlusOneSeatNotLinkable") {}

/**
 * The link would violate a uniqueness invariant.
 *
 * The conflicting index is deliberately NOT distinguished. Two distinct UNIQUE
 * constraints can fail here — `guest_id` (this invitee already linked an
 * account) and `(family_id, osn_account_id)` (some OSN account is already
 * seated elsewhere in this household). Surfacing them separately would let a
 * caller probe sibling-seat membership of their own household (a membership
 * oracle). Both collapse to a single opaque `already_linked` reason so the two
 * cases are indistinguishable end-to-end (same tag → same 409 → same body).
 */
export class AccountLinkConflict extends Data.TaggedError("AccountLinkConflict")<{
  reason: "already_linked";
}> {}

/** A guest of the household, as the link box may name them. */
export interface NamedGuest extends GuestNames {
  readonly guestId: string;
}

class OtherGuestMatches extends Data.TaggedError("OtherGuestMatches")<{
  readonly guest: NamedGuest;
}> {}

class LinkConfirmationRequired extends Data.TaggedError("LinkConfirmationRequired") {}

class AccountLinkWriteError extends Data.TaggedError("AccountLinkWriteError")<{
  op: "insert" | "delete";
  reason: string;
}> {}

interface CreatedAccountLink {
  guestId: string;
  linkedAt: Date;
}

/**
 * A household's account-link state when linking is offered to it — what the
 * claim and restore responses carry. Never the OSN account id.
 */
interface HouseholdLinkState {
  enabled: true;
  /** Whether the request carried a live `cire_org_session`. */
  signedIn: boolean;
  linkedGuestIds: string[];
  /**
   * The signed-in musubi account, for the box to show before "Link". Present
   * only when signed in, a member is chosen, and that member is either
   * unlinked or linked to this same account. Never an account or profile id.
   */
  account?: SignedInAccountView;
}

/** The public profile fields of this browser's musubi sign-in. */
interface SignedInAccountView {
  displayName: string | null;
  handle: string | null;
  /** An `https:` URL on musubi's own host, or null. Any other is dropped. */
  avatarUrl: string | null;
  /** True when the chosen member is linked to this account. */
  matchesMember: boolean;
}

/** Which member to compute the link state for, and how. */
interface MemberOptions {
  guestId: string | null;
  resolveAccountId?: OsnAccountResolver;
  /** Hosts a profile picture may load from; any other is dropped. */
  avatarOrigins?: readonly string[];
  /**
   * Refreshes the sign-in's handle, name and photo from OSN once they are five
   * minutes old, before the box shows them. Uncached; absent ⇒ shown as stored.
   */
  resolveProfileDisplays?: OsnProfileDisplayResolver | undefined;
}

/** How this browser's sign-in compares with a member's link. */
interface MemberMatch {
  result: AccountLinkMatchResult;
  /** The live sign-in on this request, or null. */
  session: ValidatedOrganiserSession | null;
  /** The account the member's link names, or null when the seat has no link. */
  linkedAccountId: string | null;
}

function allowedAvatar(raw: string | null, origins: readonly string[]): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && origins.includes(url.origin) ? raw : null;
  } catch {
    return null;
  }
}

function liveSignIn(
  token: string | null,
): Effect.Effect<ValidatedOrganiserSession | null, never, DbService> {
  if (token === null) return Effect.succeed(null);
  return organiserSessionService
    .validate(token)
    .pipe(Effect.catchTag("OrganiserSessionInvalid", () => Effect.succeed(null)));
}

/** Reverse-lookup row for the Pulse feed integration (account → invitations). */
interface AccountLinkByAccount {
  guestId: string;
  familyId: string;
  weddingId: string;
  linkedAt: Date;
}

/**
 * Every link of an account: those naming its id, and those naming one of its
 * profiles under any account id. The guest removal and the account erasure
 * both delete by it.
 */
export const accountLinksWhere = (accountId: string, profileIds: ReadonlyArray<string>): SQL =>
  sql`(${eq(guestAccountLinks.osnAccountId, accountId)} OR ${inArray(guestAccountLinks.osnProfileId, jsonEachIn(profileIds))})`;

/**
 * The replies a seat linked by `linkWhere` sent with the "signed in" mark
 * (`rsvps.submitted_via_link`) on: the rows {@link clearViaLinkFor} changes,
 * and what a dry run of a deletion-record replay counts.
 */
export const viaLinkRepliesWhere = (db: Db, linkWhere: SQL): SQL =>
  sql`${and(
    eq(rsvps.submittedViaLink, true),
    inArray(
      rsvps.submittedByGuestId,
      db.select({ guestId: guestAccountLinks.guestId }).from(guestAccountLinks).where(linkWhere),
    ),
  )}`;

/**
 * Clears the "signed in" mark (`rsvps.submitted_via_link`) on every reply a
 * seat linked by `linkWhere` sent. It reads the links, so it goes in the same
 * batch as their delete, ahead of it: after the batch no reply claims a
 * sign-in that has no link behind it. Only marked replies change, so the
 * statement's count is the replies it cleared. A mark on a reply whose seat
 * has no link it does not touch.
 */
export const clearViaLinkFor = (db: Db, linkWhere: SQL) =>
  db.update(rsvps).set({ submittedViaLink: false }).where(viaLinkRepliesWhere(db, linkWhere));

/** What a guest's removal of their links did, counts only. */
export interface RemovedLinks {
  removedLinks: number;
  clearedReplies: number;
}

/**
 * Detects a SQLite UNIQUE-constraint failure on either account-link index, in
 * the text `driverErrorText` reads from a failed insert. Exported so the
 * string-matching is pinned by a direct unit test.
 *
 * Matched on the database's own `table.column` wording. On D1 the text also
 * holds drizzle's `Failed query: <statement>`, and the INSERT names every
 * column, `guest_id` and `osn_account_id` included, whatever the conflict was
 * on; drizzle quotes each name, so the unquoted `table.column` appears only in
 * the database's reason.
 *
 * Returns a single opaque `"already_linked"` for BOTH conflicting indexes —
 * `guest_id` (this invitee already linked) and `(family_id, osn_account_id)`
 * (some account already seated in this household). The two are intentionally
 * not distinguished so the caller can't probe sibling-seat membership of their
 * own household.
 */
export function conflictReason(message: string): AccountLinkConflict["reason"] | null {
  if (!message.includes("UNIQUE constraint failed")) return null;
  if (
    message.includes("guest_account_links.osn_account_id") ||
    message.includes("guest_account_links.guest_id")
  ) {
    return "already_linked";
  }
  return null;
}

export const accountLinkService = {
  /**
   * Links an invitee (`guestId`, validated to belong to `familyId`) to an OSN
   * account. The `weddingId` is derived from the guest's family — never trusted
   * from the caller — so the denormalised tenant column can't be spoofed.
   *
   * The sign-in's display name must be the guest's ({@link namesGuest}). When it
   * is another guest's in the household that no account has taken, the answer is
   * a refusal naming them; when it is nobody's, or there is none, a refusal that
   * asks for confirmation. `confirmed` is that confirmation, and overrides both.
   *
   * A seat or an account already linked in this household is refused before
   * either question. The UNIQUE indexes settle two requests that race past that
   * read: their failure is the same {@link AccountLinkConflict}.
   */
  link(input: {
    familyId: string;
    guestId: string;
    osnAccountId: string;
    osnProfileId: string;
    /** The guest's own live sign-in, or null for a caller with none. */
    signIn: Pick<ValidatedOrganiserSession, "id" | "email" | "displayName"> | null;
    /** The guest has said that this seat is theirs, whatever the account's name. */
    confirmed: boolean;
    /**
     * The `ACCOUNT_EMAIL_NOTICE` version the guest saw before linking, or null
     * when the request named none: then the seat is never mailed at the
     * account's address. With one, the link keeps the sign-in's address, in
     * stored form, as long as that sign-in still stands when the link is
     * written.
     */
    emailNoticeVersion: string | null;
  }): Effect.Effect<
    CreatedAccountLink,
    | GuestNotInFamily
    | PlusOneSeatNotLinkable
    | AccountLinkConflict
    | OtherGuestMatches
    | LinkConfirmationRequired
    | AccountLinkWriteError,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const seats = yield* dbQuery(() =>
        db
          .select({
            guestId: guests.id,
            firstName: guests.firstName,
            lastName: guests.lastName,
            nickname: guests.nickname,
            plusOneOf: guests.plusOneOfGuestId,
            weddingId: families.weddingId,
            linkedAccountId: guestAccountLinks.osnAccountId,
          })
          .from(guests)
          .innerJoin(families, eq(guests.familyId, families.id))
          .leftJoin(guestAccountLinks, eq(guestAccountLinks.guestId, guests.id))
          .where(and(eq(guests.familyId, input.familyId), eq(families.kind, "guest")))
          .orderBy(asc(guests.sortOrder), asc(guests.id))
          .all(),
      );
      const seat = seats.find((s) => s.guestId === input.guestId);
      if (!seat) return yield* Effect.fail(new GuestNotInFamily({ reason: "unknown_guest" }));
      if (seat.plusOneOf !== null) return yield* Effect.fail(new PlusOneSeatNotLinkable());
      if (
        seat.linkedAccountId !== null ||
        seats.some((s) => s.linkedAccountId === input.osnAccountId)
      ) {
        return yield* Effect.fail(new AccountLinkConflict({ reason: "already_linked" }));
      }
      const displayName = input.signIn?.displayName ?? null;
      if (!input.confirmed && !namesGuest(displayName, seat)) {
        const other = seats.find(
          (s) => s.plusOneOf === null && s.linkedAccountId === null && namesGuest(displayName, s),
        );
        if (!other) return yield* Effect.fail(new LinkConfirmationRequired());
        const { guestId, firstName, lastName, nickname } = other;
        return yield* Effect.fail(
          new OtherGuestMatches({ guest: { guestId, firstName, lastName, nickname } }),
        );
      }

      const now = new Date();
      const address =
        input.emailNoticeVersion !== null && input.signIn?.email
          ? parseGuestEmail(input.signIn.email)
          : null;
      yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .insert(guestAccountLinks)
              .values({
                id: `gal_${crypto.randomUUID()}`,
                guestId: input.guestId,
                familyId: input.familyId,
                weddingId: seat.weddingId,
                osnAccountId: input.osnAccountId,
                osnProfileId: input.osnProfileId,
                emailNoticeVersion: input.emailNoticeVersion,
                accountEmail: sql`case when exists (select 1 from ${organiserSessions} where ${organiserSessions.id} = ${input.signIn?.id ?? null} and ${organiserSessions.expiresAt} > ${epochSeconds(now)}) then ${address} end`,
                linkedAt: now,
                updatedAt: now,
              })
              .run(),
          ),
        catch: (e) => {
          const reason = conflictReason(driverErrorText(e));
          return reason
            ? new AccountLinkConflict({ reason })
            : new AccountLinkWriteError({ op: "insert", reason: String(e) });
        },
      }).pipe(
        Effect.tapError((err) =>
          err._tag === "AccountLinkConflict"
            ? Effect.logWarning("account link conflict", { reason: err.reason })
            : Effect.logError("account link insert failed", { reason: err.reason }),
        ),
      );

      return { guestId: input.guestId, linkedAt: now };
    }).pipe(Effect.withSpan("cire.accountLink.link"));
  },

  /**
   * The household's linked seats, and whether the caller is signed in to the
   * OSN session a link is made with — the two facts the guest site needs to
   * draw the account-link box without asking for them.
   *
   * `osnSessionToken` is the raw `cire_org_session` value from the request, or
   * null. It is only checked for being live; the answer is one boolean and
   * authorises nothing. An unknown or expired token is `signedIn: false`. Both
   * reads are independent, so they run together.
   */
  householdState(
    familyId: string,
    osnSessionToken: string | null,
    member?: MemberOptions,
  ): Effect.Effect<HouseholdLinkState & { match?: AccountLinkMatchResult }, never, DbService> {
    return readLinkFacts(familyId, osnSessionToken).pipe(
      Effect.flatMap((facts) => linkStateFor(facts, member)),
      Effect.withSpan("cire.accountLink.householdState"),
    );
  },

  /**
   * How this request's musubi sign-in compares with `memberGuestId`'s link —
   * what the RSVP write stamps as `submitted_via_link`. Never fails: any
   * failure reads as `mismatch`, which claims no link.
   */
  memberMatch(
    memberGuestId: string,
    osnSessionToken: string | null,
    resolveAccountId?: OsnAccountResolver,
  ): Effect.Effect<MemberMatch, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { links, session } = yield* Effect.all(
        {
          links: dbQuery(() =>
            db
              .select({
                guestId: guestAccountLinks.guestId,
                osnProfileId: guestAccountLinks.osnProfileId,
                osnAccountId: guestAccountLinks.osnAccountId,
              })
              .from(guestAccountLinks)
              .where(eq(guestAccountLinks.guestId, memberGuestId))
              .all(),
          ),
          session: liveSignIn(osnSessionToken),
        },
        { concurrency: "unbounded" },
      );
      const link = links[0] ?? null;
      const result = yield* compareSignIn(link, session, resolveAccountId);
      return { result, session, linkedAccountId: link?.osnAccountId ?? null };
    }).pipe(Effect.withSpan("cire.accountLink.memberMatch"));
  },

  /**
   * Removes an invitee's account link, and the "signed in" mark on the
   * replies that seat sent, in one batch that first carries a stop on the link
   * to the seat ({@link carryAccountStopStatements}). Scoped to `(familyId, guestId)`
   * so a session can only unlink invitees in its own household, and to
   * `osnAccountId`, the account the caller checked, so a link another account
   * writes after that check matches nothing. Idempotent: removing a link that
   * isn't there succeeds and clears nothing.
   */
  unlink(input: {
    familyId: string;
    guestId: string;
    osnAccountId: string;
  }): Effect.Effect<void, AccountLinkWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const seat = sql`(${eq(guestAccountLinks.familyId, input.familyId)} AND ${eq(guestAccountLinks.guestId, input.guestId)} AND ${eq(guestAccountLinks.osnAccountId, input.osnAccountId)})`;
      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            ...carryAccountStopStatements(db, seat, new Date()),
            clearViaLinkFor(db, seat),
            db.delete(guestAccountLinks).where(seat),
          ]),
        catch: (e) => new AccountLinkWriteError({ op: "delete", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("account link delete failed", { reason: err.reason }),
        ),
      );
    }).pipe(Effect.withSpan("cire.accountLink.unlink"));
  },

  /**
   * A host's removal of the account on one seat of their wedding, in one batch
   * with the "signed in" mark on the replies it sent. Whatever address the seat
   * has, or is given later, has to be confirmed again before any other email
   * ({@link confirmAfreshStatement}): an account's holder may have stopped the
   * wedding's emails, and a host must neither undo that nor be told of it, so
   * the person who reads that mailbox decides. No stop is carried, since a host
   * sees the seat's opt-outs, and an unsubscribe already made at an address
   * stays. Succeeds the same with a link, a stopped link and none; writes
   * nothing for a seat with no link.
   */
  removeByHost(input: {
    weddingId: string;
    guestId: string;
  }): Effect.Effect<void, GuestNotInWedding | AccountLinkWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const seat = sql`(${eq(guestAccountLinks.weddingId, input.weddingId)} AND ${eq(guestAccountLinks.guestId, input.guestId)})`;
      const [found] = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            db
              .select({ id: guests.id })
              .from(guests)
              .innerJoin(families, eq(families.id, guests.familyId))
              .where(and(eq(guests.id, input.guestId), eq(families.weddingId, input.weddingId))),
            confirmAfreshStatement(
              db,
              inArray(
                guests.id,
                db.select({ id: guestAccountLinks.guestId }).from(guestAccountLinks).where(seat),
              ),
              new Date(),
            ),
            clearViaLinkFor(db, seat),
            db.delete(guestAccountLinks).where(seat),
          ]),
        catch: (e) => new AccountLinkWriteError({ op: "delete", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("account link delete failed", { reason: err.reason }),
        ),
      );
      if ((found as unknown[]).length === 0) return yield* Effect.fail(new GuestNotInWedding());
      yield* Effect.logInfo("account link removed by a host");
    }).pipe(Effect.withSpan("cire.accountLink.removeByHost"));
  },

  /**
   * A guest's removal of their Cire data: every link of the account
   * ({@link accountLinksWhere}) and the "signed in" mark on every reply those
   * seats sent, in one batch, the mark first, with each link's stop carried to
   * its seat ({@link carryAccountStopStatements}). Answers how many links went
   * and how many replies lost the mark; an account with no links answers zeros
   * and writes nothing. No cap: an account holds a link per invitation.
   */
  removeForAccount(input: {
    accountId: string;
    profileIds: ReadonlyArray<string>;
  }): Effect.Effect<RemovedLinks, AccountLinkWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const links = accountLinksWhere(input.accountId, input.profileIds);
      const [, , cleared, deleted] = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            ...carryAccountStopStatements(db, links, new Date()),
            clearViaLinkFor(db, links),
            db.delete(guestAccountLinks).where(links),
          ]),
        catch: (e) => new AccountLinkWriteError({ op: "delete", reason: String(e) }),
      }).pipe(Effect.tapError(() => Effect.logError("account link removal failed")));
      return { removedLinks: rowsChanged(deleted), clearedReplies: rowsChanged(cleared) };
    }).pipe(Effect.withSpan("cire.accountLink.removeForAccount"));
  },

  /** How many links the account holds ({@link accountLinksWhere}). */
  countForAccount(input: {
    accountId: string;
    profileIds: ReadonlyArray<string>;
  }): Effect.Effect<number, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({ links: count() })
          .from(guestAccountLinks)
          .where(accountLinksWhere(input.accountId, input.profileIds))
          .all(),
      );
      return row?.links ?? 0;
    }).pipe(Effect.withSpan("cire.accountLink.countForAccount"));
  },

  /**
   * Reverse lookup: every invitee linked to an OSN account, across all
   * households/weddings. Feeds the (future) Pulse integration that surfaces a
   * user's invitations. account id is the S2S correlation key and never leaves
   * the server, so this is keyed by it but does not echo it back.
   */
  listByAccount(osnAccountId: string): Effect.Effect<AccountLinkByAccount[], never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db
          .select({
            guestId: guestAccountLinks.guestId,
            familyId: guestAccountLinks.familyId,
            weddingId: guestAccountLinks.weddingId,
            linkedAt: guestAccountLinks.linkedAt,
          })
          .from(guestAccountLinks)
          .where(eq(guestAccountLinks.osnAccountId, osnAccountId))
          .all(),
      );
      return rows;
    }).pipe(Effect.withSpan("cire.accountLink.listByAccount"));
  },
};

/**
 * What a household's link state is computed from: its link rows and this
 * request's live sign-in. Server-side only — the rows carry account ids.
 */
export interface LinkFacts {
  links: { guestId: string; osnProfileId: string; osnAccountId: string }[];
  session: ValidatedOrganiserSession | null;
}

/** Read the household's links and the request's sign-in, together. */
export function readLinkFacts(
  familyId: string,
  osnSessionToken: string | null,
): Effect.Effect<LinkFacts, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    return yield* Effect.all(
      {
        links: dbQuery(() =>
          db
            .select({
              guestId: guestAccountLinks.guestId,
              osnProfileId: guestAccountLinks.osnProfileId,
              osnAccountId: guestAccountLinks.osnAccountId,
            })
            .from(guestAccountLinks)
            .where(eq(guestAccountLinks.familyId, familyId))
            .all(),
        ),
        session: liveSignIn(osnSessionToken),
      },
      { concurrency: "unbounded" },
    );
  });
}

/**
 * The link state the payload carries, from facts already read — so a caller
 * that learns the member later (a one-member household) reads nothing twice.
 * Without `member` the state keeps the shape it had before the member step.
 */
export function linkStateFor(
  { links, session }: LinkFacts,
  member?: MemberOptions,
): Effect.Effect<HouseholdLinkState & { match?: AccountLinkMatchResult }, never, DbService> {
  return Effect.gen(function* () {
    const state: HouseholdLinkState & { match?: AccountLinkMatchResult } = {
      enabled: true as const,
      signedIn: session !== null,
      linkedGuestIds: links.map((l) => l.guestId),
    };
    const memberId = member?.guestId ?? null;
    if (memberId === null) return state;
    const link = links.find((l) => l.guestId === memberId) ?? null;
    const [result, shown] = yield* Effect.all(
      [
        compareSignIn(link, session, member?.resolveAccountId),
        session === null
          ? Effect.succeed(null)
          : organiserSessionService.refreshProfile(session, member?.resolveProfileDisplays),
      ],
      { concurrency: "unbounded" },
    );
    state.match = result;
    if (shown !== null && (result === "unlinked" || result === "match")) {
      state.account = {
        displayName: shown.displayName,
        handle: shown.handle,
        avatarUrl: allowedAvatar(shown.avatarUrl, member?.avatarOrigins ?? []),
        matchesMember: result === "match",
      };
    }
    return state;
  });
}

function compareSignIn(
  link: { osnProfileId: string; osnAccountId: string } | null,
  session: ValidatedOrganiserSession | null,
  resolveAccountId: OsnAccountResolver | undefined,
): Effect.Effect<AccountLinkMatchResult> {
  if (link === null) return Effect.succeed("unlinked");
  if (session === null) return Effect.succeed("signed_out");
  if (session.osnProfileId === link.osnProfileId) return Effect.succeed("match");
  if (!resolveAccountId) return Effect.succeed("mismatch");
  const profileId = session.osnProfileId;
  return Effect.tryPromise((signal) => resolveAccountId(profileId, { signal })).pipe(
    Effect.map((resolution): AccountLinkMatchResult =>
      resolution.ok && resolution.accountId === link.osnAccountId ? "match" : "mismatch",
    ),
    Effect.timeoutOrElse({
      duration: MEMBER_MATCH_RESOLVE_WAIT,
      orElse: () =>
        Effect.logWarning("account match resolve timed out").pipe(
          Effect.as<AccountLinkMatchResult>("mismatch"),
        ),
    }),
    Effect.catch(() =>
      Effect.logWarning("account match resolve failed").pipe(
        Effect.as<AccountLinkMatchResult>("mismatch"),
      ),
    ),
  );
}
