import { guestAccountLinks, organiserSessions } from "@cire/db";
import { parseGuestEmail } from "@cire/guest-email";
import { and, eq, exists, inArray, isNotNull, not, or, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Db } from "../db";

const linksOfAccountsOf = (db: Db, osnProfileId: string) =>
  inArray(
    guestAccountLinks.osnAccountId,
    db
      .select({ id: guestAccountLinks.osnAccountId })
      .from(guestAccountLinks)
      .where(eq(guestAccountLinks.osnProfileId, osnProfileId)),
  );

/**
 * Forget the address kept for every guest seat `osnProfileId`'s account
 * linked, and every one `osnAccountId` did when it is known, whichever of its
 * profiles made the link. Runs in the batch that ends the profile's organiser
 * sessions when osn-api revokes them (connection revoked, sign out everywhere,
 * recovery disowned, email changed, profile deleted, account erasure); the next
 * sign-in on cire fills it again. A link that holds no address is not written.
 *
 * `done` says what the profile's revokes have done already: `seen`, this very
 * request, so nothing is left to clear; `later`, one no earlier than it, which
 * cleared every link found by the profile, so only those found by the account
 * alone are left.
 */
export function clearLinkedAccountEmailsStatement(
  db: Db,
  osnProfileId: string,
  osnAccountId: string | undefined,
  done: { readonly seen: SQL; readonly later: SQL },
): BatchItem<"sqlite"> {
  const ofProfile = linksOfAccountsOf(db, osnProfileId);
  return db
    .update(guestAccountLinks)
    .set({ accountEmail: null })
    .where(
      and(
        isNotNull(guestAccountLinks.accountEmail),
        osnAccountId === undefined
          ? ofProfile
          : or(ofProfile, eq(guestAccountLinks.osnAccountId, osnAccountId)),
        not(done.seen),
        or(not(done.later), not(ofProfile)),
      ),
    );
}

/**
 * Keep a sign-in's address, in stored form, on every link made with the
 * account-email notice by an account `osnProfileId` linked a seat for, or none
 * when the sign-in has no address cire stores. For the batch that makes the
 * sign-in's session, `sessionId`, and only where that session stands, so the
 * address is there only with a session that vouches for it: a revoke commits
 * before both or after both. A link that already holds the address is not
 * written.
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
