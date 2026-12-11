import {
  blocks,
  organisationInvites,
  organisationMembers,
  organisations,
  users,
} from "@osn/db/schema";
import type { DbService } from "@osn/db/service";
import { and, eq, exists, inArray, notExists, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

type OsnDb = DbService["db"];

const senderMembership = alias(organisationMembers, "sender_membership");
const currentOwner = alias(organisations, "current_owner");
const pairBlock = alias(blocks, "pair_block");

/**
 * The invites `senderId` sent for `orgId`, while it holds no admin row there:
 * after its removal, demotion or leaving.
 *
 * A pending invite stands only while its sender could still send it. Each
 * statement in this module deletes the invites one change takes that power
 * from, and guards itself on the state that change leaves: run in the same
 * batch after the write it follows, it deletes nothing when that write was
 * refused.
 */
export const dropInvitesOfFormerAdmin = (db: OsnDb, orgId: string, senderId: string) =>
  db.delete(organisationInvites).where(
    and(
      eq(organisationInvites.organisationId, orgId),
      eq(organisationInvites.invitedBy, senderId),
      notExists(
        db
          .select({ one: sql`1` })
          .from(senderMembership)
          .where(
            and(
              eq(senderMembership.organisationId, orgId),
              eq(senderMembership.profileId, senderId),
              eq(senderMembership.role, "admin"),
            ),
          ),
      ),
    ),
  );

/**
 * The offer of `orgId` to `profileId`, while it holds no member row there:
 * after its removal or leaving.
 */
export const dropOfferToFormerMember = (db: OsnDb, orgId: string, profileId: string) =>
  db.delete(organisationInvites).where(
    and(
      eq(organisationInvites.organisationId, orgId),
      eq(organisationInvites.profileId, profileId),
      eq(organisationInvites.kind, "ownership"),
      notExists(
        db
          .select({ one: sql`1` })
          .from(senderMembership)
          .where(
            and(
              eq(senderMembership.organisationId, orgId),
              eq(senderMembership.profileId, profileId),
            ),
          ),
      ),
    ),
  );

/**
 * `orgId`'s admin-role invites, its offer among them, that its owner did not
 * send: only the owner sends those, so after the owner changes — an accepted
 * offer, a decline that passed it on — every one left is the old owner's.
 */
export const dropAdminInvitesOfFormerOwner = (db: OsnDb, orgId: string, guard?: SQL) =>
  db.delete(organisationInvites).where(
    and(
      eq(organisationInvites.organisationId, orgId),
      eq(organisationInvites.role, "admin"),
      guard,
      notExists(
        db
          .select({ one: sql`1` })
          .from(currentOwner)
          .where(
            and(
              eq(currentOwner.id, orgId),
              eq(currentOwner.ownerId, organisationInvites.invitedBy),
            ),
          ),
      ),
    ),
  );

/** Every invite of `orgId` while `deleting` holds: before its row is deleted. */
export const dropInvitesOfOrganisation = (db: OsnDb, orgId: string, deleting: SQL | undefined) =>
  db
    .delete(organisationInvites)
    .where(and(eq(organisationInvites.organisationId, orgId), deleting));

/** Every invite to or from `profileId` while `guard` holds: before the profile is deleted. */
export const dropInvitesOfProfile = (db: OsnDb, profileId: string, guard: SQL | undefined) =>
  db
    .delete(organisationInvites)
    .where(
      and(
        or(
          eq(organisationInvites.profileId, profileId),
          eq(organisationInvites.invitedBy, profileId),
        ),
        guard,
      ),
    );

/**
 * Every invite to or from a profile of `accountId` while `guard` holds: a
 * requested erasure, after which the person can no longer act and their
 * handles are redacted.
 */
export const dropInvitesOfAccount = (db: OsnDb, accountId: string, guard: SQL | undefined) => {
  const profiles = db.select({ id: users.id }).from(users).where(eq(users.accountId, accountId));
  return db
    .delete(organisationInvites)
    .where(
      and(
        or(
          inArray(organisationInvites.profileId, profiles),
          inArray(organisationInvites.invitedBy, profiles),
        ),
        guard,
      ),
    );
};

/** The invites between `a` and `b`, either way, while a block stands between them. */
export const dropInvitesBetweenBlocked = (db: OsnDb, a: string, b: string) =>
  db.delete(organisationInvites).where(
    and(
      or(
        and(eq(organisationInvites.profileId, a), eq(organisationInvites.invitedBy, b)),
        and(eq(organisationInvites.profileId, b), eq(organisationInvites.invitedBy, a)),
      ),
      exists(
        db
          .select({ one: sql`1` })
          .from(pairBlock)
          .where(
            or(
              and(eq(pairBlock.blockerId, a), eq(pairBlock.blockedId, b)),
              and(eq(pairBlock.blockerId, b), eq(pairBlock.blockedId, a)),
            ),
          ),
      ),
    ),
  );
