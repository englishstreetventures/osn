import { vendorClaims, vendorInviteCounts } from "@cire/db";
import { and, eq, exists, type SQL, sql } from "drizzle-orm";

import type { Db } from "../db";
import type { VendorInviteTags } from "../lib/vendor-invite-tags";

/** The most vendor claim invites that count under one tag of each kind on a UTC day. */
export const VENDOR_INVITES_PER_DAY = {
  /** To one mailbox, from every organiser and wedding together. */
  mailbox: 3,
  /** From one organiser to one mailbox, over every wedding. */
  pair: 2,
  /** From one organiser, over every wedding and vendor. */
  organiser: 20,
  /** For one wedding, from all its organisers together. */
  wedding: 20,
} as const satisfies Record<keyof VendorInviteTags, number>;

const ceilings = (tags: VendorInviteTags) =>
  [
    [tags.mailbox, VENDOR_INVITES_PER_DAY.mailbox],
    [tags.pair, VENDOR_INVITES_PER_DAY.pair],
    [tags.organiser, VENDOR_INVITES_PER_DAY.organiser],
    [tags.wedding, VENDOR_INVITES_PER_DAY.wedding],
  ] as const;

const under = (db: Db, day: string, tag: string, most: number): SQL =>
  sql`coalesce(${db
    .select({ invites: vendorInviteCounts.invites })
    .from(vendorInviteCounts)
    .where(and(eq(vendorInviteCounts.day, day), eq(vendorInviteCounts.tag, tag)))}, 0) < ${most}`;

/**
 * Whether `day` has a place left for one more invite under every ceiling of
 * {@link VENDOR_INVITES_PER_DAY}. For the `WHERE` of the write that makes the
 * invite: read before it, two requests at once could both take the last place.
 */
export const invitesLeft = (db: Db, tags: VendorInviteTags, day: string): SQL | undefined =>
  and(...ceilings(tags).map(([tag, most]) => under(db, day, tag, most)));

/**
 * Take a place under every ceiling for the claim link `claimId`, or under none
 * when the statements before it in the batch made no such link.
 */
export const countInvite = (db: Db, claimId: string, tags: VendorInviteTags, day: string) =>
  db
    .insert(vendorInviteCounts)
    .select(
      sql`select ${day}, value, 1 from json_each(${JSON.stringify(
        ceilings(tags).map(([tag]) => tag),
      )}) where ${exists(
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
