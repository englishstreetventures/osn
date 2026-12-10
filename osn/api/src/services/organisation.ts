import { accounts, organisations, organisationMembers, users } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { commitBatch, driverErrorText, rowsChanged } from "@shared/db-utils";
import { and, eq, exists, gt, isNotNull, sql } from "drizzle-orm";
import { alias, unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { canBatch } from "../lib/batch";
import { bound } from "../lib/bound";
import { handleArms, type HeldHandleDigest } from "../lib/handle-hold";
import { withOrgMemberOp, withOrgOp } from "../metrics";
import { isReservedHandle } from "./auth/constants";
import { queueBillingForgets } from "./organisation-billing";
import { OWNERSHIP_DECLINE_WINDOW_SECONDS, successorRow } from "./organisation-succession";

class OrgError extends Data.TaggedError("OrgError")<{
  readonly message: string;
}> {}

class NotFoundError extends Data.TaggedError("NotFoundError")<{
  readonly message: string;
}> {}

class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {}

interface ListOptions {
  limit?: number;
  offset?: number;
}

function genId(prefix: string): string {
  return prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

function now(): Date {
  return new Date();
}

function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? 50, 1), 100);
}

const callerMembership = alias(organisationMembers, "caller_membership");

const adminOf = (db: DbService["db"], orgId: string, profileId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(callerMembership)
      .where(
        and(
          eq(callerMembership.organisationId, orgId),
          eq(callerMembership.profileId, profileId),
          eq(callerMembership.role, "admin"),
        ),
      ),
  );

const ownedOrganisation = alias(organisations, "owned_organisation");

const ownerOf = (db: DbService["db"], orgId: string, profileId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(ownedOrganisation)
      .where(and(eq(ownedOrganisation.id, orgId), eq(ownedOrganisation.ownerId, profileId))),
  );

/** What a decline did, or why it did nothing. */
export type DeclineOwnershipResult =
  | {
      readonly outcome: "passed";
      readonly handle: string;
      readonly newOwnerEmail: string | null;
      readonly declineUntil: number;
    }
  | { readonly outcome: "deleted"; readonly orgId: string }
  | { readonly outcome: "not_owner" }
  | { readonly outcome: "not_declinable" }
  | { readonly outcome: "not_found" };

/** Whether the caller may decline an organisation now; see `declineOwnershipStatus`. */
export type DeclineOwnershipStatus =
  | { readonly outcome: "declinable"; readonly declineUntil: number }
  | { readonly outcome: "not_owner" }
  | { readonly outcome: "not_declinable" }
  | { readonly outcome: "not_found" };

export interface OrganisationServiceOptions {
  /**
   * The `handle_holds` digest (`auth.heldHandleDigest`). `createOrganisation`
   * needs it and dies without it; a service that never creates, such as the
   * internal organisation routes', is built without it.
   */
  readonly heldHandleDigest?: HeldHandleDigest;
}

export function createOrganisationService({ heldHandleDigest }: OrganisationServiceOptions = {}) {
  const readOrganisation = (orgId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      return yield* Effect.tryPromise({
        try: () =>
          db
            .select({ id: organisations.id, ownerId: organisations.ownerId })
            .from(organisations)
            .where(eq(organisations.id, orgId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
    });

  const readAdmin = (orgId: string, profileId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      return yield* Effect.tryPromise({
        try: () =>
          db
            .select({ id: organisationMembers.id })
            .from(organisationMembers)
            .where(
              and(
                eq(organisationMembers.organisationId, orgId),
                eq(organisationMembers.profileId, profileId),
                eq(organisationMembers.role, "admin"),
              ),
            )
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
    });

  const readMembership = (orgId: string, profileId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      return yield* Effect.tryPromise({
        try: () =>
          db
            .select({ role: organisationMembers.role })
            .from(organisationMembers)
            .where(
              and(
                eq(organisationMembers.organisationId, orgId),
                eq(organisationMembers.profileId, profileId),
              ),
            )
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
    });

  const createOrganisation = (
    ownerId: string,
    handle: string,
    name: string,
    description?: string,
  ): Effect.Effect<typeof organisations.$inferSelect, OrgError | DatabaseError, Db> =>
    Effect.gen(function* () {
      if (!heldHandleDigest) {
        return yield* Effect.die(new Error("createOrganisation needs the heldHandleDigest option"));
      }
      const { db } = yield* Db;

      if (isReservedHandle(handle)) {
        return yield* Effect.fail(new OrgError({ message: "Handle unavailable" }));
      }

      const [spokenFor, ownerRows] = yield* Effect.tryPromise({
        try: () => {
          const [profile, organisation, hold] = handleArms(db, heldHandleDigest, handle);
          return Promise.all([
            unionAll(profile, organisation, hold),
            db.select({ id: users.id }).from(users).where(eq(users.id, ownerId)).limit(1),
          ]);
        },
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (spokenFor.length > 0) {
        return yield* Effect.fail(new OrgError({ message: "Handle unavailable" }));
      }

      if (ownerRows.length === 0) {
        return yield* Effect.fail(new OrgError({ message: "Owner not found" }));
      }

      const ts = now();
      const orgId = genId("org_");
      const desc = description ?? null;

      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            db.insert(organisations).values({
              id: orgId,
              handle,
              name,
              description: desc,
              avatarUrl: null,
              ownerId,
              createdAt: ts,
              updatedAt: ts,
            }),
            db.insert(organisationMembers).values({
              id: genId("orgm_"),
              organisationId: orgId,
              profileId: ownerId,
              role: "admin",
              createdAt: ts,
            }),
          ]),
        catch: (cause) => {
          const msg = driverErrorText(cause);
          if (msg.includes("UNIQUE constraint failed")) {
            return new OrgError({ message: "Handle unavailable" });
          }
          return new DatabaseError({ cause });
        },
      });

      return {
        id: orgId,
        handle,
        name,
        description: desc,
        avatarUrl: null,
        ownerId,
        ownerInheritedAt: null,
        createdAt: ts,
        updatedAt: ts,
      };
    }).pipe(withOrgOp("create"));

  const getOrganisation = (
    orgId: string,
  ): Effect.Effect<typeof organisations.$inferSelect, NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () => db.select().from(organisations).where(eq(organisations.id, orgId)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (rows.length === 0) {
        return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
      }

      return rows[0];
    }).pipe(Effect.withSpan("org.get"));

  const getOrganisationByHandle = (
    handle: string,
  ): Effect.Effect<typeof organisations.$inferSelect | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () => db.select().from(organisations).where(eq(organisations.handle, handle)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });

      return rows.length > 0 ? rows[0] : null;
    }).pipe(Effect.withSpan("org.get_by_handle"));

  const updateOrganisation = (
    orgId: string,
    callerId: string,
    updates: { name?: string; description?: string },
  ): Effect.Effect<
    typeof organisations.$inferSelect,
    OrgError | NotFoundError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;

      const [orgRows, memberRows] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () => db.select().from(organisations).where(eq(organisations.id, orgId)).limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () =>
              db
                .select()
                .from(organisationMembers)
                .where(
                  and(
                    eq(organisationMembers.organisationId, orgId),
                    eq(organisationMembers.profileId, callerId),
                    eq(organisationMembers.role, "admin"),
                  ),
                )
                .limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
        ],
        { concurrency: 2 },
      );

      if (orgRows.length === 0) {
        return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
      }

      if (memberRows.length === 0) {
        return yield* Effect.fail(
          new OrgError({ message: "Only admins can update the organisation" }),
        );
      }

      const ts = now();
      const setClause: Partial<typeof organisations.$inferInsert> = { updatedAt: ts };
      if (updates.name !== undefined) setClause.name = updates.name;
      if (updates.description !== undefined) setClause.description = updates.description;

      const updated = yield* Effect.tryPromise({
        try: () =>
          db
            .update(organisations)
            .set(setClause)
            .where(and(eq(organisations.id, orgId), adminOf(db, orgId, callerId))),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (rowsChanged(updated) === 0) {
        if ((yield* readOrganisation(orgId)).length === 0) {
          return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
        }
        return yield* Effect.fail(
          new OrgError({ message: "Only admins can update the organisation" }),
        );
      }

      const org = orgRows[0];
      return {
        ...org,
        name: updates.name ?? org.name,
        description: updates.description ?? org.description,
        updatedAt: ts,
      };
    }).pipe(withOrgOp("update"));

  const deleteOrganisation = (
    orgId: string,
    callerId: string,
  ): Effect.Effect<void, OrgError | NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;

      const orgRows = yield* Effect.tryPromise({
        try: () => db.select().from(organisations).where(eq(organisations.id, orgId)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (orgRows.length === 0) {
        return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
      }

      if (orgRows[0].ownerId !== callerId) {
        return yield* Effect.fail(
          new OrgError({ message: "Only the owner can delete the organisation" }),
        );
      }

      const dropMembers = db
        .delete(organisationMembers)
        .where(and(eq(organisationMembers.organisationId, orgId), ownerOf(db, orgId, callerId)));
      const deleting = and(eq(organisations.id, orgId), eq(organisations.ownerId, callerId));
      const queueForget = queueBillingForgets(db, deleting, Math.floor(Date.now() / 1_000));
      const dropOrganisation = db
        .delete(organisations)
        .where(deleting)
        .returning({ id: organisations.id });
      const gone = yield* Effect.tryPromise({
        try: async () => {
          if (canBatch(db)) {
            const [, , dropped] = await db.batch([dropMembers, queueForget, dropOrganisation]);
            return dropped;
          }
          await dropMembers;
          await queueForget;
          return await dropOrganisation;
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (gone.length === 0) {
        const [orgNow] = yield* readOrganisation(orgId);
        if (!orgNow) {
          return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
        }
        return yield* Effect.fail(
          new OrgError({ message: "Only the owner can delete the organisation" }),
        );
      }
    }).pipe(withOrgOp("delete"));

  const readDeclineStanding = (handle: string, callerId: string, nowSec: number) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [found] = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              orgId: organisations.id,
              ownerId: organisations.ownerId,
              ownerInheritedAt: organisations.ownerInheritedAt,
              handle: organisations.handle,
              callerAccountId: users.accountId,
            })
            .from(organisations)
            .leftJoin(users, eq(users.id, callerId))
            .where(eq(organisations.handle, handle))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (!found) return { outcome: "not_found" } as const;
      if (found.ownerId !== callerId || found.callerAccountId === null) {
        return { outcome: "not_owner" } as const;
      }
      const cutoff = nowSec - OWNERSHIP_DECLINE_WINDOW_SECONDS;
      if (found.ownerInheritedAt === null || found.ownerInheritedAt <= cutoff) {
        return { outcome: "not_declinable" } as const;
      }
      return {
        outcome: "declinable",
        orgId: found.orgId,
        handle: found.handle,
        accountId: found.callerAccountId,
        declineUntil: found.ownerInheritedAt + OWNERSHIP_DECLINE_WINDOW_SECONDS,
      } as const;
    });

  const declineOwnershipStatus = (
    handle: string,
    callerId: string,
  ): Effect.Effect<DeclineOwnershipStatus, DatabaseError, Db> =>
    readDeclineStanding(handle, callerId, Math.floor(Date.now() / 1_000)).pipe(
      Effect.map((standing) =>
        standing.outcome === "declinable"
          ? ({ outcome: "declinable", declineUntil: standing.declineUntil } as const)
          : standing,
      ),
    );

  const declineOwnership = (
    handle: string,
    callerId: string,
  ): Effect.Effect<DeclineOwnershipResult, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const nowSec = Math.floor(Date.now() / 1_000);
      const cutoff = nowSec - OWNERSHIP_DECLINE_WINDOW_SECONDS;

      const standing = yield* readDeclineStanding(handle, callerId, nowSec);
      if (standing.outcome !== "declinable") return standing;
      const { orgId, accountId } = standing;

      const held = and(
        eq(ownedOrganisation.id, orgId),
        eq(ownedOrganisation.ownerId, callerId),
        gt(ownedOrganisation.ownerInheritedAt, cutoff),
      );
      const stillHeld = exists(
        db
          .select({ one: sql`1` })
          .from(ownedOrganisation)
          .where(held),
      );
      const next = successorRow("profile_id", organisations.id, accountId);
      const declining = and(
        eq(organisations.id, orgId),
        eq(organisations.ownerId, callerId),
        gt(organisations.ownerInheritedAt, cutoff),
      );

      const statements = [
        db
          .delete(organisationMembers)
          .where(
            and(
              eq(organisationMembers.organisationId, orgId),
              eq(organisationMembers.profileId, callerId),
              stillHeld,
            ),
          ),
        db
          .update(organisationMembers)
          .set({ role: "admin" })
          .where(
            and(
              eq(organisationMembers.organisationId, orgId),
              eq(organisationMembers.role, "member"),
              eq(organisationMembers.id, successorRow("id", sql`${orgId}`, accountId)),
              stillHeld,
            ),
          ),
        db
          .update(organisations)
          .set({ ownerId: next, ownerInheritedAt: nowSec, updatedAt: new Date(nowSec * 1_000) })
          .where(
            and(
              eq(organisations.id, orgId),
              eq(organisations.ownerId, callerId),
              gt(organisations.ownerInheritedAt, cutoff),
              isNotNull(next),
            ),
          )
          .returning({ ownerId: organisations.ownerId }),
        db
          .delete(organisationMembers)
          .where(and(eq(organisationMembers.organisationId, orgId), stillHeld)),
        queueBillingForgets(db, declining, nowSec),
        db.delete(organisations).where(declining).returning({ id: organisations.id }),
        db
          .select({ ownerId: organisations.ownerId, email: accounts.email })
          .from(organisations)
          .leftJoin(users, eq(users.id, organisations.ownerId))
          .leftJoin(accounts, eq(accounts.id, users.accountId))
          .where(eq(organisations.id, orgId))
          .limit(1),
      ] as const;

      const [leave, promote, transfer, dropMemberships, queueForget, dropOrganisation, ownerNow] =
        statements;
      const { passed, deleted, after } = yield* Effect.tryPromise({
        try: async () => {
          if (canBatch(db)) {
            const [, , moved, , , gone, owner] = await db.batch([
              leave,
              promote,
              transfer,
              dropMemberships,
              queueForget,
              dropOrganisation,
              ownerNow,
            ]);
            return { passed: moved, deleted: gone, after: owner };
          }
          await leave;
          await promote;
          const moved = await transfer;
          await dropMemberships;
          await queueForget;
          const gone = await dropOrganisation;
          const owner = await ownerNow;
          return { passed: moved, deleted: gone, after: owner };
        },
        catch: (cause) => new DatabaseError({ cause }),
      });

      const [ownerAfter] = after;
      if (passed.length > 0) {
        return {
          outcome: "passed",
          handle: standing.handle,
          newOwnerEmail: ownerAfter?.email || null,
          declineUntil: nowSec + OWNERSHIP_DECLINE_WINDOW_SECONDS,
        } as const;
      }
      if (deleted.length > 0) return { outcome: "deleted", orgId } as const;
      if (!ownerAfter) return { outcome: "not_found" } as const;
      if (ownerAfter.ownerId !== callerId) return { outcome: "not_owner" } as const;
      return { outcome: "not_declinable" } as const;
    }).pipe(withOrgOp("decline_ownership"));

  const listProfileOrganisations = (
    profileId: string,
    options: ListOptions = {},
  ): Effect.Effect<(typeof organisations.$inferSelect)[], DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const limit = clampLimit(options.limit);
      const offset = options.offset ?? 0;

      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: organisations.id,
              handle: organisations.handle,
              name: organisations.name,
              description: organisations.description,
              avatarUrl: organisations.avatarUrl,
              ownerId: organisations.ownerId,
              ownerInheritedAt: organisations.ownerInheritedAt,
              createdAt: organisations.createdAt,
              updatedAt: organisations.updatedAt,
            })
            .from(organisationMembers)
            .innerJoin(organisations, eq(organisationMembers.organisationId, organisations.id))
            .where(eq(organisationMembers.profileId, profileId))
            .limit(limit)
            .offset(offset),
        catch: (cause) => new DatabaseError({ cause }),
      });

      return rows;
    }).pipe(Effect.withSpan("org.list_by_profile"));

  const addMember = (
    orgId: string,
    callerId: string,
    targetProfileId: string,
    role: "admin" | "member",
  ): Effect.Effect<void, OrgError | NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;

      const [orgRows, callerMember, targetRows, existing] = yield* Effect.tryPromise({
        try: () =>
          Promise.all([
            db.select().from(organisations).where(eq(organisations.id, orgId)).limit(1),
            db
              .select()
              .from(organisationMembers)
              .where(
                and(
                  eq(organisationMembers.organisationId, orgId),
                  eq(organisationMembers.profileId, callerId),
                  eq(organisationMembers.role, "admin"),
                ),
              )
              .limit(1),
            db.select({ id: users.id }).from(users).where(eq(users.id, targetProfileId)).limit(1),
            db
              .select()
              .from(organisationMembers)
              .where(
                and(
                  eq(organisationMembers.organisationId, orgId),
                  eq(organisationMembers.profileId, targetProfileId),
                ),
              )
              .limit(1),
          ]),
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (orgRows.length === 0) {
        return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
      }
      if (callerMember.length === 0) {
        return yield* Effect.fail(new OrgError({ message: "Only admins can add members" }));
      }
      if (role === "admin" && orgRows[0].ownerId !== callerId) {
        return yield* Effect.fail(new OrgError({ message: "Only the owner can grant admin" }));
      }
      if (targetRows.length === 0) {
        return yield* Effect.fail(new OrgError({ message: "Target profile not found" }));
      }
      if (existing.length > 0) {
        return yield* Effect.fail(new OrgError({ message: "Profile is already a member" }));
      }

      const inserted = yield* Effect.tryPromise({
        try: () =>
          db
            .insert(organisationMembers)
            .select(
              db
                .select({
                  id: bound(genId("orgm_"), organisationMembers.id),
                  organisationId: bound(orgId, organisationMembers.organisationId),
                  profileId: bound(targetProfileId, organisationMembers.profileId),
                  role: bound(role, organisationMembers.role),
                  createdAt: bound(now(), organisationMembers.createdAt),
                })
                .from(callerMembership)
                .where(
                  and(
                    eq(callerMembership.organisationId, orgId),
                    eq(callerMembership.profileId, callerId),
                    eq(callerMembership.role, "admin"),
                  ),
                ),
            )
            .onConflictDoNothing({
              target: [organisationMembers.organisationId, organisationMembers.profileId],
            }),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (rowsChanged(inserted) === 0) {
        const [orgNow, adminNow] = yield* Effect.all(
          [readOrganisation(orgId), readAdmin(orgId, callerId)],
          { concurrency: 2 },
        );
        if (orgNow.length === 0) {
          return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
        }
        if (adminNow.length === 0) {
          return yield* Effect.fail(new OrgError({ message: "Only admins can add members" }));
        }
        return yield* Effect.fail(new OrgError({ message: "Profile is already a member" }));
      }
    }).pipe(withOrgMemberOp("add"));

  const removeMember = (
    orgId: string,
    callerId: string,
    targetProfileId: string,
  ): Effect.Effect<void, OrgError | NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;

      const orgRows = yield* Effect.tryPromise({
        try: () => db.select().from(organisations).where(eq(organisations.id, orgId)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (orgRows.length === 0) {
        return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
      }

      if (orgRows[0].ownerId === targetProfileId) {
        return yield* Effect.fail(new OrgError({ message: "Cannot remove the owner" }));
      }

      const [callerMember, targetMember] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () =>
              db
                .select()
                .from(organisationMembers)
                .where(
                  and(
                    eq(organisationMembers.organisationId, orgId),
                    eq(organisationMembers.profileId, callerId),
                    eq(organisationMembers.role, "admin"),
                  ),
                )
                .limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () =>
              db
                .select()
                .from(organisationMembers)
                .where(
                  and(
                    eq(organisationMembers.organisationId, orgId),
                    eq(organisationMembers.profileId, targetProfileId),
                  ),
                )
                .limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
        ],
        { concurrency: 2 },
      );

      if (callerMember.length === 0) {
        return yield* Effect.fail(new OrgError({ message: "Only admins can remove members" }));
      }

      if (targetMember.length === 0) {
        return yield* Effect.fail(new NotFoundError({ message: "Member not found" }));
      }

      if (targetMember[0].role === "admin" && orgRows[0].ownerId !== callerId) {
        return yield* Effect.fail(new OrgError({ message: "Only the owner can remove an admin" }));
      }

      const isOwner = orgRows[0].ownerId === callerId;
      const removed = yield* Effect.tryPromise({
        try: () =>
          db
            .delete(organisationMembers)
            .where(
              and(
                eq(organisationMembers.id, targetMember[0].id),
                eq(organisationMembers.organisationId, orgId),
                eq(organisationMembers.profileId, targetProfileId),
                isOwner ? ownerOf(db, orgId, callerId) : eq(organisationMembers.role, "member"),
                isOwner ? undefined : adminOf(db, orgId, callerId),
              ),
            ),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (rowsChanged(removed) === 0) {
        const [orgNow, adminNow, memberNow] = yield* Effect.all(
          [
            readOrganisation(orgId),
            readAdmin(orgId, callerId),
            readMembership(orgId, targetProfileId),
          ],
          { concurrency: 3 },
        );
        if (orgNow.length === 0) {
          return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
        }
        if (adminNow.length === 0) {
          return yield* Effect.fail(new OrgError({ message: "Only admins can remove members" }));
        }
        if (memberNow[0]?.role === "admin" && !isOwner) {
          return yield* Effect.fail(
            new OrgError({ message: "Only the owner can remove an admin" }),
          );
        }
        return yield* Effect.fail(new NotFoundError({ message: "Member not found" }));
      }
    }).pipe(withOrgMemberOp("remove"));

  const updateMemberRole = (
    orgId: string,
    callerId: string,
    targetProfileId: string,
    newRole: "admin" | "member",
  ): Effect.Effect<void, OrgError | NotFoundError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;

      const orgRows = yield* Effect.tryPromise({
        try: () => db.select().from(organisations).where(eq(organisations.id, orgId)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (orgRows.length === 0) {
        return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
      }

      if (orgRows[0].ownerId === targetProfileId) {
        return yield* Effect.fail(new OrgError({ message: "Cannot change the owner's role" }));
      }

      if (orgRows[0].ownerId !== callerId) {
        return yield* Effect.fail(new OrgError({ message: "Only the owner can change roles" }));
      }

      const targetMember = yield* Effect.tryPromise({
        try: () =>
          db
            .select()
            .from(organisationMembers)
            .where(
              and(
                eq(organisationMembers.organisationId, orgId),
                eq(organisationMembers.profileId, targetProfileId),
              ),
            )
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (targetMember.length === 0) {
        return yield* Effect.fail(new NotFoundError({ message: "Member not found" }));
      }

      const changed = yield* Effect.tryPromise({
        try: () =>
          db
            .update(organisationMembers)
            .set({ role: newRole })
            .where(
              and(
                eq(organisationMembers.id, targetMember[0].id),
                eq(organisationMembers.organisationId, orgId),
                eq(organisationMembers.profileId, targetProfileId),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(organisations)
                    .where(and(eq(organisations.id, orgId), eq(organisations.ownerId, callerId))),
                ),
              ),
            ),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (rowsChanged(changed) === 0) {
        const [orgNow] = yield* readOrganisation(orgId);
        if (!orgNow) {
          return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
        }
        if (orgNow.ownerId === targetProfileId) {
          return yield* Effect.fail(new OrgError({ message: "Cannot change the owner's role" }));
        }
        if (orgNow.ownerId !== callerId) {
          return yield* Effect.fail(new OrgError({ message: "Only the owner can change roles" }));
        }
        return yield* Effect.fail(new NotFoundError({ message: "Member not found" }));
      }
    }).pipe(withOrgMemberOp("update_role"));

  const listMembers = (
    orgId: string,
    options: ListOptions = {},
  ): Effect.Effect<
    {
      profile: {
        id: string;
        handle: string;
        displayName: string | null;
      };
      role: "admin" | "member";
      joinedAt: Date;
    }[],
    NotFoundError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const limit = clampLimit(options.limit);
      const offset = options.offset ?? 0;

      const orgRows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ id: organisations.id })
            .from(organisations)
            .where(eq(organisations.id, orgId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (orgRows.length === 0) {
        return yield* Effect.fail(new NotFoundError({ message: "Organisation not found" }));
      }

      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: users.id,
              handle: users.handle,
              displayName: users.displayName,
              role: organisationMembers.role,
              joinedAt: organisationMembers.createdAt,
            })
            .from(organisationMembers)
            .innerJoin(users, eq(organisationMembers.profileId, users.id))
            .where(eq(organisationMembers.organisationId, orgId))
            .limit(limit)
            .offset(offset),
        catch: (cause) => new DatabaseError({ cause }),
      });

      return rows.map((r) => ({
        profile: {
          id: r.id,
          handle: r.handle,
          displayName: r.displayName,
        },
        role: r.role,
        joinedAt: r.joinedAt,
      }));
    }).pipe(Effect.withSpan("org.member.list"));

  const getMemberRole = (
    orgId: string,
    profileId: string,
  ): Effect.Effect<"admin" | "member" | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ role: organisationMembers.role })
            .from(organisationMembers)
            .where(
              and(
                eq(organisationMembers.organisationId, orgId),
                eq(organisationMembers.profileId, profileId),
              ),
            )
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (rows.length === 0) return null;
      return rows[0].role as "admin" | "member";
    }).pipe(Effect.withSpan("org.member.role_check"));

  return {
    createOrganisation,
    getOrganisation,
    getOrganisationByHandle,
    updateOrganisation,
    deleteOrganisation,
    declineOwnership,
    declineOwnershipStatus,
    listProfileOrganisations,
    addMember,
    removeMember,
    updateMemberRole,
    listMembers,
    getMemberRole,
  };
}
