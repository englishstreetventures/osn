import { organisationMembers, organisations } from "@osn/db/schema";
import type { DbService } from "@osn/db/service";
import { and, eq, exists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data } from "effect";

/** A refusal the caller can act on; its message is safe to show. */
export class OrgError extends Data.TaggedError("OrgError")<{
  readonly message: string;
}> {}

/** The organisation, member or invite the call names does not exist (any more). */
export class NotFoundError extends Data.TaggedError("NotFoundError")<{
  readonly message: string;
}> {}

/** The database failed; its cause is never shown. */
export class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {}

/** An id with `prefix` and 12 random hex characters. */
export function genId(prefix: string): string {
  return prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

/** A page size from 1 to 100; 50 when none is given. */
export function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? 50, 1), 100);
}

export const callerMembership = alias(organisationMembers, "caller_membership");

/** True while `profileId` holds an admin row in `orgId`. */
export const adminOf = (db: DbService["db"], orgId: string, profileId: string) =>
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

export const ownedOrganisation = alias(organisations, "owned_organisation");

/** True while `profileId` owns `orgId`. */
export const ownerOf = (db: DbService["db"], orgId: string, profileId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(ownedOrganisation)
      .where(and(eq(ownedOrganisation.id, orgId), eq(ownedOrganisation.ownerId, profileId))),
  );
