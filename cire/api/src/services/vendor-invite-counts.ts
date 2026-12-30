import { vendorClaims, vendorInviteCounts } from "@cire/db";
import { and, eq, exists, type SQL, sql } from "drizzle-orm";

import type { Db } from "../db";
import type { VendorInviteTags } from "../lib/vendor-invite-tags";

/** Vendor claim invites one mailbox gets on a UTC day, from every organiser and wedding together. */
export const VENDOR_INVITES_PER_MAILBOX_PER_DAY = 3;

/** Vendor claim invites one organiser sends on a UTC day, over every wedding and vendor. */
export const VENDOR_INVITES_PER_ORGANISER_PER_DAY = 20;

const under = (db: Db, day: string, tag: string, most: number): SQL =>
  sql`coalesce(${db
    .select({ invites: vendorInviteCounts.invites })
    .from(vendorInviteCounts)
    .where(and(eq(vendorInviteCounts.day, day), eq(vendorInviteCounts.tag, tag)))}, 0) < ${most}`;

/**
 * Whether `day` has a place left for one more invite, on the mailbox's side and
 * the organiser's. For the `WHERE` of the write that makes the invite: read
 * before it, two requests at once could both take the last place.
 */
export const invitesLeft = (
  db: Db,
  { mailbox, organiser }: VendorInviteTags,
  day: string,
): SQL | undefined =>
  and(
    under(db, day, mailbox, VENDOR_INVITES_PER_MAILBOX_PER_DAY),
    under(db, day, organiser, VENDOR_INVITES_PER_ORGANISER_PER_DAY),
  );

/**
 * Take a place on both sides for the claim link `claimId`, or on neither when
 * the statements before it in the batch made no such link.
 */
export const countInvite = (
  db: Db,
  claimId: string,
  { mailbox, organiser }: VendorInviteTags,
  day: string,
) =>
  db
    .insert(vendorInviteCounts)
    .select(
      sql`select ${day}, value, 1 from json_each(${JSON.stringify([mailbox, organiser])}) where ${exists(
        db
          .select({ one: sql`1` })
          .from(vendorClaims)
          .where(eq(vendorClaims.id, claimId)),
      )}`,
    )
    .onConflictDoUpdate({
      target: [vendorInviteCounts.day, vendorInviteCounts.tag],
      set: { invites: sql`${vendorInviteCounts.invites} + 1` },
    });
