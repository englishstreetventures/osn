import { guestAccountLinks, organiserSessions } from "@cire/db";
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
 * fills it again. A link that holds no address is not written, and none is
 * where `when` is false.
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
  when?: SQL,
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
        when,
      ),
    );
}

/**
 * Give the guest links `osnProfileId` holds to `toProfileId`, another profile
 * of the same account, with the address they hold. A sign-in stores its address
 * on an account's links only when its profile holds one of them, so the links
 * of a deleted profile go to one that can still sign in. `updated_at` becomes
 * `now`, or the second after `toMarkAt`, when the taker's sessions were last
 * revoked, if that is later: its sign-ins so far did not write these links.
 */
export function moveLinksStatement(
  db: Db,
  osnProfileId: string,
  toProfileId: string,
  toMarkAt: SQL,
  now: Date,
): BatchItem<"sqlite"> {
  return db
    .update(guestAccountLinks)
    .set({
      osnProfileId: toProfileId,
      updatedAt: sql`max(${sql.param(now, guestAccountLinks.updatedAt)}, coalesce(${toMarkAt} + 1, 0))`,
    })
    .where(eq(guestAccountLinks.osnProfileId, osnProfileId));
}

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
