import { organisationInviteExpiresAt } from "@osn/db/organisation-invites";
import {
  accounts,
  blocks,
  organisationInvites,
  organisationMembers,
  organisations,
  users,
} from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { rowsChanged } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import {
  and,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  lte,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Effect } from "effect";

import { commitNamedBatch } from "../lib/batch";
import { bound } from "../lib/bound";
import { now, toDbDate, toEpochSeconds } from "../lib/clock";
import { withOrgMemberOp } from "../metrics";
import {
  adminOf,
  callerMembership,
  clampLimit,
  DatabaseError,
  genId,
  NotFoundError,
  OrgError,
  ownedOrganisation,
  ownerOf,
} from "./organisation-guards";
import {
  dropAdminInvitesOfFormerOwner,
  dropInvitesOfFormerAdmin,
  dropOfferToFormerMember,
} from "./organisation-invite-rules";

type OsnDb = DbService["db"];
type Role = "admin" | "member";

/** What an invite's email needs, once the invite is written. */
export interface InviteSent {
  readonly inviteeEmail: string;
  readonly inviteeHandle: string;
  readonly organisationHandle: string;
  readonly inviterHandle: string;
  readonly role: Role;
  /** Unix seconds. */
  readonly expiresAt: number;
}

/**
 * What an offer did: `offered`, with what its email needs; `not_owner`, for a
 * caller who does not own the organisation; `offer_pending`, when another
 * offer of the organisation was written at the same moment and this one was
 * not (only bun:sqlite, which does not run a batch as one, can interleave two).
 */
export type OfferOwnershipResult =
  | {
      readonly outcome: "offered";
      readonly recipientEmail: string;
      readonly recipientHandle: string;
      readonly recipientDisplayName: string | null;
      readonly organisationHandle: string;
      readonly ownerHandle: string;
      readonly createdAt: Date;
      /** Unix seconds. */
      readonly expiresAt: number;
    }
  | { readonly outcome: "not_owner" }
  | { readonly outcome: "offer_pending" };

/** One live invite or offer to a profile, as its invites list shows it. */
export interface MyInvite {
  readonly kind: "member" | "ownership";
  readonly role: Role;
  /** Unix seconds. */
  readonly expiresAt: number;
  readonly organisation: {
    readonly handle: string;
    readonly name: string;
    readonly avatarUrl: string | null;
  };
  readonly inviter: { readonly handle: string; readonly displayName: string | null };
}

/** One live invite or offer of an organisation, as its admins see it. */
export interface OrganisationInviteListing {
  readonly kind: "member" | "ownership";
  readonly role: Role;
  /** Unix seconds. */
  readonly expiresAt: number;
  readonly createdAt: Date;
  readonly invitee: { readonly handle: string; readonly displayName: string | null };
  readonly inviterHandle: string;
}

/** At most this many invites a profile's own list shows, newest first. */
export const MY_INVITES_LIMIT = 50;

const inviterProfile = alias(users, "inviter_profile");
const inviteeProfile = alias(users, "invitee_profile");
const targetMembership = alias(organisationMembers, "target_membership");
const targetProfile = alias(users, "target_profile");
const targetAccount = alias(accounts, "target_account");
const pairBlock = alias(blocks, "invite_block");
const liveCaller = alias(users, "live_caller");
const liveCallerAccount = alias(accounts, "live_caller_account");
const standingCaller = alias(users, "standing_caller");
const standingCallerAccount = alias(accounts, "standing_caller_account");
const standingCallerRow = alias(organisationMembers, "standing_caller_row");
const standingTarget = alias(users, "standing_target");
const standingTargetAccount = alias(accounts, "standing_target_account");
const standingTargetRow = alias(organisationMembers, "standing_target_row");
const standingInvite = alias(organisationInvites, "standing_invite");

const blockBetween = (db: OsnDb, a: string, b: SQL | string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(pairBlock)
      .where(
        or(
          and(eq(pairBlock.blockerId, a), sql`${pairBlock.blockedId} = ${b}`),
          and(sql`${pairBlock.blockerId} = ${b}`, eq(pairBlock.blockedId, a)),
        ),
      ),
  );

const memberOf = (db: OsnDb, orgId: string, profileId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(targetMembership)
      .where(
        and(eq(targetMembership.organisationId, orgId), eq(targetMembership.profileId, profileId)),
      ),
  );

const reachable = (db: OsnDb, targetId: string, callerId: string) =>
  and(
    exists(
      db
        .select({ one: sql`1` })
        .from(targetProfile)
        .innerJoin(targetAccount, eq(targetAccount.id, targetProfile.accountId))
        .where(and(eq(targetProfile.id, targetId), isNull(targetAccount.deletedAt))),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(pairBlock)
        .where(
          or(
            and(eq(pairBlock.blockerId, callerId), eq(pairBlock.blockedId, targetId)),
            and(eq(pairBlock.blockerId, targetId), eq(pairBlock.blockedId, callerId)),
          ),
        ),
    ),
  );

const callerLive = (db: OsnDb, callerId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(liveCaller)
      .innerJoin(liveCallerAccount, eq(liveCallerAccount.id, liveCaller.accountId))
      .where(and(eq(liveCaller.id, callerId), isNull(liveCallerAccount.deletedAt))),
  );

const tryDb = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new DatabaseError({ cause }) });

export function createOrganisationInviteService() {
  const readStanding = (orgId: string, callerId: string, targetId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [found] = yield* tryDb(() =>
        db
          .select({
            organisationHandle: organisations.handle,
            ownerId: organisations.ownerId,
            callerHandle: standingCaller.handle,
            callerDeletedAt: standingCallerAccount.deletedAt,
            callerRole: standingCallerRow.role,
            targetHandle: standingTarget.handle,
            targetDisplayName: standingTarget.displayName,
            targetEmail: standingTargetAccount.email,
            targetDeletedAt: standingTargetAccount.deletedAt,
            targetRole: standingTargetRow.role,
            inviteExpiresAt: standingInvite.expiresAt,
            blocked: sql<number>`${blockBetween(db, callerId, targetId)}`
              .mapWith(Number)
              .as("blocked"),
          })
          .from(organisations)
          .leftJoin(standingCaller, eq(standingCaller.id, callerId))
          .leftJoin(standingCallerAccount, eq(standingCallerAccount.id, standingCaller.accountId))
          .leftJoin(
            standingCallerRow,
            and(
              eq(standingCallerRow.organisationId, organisations.id),
              eq(standingCallerRow.profileId, callerId),
            ),
          )
          .leftJoin(standingTarget, eq(standingTarget.id, targetId))
          .leftJoin(standingTargetAccount, eq(standingTargetAccount.id, standingTarget.accountId))
          .leftJoin(
            standingTargetRow,
            and(
              eq(standingTargetRow.organisationId, organisations.id),
              eq(standingTargetRow.profileId, targetId),
            ),
          )
          .leftJoin(
            standingInvite,
            and(
              eq(standingInvite.organisationId, organisations.id),
              eq(standingInvite.profileId, targetId),
            ),
          )
          .where(eq(organisations.id, orgId))
          .limit(1),
      );
      return found ?? null;
    });

  type Standing = Effect.Success<ReturnType<typeof readStanding>>;

  const readCaller = (orgId: string, callerId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [found] = yield* tryDb(() =>
        db
          .select({ handle: users.handle, role: organisationMembers.role })
          .from(users)
          .leftJoin(
            organisationMembers,
            and(
              eq(organisationMembers.organisationId, orgId),
              eq(organisationMembers.profileId, users.id),
            ),
          )
          .where(eq(users.id, callerId))
          .limit(1),
      );
      return found ?? null;
    });

  const inviteRefusal = (
    standing: Standing,
    callerId: string,
    role: Role,
    at: Temporal.Instant,
  ): OrgError | NotFoundError | null => {
    if (!standing) return new NotFoundError({ message: "Organisation not found" });
    if (standing.callerRole !== "admin" || standing.callerDeletedAt !== null) {
      return new OrgError({ message: "Only admins can invite members" });
    }
    if (role === "admin" && standing.ownerId !== callerId) {
      return new OrgError({ message: "Only the owner can grant admin" });
    }
    if (standing.targetHandle === null)
      return new OrgError({ message: "Target profile not found" });
    if (standing.targetRole !== null) {
      return new OrgError({ message: "Profile is already a member" });
    }
    if (standing.targetDeletedAt !== null || standing.blocked !== 0) {
      return new OrgError({ message: "Target profile not found" });
    }
    if (standing.inviteExpiresAt !== null && standing.inviteExpiresAt > toEpochSeconds(at)) {
      return new OrgError({ message: "Profile is already invited" });
    }
    return null;
  };

  const inviteMember = (
    orgId: string,
    callerId: string,
    targetProfileId: string,
    role: Role,
  ): Effect.Effect<InviteSent, OrgError | NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const standing = yield* readStanding(orgId, callerId, targetProfileId);
      const at = now();
      const nowSec = toEpochSeconds(at);
      const createdAt = toDbDate(at);
      const refused = inviteRefusal(standing, callerId, role, at);
      if (refused) return yield* Effect.fail(refused);

      const expiresAt = organisationInviteExpiresAt(nowSec);
      const { inserted } = yield* tryDb(() =>
        commitNamedBatch(db, {
          expired: db
            .delete(organisationInvites)
            .where(
              and(
                eq(organisationInvites.organisationId, orgId),
                eq(organisationInvites.profileId, targetProfileId),
                lte(organisationInvites.expiresAt, nowSec),
              ),
            ),
          inserted: db
            .insert(organisationInvites)
            .select(
              db
                .select({
                  id: bound(genId("orgi_"), organisationInvites.id),
                  organisationId: bound(orgId, organisationInvites.organisationId),
                  profileId: bound(targetProfileId, organisationInvites.profileId),
                  invitedBy: bound(callerId, organisationInvites.invitedBy),
                  kind: bound("member", organisationInvites.kind),
                  role: bound(role, organisationInvites.role),
                  createdAt: bound(createdAt, organisationInvites.createdAt),
                  expiresAt: bound(expiresAt, organisationInvites.expiresAt),
                })
                .from(callerMembership)
                .where(
                  and(
                    eq(callerMembership.organisationId, orgId),
                    eq(callerMembership.profileId, callerId),
                    eq(callerMembership.role, "admin"),
                    role === "admin" ? ownerOf(db, orgId, callerId) : undefined,
                    notExists(
                      db
                        .select({ one: sql`1` })
                        .from(targetMembership)
                        .where(
                          and(
                            eq(targetMembership.organisationId, orgId),
                            eq(targetMembership.profileId, targetProfileId),
                          ),
                        ),
                    ),
                    reachable(db, targetProfileId, callerId),
                    callerLive(db, callerId),
                  ),
                ),
            )
            .onConflictDoNothing({
              target: [organisationInvites.organisationId, organisationInvites.profileId],
            })
            .returning({ id: organisationInvites.id }),
        }),
      );
      if (inserted.length === 0) {
        const current = yield* readStanding(orgId, callerId, targetProfileId);
        return yield* Effect.fail(
          inviteRefusal(current, callerId, role, now()) ??
            new OrgError({ message: "Profile is already invited" }),
        );
      }

      const sent = standing!;
      return {
        inviteeEmail: sent.targetEmail!,
        inviteeHandle: sent.targetHandle!,
        organisationHandle: sent.organisationHandle,
        inviterHandle: sent.callerHandle!,
        role,
        expiresAt,
      };
    }).pipe(withOrgMemberOp("invite"));

  const listMyInvites = (profileId: string): Effect.Effect<MyInvite[], DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* tryDb(() =>
        db
          .select({
            kind: organisationInvites.kind,
            role: organisationInvites.role,
            expiresAt: organisationInvites.expiresAt,
            orgHandle: sql<string>`${organisations.handle}`.as("org_handle"),
            orgName: organisations.name,
            orgAvatarUrl: organisations.avatarUrl,
            inviterHandle: sql<string>`${inviterProfile.handle}`.as("inviter_handle"),
            inviterDisplayName: sql<string | null>`${inviterProfile.displayName}`.as(
              "inviter_display_name",
            ),
          })
          .from(organisationInvites)
          .innerJoin(organisations, eq(organisations.id, organisationInvites.organisationId))
          .innerJoin(inviterProfile, eq(inviterProfile.id, organisationInvites.invitedBy))
          .where(
            and(
              eq(organisationInvites.profileId, profileId),
              gt(organisationInvites.expiresAt, toEpochSeconds(now())),
              or(
                eq(organisationInvites.kind, "member"),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(targetMembership)
                    .where(
                      and(
                        eq(targetMembership.organisationId, organisationInvites.organisationId),
                        eq(targetMembership.profileId, profileId),
                      ),
                    ),
                ),
              ),
            ),
          )
          .orderBy(desc(organisationInvites.createdAt), desc(organisationInvites.id))
          .limit(MY_INVITES_LIMIT),
      );
      return rows.map((row) => ({
        kind: row.kind,
        role: row.role,
        expiresAt: row.expiresAt,
        organisation: { handle: row.orgHandle, name: row.orgName, avatarUrl: row.orgAvatarUrl },
        inviter: { handle: row.inviterHandle, displayName: row.inviterDisplayName },
      }));
    }).pipe(Effect.withSpan("org.invite.list_mine"));

  const listOrgInvites = (
    orgId: string,
    callerId: string,
    options: { limit?: number; offset?: number } = {},
  ): Effect.Effect<OrganisationInviteListing[] | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const caller = yield* readCaller(orgId, callerId);
      if (caller?.role !== "admin") return null;
      const rows = yield* tryDb(() =>
        db
          .select({
            kind: organisationInvites.kind,
            role: organisationInvites.role,
            expiresAt: organisationInvites.expiresAt,
            createdAt: organisationInvites.createdAt,
            inviteeHandle: sql<string>`${inviteeProfile.handle}`.as("invitee_handle"),
            inviteeDisplayName: sql<string | null>`${inviteeProfile.displayName}`.as(
              "invitee_display_name",
            ),
            inviterHandle: sql<string>`${inviterProfile.handle}`.as("inviter_handle"),
          })
          .from(organisationInvites)
          .innerJoin(inviteeProfile, eq(inviteeProfile.id, organisationInvites.profileId))
          .innerJoin(inviterProfile, eq(inviterProfile.id, organisationInvites.invitedBy))
          .where(
            and(
              eq(organisationInvites.organisationId, orgId),
              gt(organisationInvites.expiresAt, toEpochSeconds(now())),
            ),
          )
          .orderBy(desc(organisationInvites.createdAt), desc(organisationInvites.id))
          .limit(clampLimit(options.limit))
          .offset(options.offset ?? 0),
      );
      return rows.map((row) => ({
        kind: row.kind,
        role: row.role,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        invitee: { handle: row.inviteeHandle, displayName: row.inviteeDisplayName },
        inviterHandle: row.inviterHandle,
      }));
    }).pipe(Effect.withSpan("org.invite.list"));

  const notFound = () => new NotFoundError({ message: "Invite not found" });

  const acceptInvite = (
    orgId: string,
    profileId: string,
  ): Effect.Effect<{ kind: "member" | "ownership" }, NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const at = now();
      const nowSec = toEpochSeconds(at);
      const memberInvite = and(
        eq(organisationInvites.organisationId, orgId),
        eq(organisationInvites.profileId, profileId),
        eq(organisationInvites.kind, "member"),
      );
      const { joined, moved } = yield* tryDb(() =>
        commitNamedBatch(db, {
          joined: db
            .insert(organisationMembers)
            .select(
              db
                .select({
                  id: bound(genId("orgm_"), organisationMembers.id),
                  organisationId: organisationInvites.organisationId,
                  profileId: organisationInvites.profileId,
                  role: organisationInvites.role,
                  createdAt: bound(toDbDate(at), organisationMembers.createdAt),
                })
                .from(organisationInvites)
                .where(and(memberInvite, gt(organisationInvites.expiresAt, nowSec))),
            )
            .onConflictDoNothing({
              target: [organisationMembers.organisationId, organisationMembers.profileId],
            })
            .returning({ id: organisationMembers.id }),
          spent: db
            .delete(organisationInvites)
            .where(and(memberInvite, memberOf(db, orgId, profileId))),
          moved: db
            .update(organisations)
            .set({ ownerId: profileId, ownerInheritedAt: null, updatedAt: toDbDate(at) })
            .where(
              and(
                eq(organisations.id, orgId),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(organisationInvites)
                    .where(
                      and(
                        eq(organisationInvites.organisationId, organisations.id),
                        eq(organisationInvites.profileId, profileId),
                        eq(organisationInvites.kind, "ownership"),
                        gt(organisationInvites.expiresAt, nowSec),
                        eq(organisationInvites.invitedBy, organisations.ownerId),
                      ),
                    ),
                ),
                memberOf(db, orgId, profileId),
              ),
            )
            .returning({ id: organisations.id }),
          promoted: db
            .update(organisationMembers)
            .set({ role: "admin" })
            .where(
              and(
                eq(organisationMembers.organisationId, orgId),
                eq(organisationMembers.profileId, profileId),
                ownerOf(db, orgId, profileId),
              ),
            ),
          handed: dropAdminInvitesOfFormerOwner(db, orgId, ownerOf(db, orgId, profileId)),
        }),
      );
      if (joined.length > 0) return { kind: "member" } as const;
      if (moved.length > 0) return { kind: "ownership" } as const;
      return yield* Effect.fail(notFound());
    }).pipe(withOrgMemberOp("accept"));

  const standingOffer = (
    orgId: string,
  ): Effect.Effect<OrganisationInviteListing | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [row] = yield* tryDb(() =>
        db
          .select({
            expiresAt: organisationInvites.expiresAt,
            createdAt: organisationInvites.createdAt,
            inviteeHandle: sql<string>`${inviteeProfile.handle}`.as("invitee_handle"),
            inviteeDisplayName: sql<string | null>`${inviteeProfile.displayName}`.as(
              "invitee_display_name",
            ),
            inviterHandle: sql<string>`${inviterProfile.handle}`.as("inviter_handle"),
          })
          .from(organisationInvites)
          .innerJoin(inviteeProfile, eq(inviteeProfile.id, organisationInvites.profileId))
          .innerJoin(inviterProfile, eq(inviterProfile.id, organisationInvites.invitedBy))
          .where(
            and(
              eq(organisationInvites.organisationId, orgId),
              eq(organisationInvites.kind, "ownership"),
              gt(organisationInvites.expiresAt, toEpochSeconds(now())),
            ),
          )
          .limit(1),
      );
      if (!row) return null;
      return {
        kind: "ownership",
        role: "admin",
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        invitee: { handle: row.inviteeHandle, displayName: row.inviteeDisplayName },
        inviterHandle: row.inviterHandle,
      } as const;
    }).pipe(Effect.withSpan("org.invite.offer"));

  const declineInvite = (
    orgId: string,
    profileId: string,
  ): Effect.Effect<void, NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const declined = yield* tryDb(() =>
        db
          .delete(organisationInvites)
          .where(
            and(
              eq(organisationInvites.organisationId, orgId),
              eq(organisationInvites.profileId, profileId),
              gt(organisationInvites.expiresAt, toEpochSeconds(now())),
            ),
          )
          .returning({ id: organisationInvites.id }),
      );
      if (declined.length === 0) return yield* Effect.fail(notFound());
    }).pipe(withOrgMemberOp("decline"));

  const readWithdrawStanding = (orgId: string, callerId: string, targetId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [found] = yield* tryDb(() =>
        db
          .select({
            ownerId: organisations.ownerId,
            callerRole: standingCallerRow.role,
            inviteRole: standingInvite.role,
          })
          .from(organisations)
          .leftJoin(
            standingCallerRow,
            and(
              eq(standingCallerRow.organisationId, organisations.id),
              eq(standingCallerRow.profileId, callerId),
            ),
          )
          .leftJoin(
            standingInvite,
            and(
              eq(standingInvite.organisationId, organisations.id),
              eq(standingInvite.profileId, targetId),
              gt(standingInvite.expiresAt, toEpochSeconds(now())),
            ),
          )
          .where(eq(organisations.id, orgId))
          .limit(1),
      );
      if (!found) return new NotFoundError({ message: "Organisation not found" });
      if (found.callerRole !== "admin") {
        return new OrgError({ message: "Only admins can withdraw invites" });
      }
      if (found.inviteRole === null) return notFound();
      if (found.inviteRole === "admin" && found.ownerId !== callerId) {
        return new OrgError({ message: "Only the owner can withdraw an admin invite" });
      }
      return { standing: "allowed", isOwner: found.ownerId === callerId } as const;
    });

  const withdrawInvite = (
    orgId: string,
    callerId: string,
    targetProfileId: string,
  ): Effect.Effect<void, OrgError | NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const standing = yield* readWithdrawStanding(orgId, callerId, targetProfileId);
      if (!("standing" in standing)) return yield* Effect.fail(standing);
      const withdrawn = yield* tryDb(() =>
        db
          .delete(organisationInvites)
          .where(
            and(
              eq(organisationInvites.organisationId, orgId),
              eq(organisationInvites.profileId, targetProfileId),
              gt(organisationInvites.expiresAt, toEpochSeconds(now())),
              standing.isOwner
                ? ownerOf(db, orgId, callerId)
                : and(eq(organisationInvites.role, "member"), adminOf(db, orgId, callerId)),
            ),
          )
          .returning({ id: organisationInvites.id }),
      );
      if (withdrawn.length === 0) {
        const current = yield* readWithdrawStanding(orgId, callerId, targetProfileId);
        return yield* Effect.fail("standing" in current ? notFound() : current);
      }
    }).pipe(withOrgMemberOp("withdraw"));

  const leaveOrganisation = (
    orgId: string,
    profileId: string,
  ): Effect.Effect<void, OrgError | NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const leaveRefusal = (found: { ownerId: string; role: Role | null } | null) => {
        if (!found) return new NotFoundError({ message: "Organisation not found" });
        if (found.ownerId === profileId) {
          return new OrgError({ message: "The owner cannot leave" });
        }
        if (found.role === null) return new NotFoundError({ message: "Member not found" });
        return null;
      };
      const standing = () =>
        tryDb(() =>
          db
            .select({ ownerId: organisations.ownerId, role: standingCallerRow.role })
            .from(organisations)
            .leftJoin(
              standingCallerRow,
              and(
                eq(standingCallerRow.organisationId, organisations.id),
                eq(standingCallerRow.profileId, profileId),
              ),
            )
            .where(eq(organisations.id, orgId))
            .limit(1),
        ).pipe(Effect.map(([found]) => found ?? null));

      const refused = leaveRefusal(yield* standing());
      if (refused) return yield* Effect.fail(refused);

      const { left } = yield* tryDb(() =>
        commitNamedBatch(db, {
          left: db.delete(organisationMembers).where(
            and(
              eq(organisationMembers.organisationId, orgId),
              eq(organisationMembers.profileId, profileId),
              notExists(
                db
                  .select({ one: sql`1` })
                  .from(ownedOrganisation)
                  .where(
                    and(eq(ownedOrganisation.id, orgId), eq(ownedOrganisation.ownerId, profileId)),
                  ),
              ),
            ),
          ),
          sent: dropInvitesOfFormerAdmin(db, orgId, profileId),
          offer: dropOfferToFormerMember(db, orgId, profileId),
        }),
      );
      if (rowsChanged(left) === 0) {
        return yield* Effect.fail(
          leaveRefusal(yield* standing()) ?? new NotFoundError({ message: "Member not found" }),
        );
      }
    }).pipe(withOrgMemberOp("leave"));

  const offerRefusal = (standing: Standing, callerId: string, targetId: string) => {
    if (!standing) return new NotFoundError({ message: "Organisation not found" });
    if (standing.ownerId !== callerId || standing.callerDeletedAt !== null) return "not_owner";
    if (
      targetId === callerId ||
      standing.targetHandle === null ||
      standing.targetRole === null ||
      standing.targetDeletedAt !== null ||
      standing.blocked !== 0
    ) {
      return new NotFoundError({ message: "Member not found" });
    }
    return null;
  };

  const offerOwnership = (
    orgId: string,
    callerId: string,
    targetProfileId: string,
  ): Effect.Effect<OfferOwnershipResult, NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const standing = yield* readStanding(orgId, callerId, targetProfileId);
      const refused = offerRefusal(standing, callerId, targetProfileId);
      if (refused === "not_owner") return { outcome: "not_owner" } as const;
      if (refused) return yield* Effect.fail(refused);

      const at = now();
      const createdAt = toDbDate(at.round({ smallestUnit: "second", roundingMode: "floor" }));
      const expiresAt = organisationInviteExpiresAt(toEpochSeconds(at));
      const offerStands = and(
        memberOf(db, orgId, targetProfileId),
        reachable(db, targetProfileId, callerId),
        callerLive(db, callerId),
      );
      const { offered } = yield* tryDb(() =>
        commitNamedBatch(db, {
          replaced: db
            .delete(organisationInvites)
            .where(
              and(
                eq(organisationInvites.organisationId, orgId),
                eq(organisationInvites.kind, "ownership"),
                ownerOf(db, orgId, callerId),
                offerStands,
              ),
            ),
          offered: db
            .insert(organisationInvites)
            .select(
              db
                .select({
                  id: bound(genId("orgi_"), organisationInvites.id),
                  organisationId: bound(orgId, organisationInvites.organisationId),
                  profileId: bound(targetProfileId, organisationInvites.profileId),
                  invitedBy: bound(callerId, organisationInvites.invitedBy),
                  kind: bound("ownership", organisationInvites.kind),
                  role: bound("admin", organisationInvites.role),
                  createdAt: bound(createdAt, organisationInvites.createdAt),
                  expiresAt: bound(expiresAt, organisationInvites.expiresAt),
                })
                .from(ownedOrganisation)
                .where(
                  and(
                    eq(ownedOrganisation.id, orgId),
                    eq(ownedOrganisation.ownerId, callerId),
                    offerStands,
                  ),
                ),
            )
            .onConflictDoNothing()
            .returning({ id: organisationInvites.id }),
        }),
      );
      if (offered.length === 0) {
        const current = offerRefusal(
          yield* readStanding(orgId, callerId, targetProfileId),
          callerId,
          targetProfileId,
        );
        if (current === "not_owner") return { outcome: "not_owner" } as const;
        if (current) return yield* Effect.fail(current);
        return { outcome: "offer_pending" } as const;
      }
      const sent = standing!;
      return {
        outcome: "offered",
        recipientEmail: sent.targetEmail!,
        recipientHandle: sent.targetHandle!,
        recipientDisplayName: sent.targetDisplayName,
        organisationHandle: sent.organisationHandle,
        ownerHandle: sent.callerHandle!,
        createdAt,
        expiresAt,
      } as const;
    }).pipe(withOrgMemberOp("offer_ownership"));

  return {
    inviteMember,
    listMyInvites,
    listOrgInvites,
    acceptInvite,
    declineInvite,
    withdrawInvite,
    leaveOrganisation,
    offerOwnership,
    standingOffer,
  };
}

/**
 * The live invites and offers the profiles of `accountId` sent or received:
 * what requesting the account's deletion would drop for good.
 */
export const countPendingInvitesOfAccount = (
  accountId: string,
): Effect.Effect<number, DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const profiles = db.select({ id: users.id }).from(users).where(eq(users.accountId, accountId));
    const [row] = yield* tryDb(() =>
      db
        .select({ n: count() })
        .from(organisationInvites)
        .where(
          and(
            gt(organisationInvites.expiresAt, toEpochSeconds(now())),
            or(
              inArray(organisationInvites.profileId, profiles),
              inArray(organisationInvites.invitedBy, profiles),
            ),
          ),
        ),
    );
    return row?.n ?? 0;
  }).pipe(Effect.withSpan("org.invite.count_of_account"));
