import { guestAccountLinks } from "@cire/db";
import { parseGuestEmail } from "@cire/guest-email";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Effect } from "effect";

import { DbService } from "../db";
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
 * linked. Runs in the batch that ends the profile's organiser sessions when
 * osn-api revokes them (connection revoked, sign out everywhere, recovery
 * disowned, account erasure); the next sign-in on cire fills it again.
 */
export function clearLinkedAccountEmailsStatement(
  db: Db,
  osnProfileId: string,
): BatchItem<"sqlite"> {
  return db
    .update(guestAccountLinks)
    .set({ accountEmail: null })
    .where(linksOfAccountsOf(db, osnProfileId));
}

/**
 * After a sign-in as `osnProfileId`: every link of its account made with the
 * account-email notice keeps the ID token's address, in stored form, or none
 * when that address is not one cire stores. A failure is logged and dropped:
 * the sign-in it follows has already succeeded, and the next one retries.
 */
export function refreshLinkedAccountEmail(
  osnProfileId: string,
  email: string | null,
): Effect.Effect<void, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    yield* Effect.tryPromise(() =>
      Promise.resolve(
        db
          .update(guestAccountLinks)
          .set({ accountEmail: email === null ? null : parseGuestEmail(email) })
          .where(
            and(
              isNotNull(guestAccountLinks.emailNoticeVersion),
              linksOfAccountsOf(db, osnProfileId),
            ),
          )
          .run(),
      ),
    ).pipe(
      Effect.catch(() => Effect.logWarning("linked account email refresh failed — kept as it was")),
    );
  }).pipe(Effect.withSpan("cire.account_link.refresh_email"));
}
