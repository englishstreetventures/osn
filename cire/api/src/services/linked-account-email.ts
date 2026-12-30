import { guestAccountLinks, guests, organiserSessions, rsvps } from "@cire/db";
import { parseGuestEmail } from "@cire/guest-email";
import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Db } from "../db";

const linksOfAccountsOf = (db: Db, osnProfileId: string, by?: SQL) =>
  inArray(
    guestAccountLinks.osnAccountId,
    db
      .select({ id: guestAccountLinks.osnAccountId })
      .from(guestAccountLinks)
      .where(and(eq(guestAccountLinks.osnProfileId, osnProfileId), by)),
  );

/**
 * Forget the address kept for every guest seat `osnProfileId`'s account
 * linked, and every one `osnAccountId` did when it is known, whichever of its
 * profiles made the link. Runs in the batch that ends the profile's organiser
 * sessions when osn-api revokes them (connection revoked, sign out everywhere,
 * recovery disowned, email changed, account erasure); the next sign-in on cire
 * fills it again. A link that holds no address is not written.
 *
 * `mark` says what the profile's revokes have done already: `seen`, this very
 * request, so nothing is left to clear; `later`, one no earlier than it, at
 * `at`. After a later one, a profile that is `signedIn` signed in since, and
 * that sign-in wrote every link of the accounts it held a link for by then, so
 * those stand.
 */
export function clearLinkedAccountEmailsStatement(
  db: Db,
  osnProfileId: string,
  osnAccountId: string | undefined,
  mark: { readonly seen: SQL; readonly later: SQL; readonly at: SQL; readonly signedIn: SQL },
): BatchItem<"sqlite"> {
  const ofProfile = linksOfAccountsOf(db, osnProfileId);
  const writtenSince = linksOfAccountsOf(
    db,
    osnProfileId,
    lte(guestAccountLinks.updatedAt, mark.at),
  );
  return db
    .update(guestAccountLinks)
    .set({ accountEmail: null })
    .where(
      and(
        isNotNull(guestAccountLinks.accountEmail),
        osnAccountId === undefined
          ? ofProfile
          : or(ofProfile, eq(guestAccountLinks.osnAccountId, osnAccountId)),
        not(mark.seen),
        or(not(mark.later), not(mark.signedIn), not(writtenSince)),
      ),
    );
}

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

/**
 * Clears the "signed in" mark on every reply sent by a guest matching
 * `guestWhere`, for a change that removes those guests: the delete takes their
 * link and sets `submitted_by_guest_id` null, so this goes in the same batch,
 * ahead of it.
 */
export const clearViaLinkSentBy = (db: Db, guestWhere: SQL) =>
  db
    .update(rsvps)
    .set({ submittedViaLink: false })
    .where(
      and(
        eq(rsvps.submittedViaLink, true),
        inArray(
          rsvps.submittedByGuestId,
          db.select({ id: guests.id }).from(guests).where(guestWhere),
        ),
      ),
    );

/**
 * Keep a sign-in's address, in stored form, on every link made with the
 * account-email notice by an account `osnProfileId` linked a seat for, or none
 * when the sign-in has no address cire stores. For the batch that makes the
 * sign-in's session, `sessionId`, and only where that session stands, so the
 * address is there only with a session that vouches for it: a revoke commits
 * before both or after both. A link that already holds the address is not
 * written, and neither is one whose account has stopped the wedding's emails
 * (`mail_stopped_at`): a sign-in is for something else, and never starts them
 * again.
 */
export function keepLinkedAccountEmailsStatement(
  db: Db,
  osnProfileId: string,
  email: string | null,
  sessionId: string,
): BatchItem<"sqlite"> {
  const accountEmail = email === null ? null : parseGuestEmail(email);
  return db
    .update(guestAccountLinks)
    .set({ accountEmail })
    .where(
      and(
        isNotNull(guestAccountLinks.emailNoticeVersion),
        isNull(guestAccountLinks.mailStoppedAt),
        sql`${guestAccountLinks.accountEmail} is not ${accountEmail}`,
        linksOfAccountsOf(db, osnProfileId),
        exists(
          db
            .select({ id: organiserSessions.id })
            .from(organiserSessions)
            .where(eq(organiserSessions.id, sessionId)),
        ),
      ),
    );
}
