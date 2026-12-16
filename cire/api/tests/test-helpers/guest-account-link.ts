import { families, guestAccountLinks, guests } from "@cire/db";
import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import { eq } from "drizzle-orm";

import type { TestDb } from "../../src/db/setup";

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
    mailStoppedAt?: Date | null;
    linkedAt?: Date;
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
  const now = new Date();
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
      mailStoppedAt: link.mailStoppedAt ?? null,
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
