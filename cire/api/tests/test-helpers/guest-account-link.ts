import { emailSuppressions, families, guestAccountLinks, guests } from "@cire/db";
import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import type { TestDb } from "../../src/db/setup";
import { linkStopKey } from "../../src/services/email-suppression";

/**
 * Link `guestId`'s seat to an OSN account the way `accountLinkService.link`
 * leaves it, for a test that needs a linked seat without the route. Defaults
 * to a link made with the current account-email notice and an address kept.
 * Returns the link's id.
 */
export function insertGuestAccountLink(
  db: TestDb,
  link: {
    guestId: string;
    osnAccountId: string;
    osnProfileId: string;
    accountEmail?: string | null;
    emailNoticeVersion?: string | null;
    mailStoppedAt?: Temporal.Instant | null;
    linkedAt?: Temporal.Instant;
  },
): string {
  const [seat] = db
    .select({ familyId: guests.familyId, weddingId: families.weddingId })
    .from(guests)
    .innerJoin(families, eq(guests.familyId, families.id))
    .where(eq(guests.id, link.guestId))
    .all();
  if (!seat) throw new Error(`no guest ${link.guestId}`);
  const id = `gal_${crypto.randomUUID()}`;
  const now = Temporal.Now.instant();
  db.insert(guestAccountLinks)
    .values({
      id,
      guestId: link.guestId,
      familyId: seat.familyId,
      weddingId: seat.weddingId,
      osnAccountId: link.osnAccountId,
      osnProfileId: link.osnProfileId,
      accountEmail: link.accountEmail === undefined ? null : link.accountEmail,
      emailNoticeVersion:
        link.emailNoticeVersion === undefined
          ? ACCOUNT_EMAIL_NOTICE.version
          : link.emailNoticeVersion,
      mailStoppedAt: link.mailStoppedAt ? link.mailStoppedAt : null,
      linkedAt: link.linkedAt ?? now,
      updatedAt: now,
    })
    .run();
  return id;
}

/** Every link's stored address, by guest id. */
export function accountEmails(db: TestDb): Record<string, string | null> {
  return Object.fromEntries(
    db
      .select({ guestId: guestAccountLinks.guestId, email: guestAccountLinks.accountEmail })
      .from(guestAccountLinks)
      .all()
      .map((r) => [r.guestId, r.email]),
  );
}

/**
 * Mark `guestId`'s link as stopped from an email to its own account, as an
 * account's unsubscribe leaves it beside `mail_stopped_at`: the row that tells the
 * hosts of the stop. A link stopped with no such row was stopped from an email to
 * somebody else.
 */
export function markStoppedByItsAccount(
  db: TestDb,
  guestId: string,
  at = Temporal.Now.instant(),
): void {
  const link = db
    .select({ id: guestAccountLinks.id, weddingId: guestAccountLinks.weddingId })
    .from(guestAccountLinks)
    .where(eq(guestAccountLinks.guestId, guestId))
    .get();
  if (!link) throw new Error(`no link for ${guestId}`);
  db.insert(emailSuppressions)
    .values({
      id: crypto.randomUUID(),
      weddingId: link.weddingId,
      emailHash: linkStopKey(link.id),
      guestId,
      reason: "account_stopped",
      createdAt: at,
    })
    .run();
}
