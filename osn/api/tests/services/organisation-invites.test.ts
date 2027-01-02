import { it, expect, describe } from "@effect/vitest";
import {
  accounts,
  deletionJobs,
  organisationInvites,
  organisationMembers,
  organisations,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Effect, Fiber, Layer, type Result } from "effect";
import { beforeAll } from "vitest";

import { now, toEpochSeconds, toDbDate } from "../../src/lib/clock";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import * as accountErasure from "../../src/services/account-erasure";
import { createAuthService } from "../../src/services/auth";
import { createGraphService } from "../../src/services/graph";
import { createOrganisationService } from "../../src/services/organisation";
import { countPendingInvitesOfAccount } from "../../src/services/organisation-invites";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer, createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { joinOrg } from "../helpers/join-org";

let auth: ReturnType<typeof createAuthService>;
let profiles: ReturnType<typeof createProfileService>;
const digest = makeHeldHandleDigest(undefined);
const org = createOrganisationService({ heldHandleDigest: digest });
const graph = createGraphService();

beforeAll(async () => {
  auth = createAuthService(await makeTestAuthConfig());
  profiles = createProfileService(auth, { aiExpected: false, supportExpected: false });
});

const nowSec = () => toEpochSeconds(now());

const register = (handle: string) => auth.registerProfile(`${handle}@example.com`, handle);

const setupTeam = Effect.gen(function* () {
  const alice = yield* register("alice");
  const bob = yield* register("bob");
  const carol = yield* register("carol");
  const dave = yield* register("dave");
  const eve = yield* register("eve");
  const organisation = yield* org.createOrganisation(alice.id, "acme", "Acme Corp");
  return { alice, bob, carol, dave, eve, orgId: organisation.id };
});

const invites = Effect.gen(function* () {
  const { db } = yield* Db;
  return yield* Effect.promise(() =>
    db
      .select({
        organisationId: organisationInvites.organisationId,
        profileId: organisationInvites.profileId,
        invitedBy: organisationInvites.invitedBy,
        kind: organisationInvites.kind,
        role: organisationInvites.role,
        expiresAt: organisationInvites.expiresAt,
      })
      .from(organisationInvites),
  );
});

const pairs = Effect.gen(function* () {
  const rows = yield* invites;
  return rows.map((row) => `${row.invitedBy}>${row.profileId}@${row.organisationId}`).toSorted();
});

const pair = (from: { id: string }, to: { id: string }, orgId: string) =>
  `${from.id}>${to.id}@${orgId}`;

const memberRows = (orgId: string, profileId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    return yield* Effect.promise(() =>
      db
        .select({ role: organisationMembers.role })
        .from(organisationMembers)
        .where(
          and(
            eq(organisationMembers.organisationId, orgId),
            eq(organisationMembers.profileId, profileId),
          ),
        ),
    );
  });

const ownerOf = (orgId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const [row] = yield* Effect.promise(() =>
      db
        .select({ ownerId: organisations.ownerId, inheritedAt: organisations.ownerInheritedAt })
        .from(organisations)
        .where(eq(organisations.id, orgId)),
    );
    return row;
  });

const expire = (orgId: string, profileId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db
        .update(organisationInvites)
        .set({ expiresAt: nowSec() - 1 })
        .where(
          and(
            eq(organisationInvites.organisationId, orgId),
            eq(organisationInvites.profileId, profileId),
          ),
        ),
    );
  });

const inherit = (orgId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db
        .update(organisations)
        .set({ ownerInheritedAt: nowSec() })
        .where(eq(organisations.id, orgId)),
    );
  });

const handleOf = (orgId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const [row] = yield* Effect.promise(() =>
      db
        .select({ handle: organisations.handle })
        .from(organisations)
        .where(eq(organisations.id, orgId)),
    );
    return row!.handle;
  });

const markPendingDeletion = (accountId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.update(accounts).set({ deletedAt: nowSec() }).where(eq(accounts.id, accountId)),
    );
  });

const readyForHardDelete = (accountId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.insert(deletionJobs).values({
        accountId,
        softDeletedAt: 1_000,
        hardDeleteAt: 2_000,
        pulseDoneAt: 1_500,
        zapDoneAt: 1_500,
        cireDoneAt: 1_500,
        reason: "user_request",
        cancelSessionId: null,
      }),
    );
    yield* Effect.promise(() =>
      db.update(accounts).set({ deletedAt: 1_000 }).where(eq(accounts.id, accountId)),
    );
  });

const refusal = <A, E extends { readonly _tag: string; readonly message: string }, R>(
  effect: Effect.Effect<A, E, R>,
) => Effect.flip(effect).pipe(Effect.map((error) => ({ tag: error._tag, message: error.message })));

describe("an invite and its answer", () => {
  it.effect("an invite makes no member; accepting it makes one with its role and spends it", () =>
    Effect.gen(function* () {
      const { alice, bob, orgId } = yield* setupTeam;
      yield* org.inviteMember(orgId, alice.id, bob.id, "admin");
      expect(yield* memberRows(orgId, bob.id)).toEqual([]);
      expect(yield* pairs).toEqual([pair(alice, bob, orgId)]);

      expect(yield* org.acceptInvite(orgId, bob.id)).toEqual({ kind: "member" });
      expect(yield* memberRows(orgId, bob.id)).toEqual([{ role: "admin" }]);
      expect(yield* pairs).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("the invite answers what its email needs, and expires 30 days on", () =>
    Effect.gen(function* () {
      const { alice, bob, orgId } = yield* setupTeam;
      const before = nowSec();
      const sent = yield* org.inviteMember(orgId, alice.id, bob.id, "member");
      expect(sent).toMatchObject({
        inviteeEmail: "bob@example.com",
        inviteeHandle: "bob",
        organisationHandle: "acme",
        inviterHandle: "alice",
        role: "member",
      });
      expect(sent.expiresAt).toBeGreaterThanOrEqual(before + 30 * 86_400);
      expect(sent.expiresAt).toBeLessThanOrEqual(nowSec() + 30 * 86_400);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("declining spends the invite and makes no member", () =>
    Effect.gen(function* () {
      const { alice, bob, orgId } = yield* setupTeam;
      yield* org.inviteMember(orgId, alice.id, bob.id, "member");
      yield* org.declineInvite(orgId, bob.id);
      expect(yield* pairs).toEqual([]);
      expect(yield* memberRows(orgId, bob.id)).toEqual([]);
      expect(yield* refusal(org.declineInvite(orgId, bob.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an expired invite cannot be accepted or declined", () =>
    Effect.gen(function* () {
      const { alice, bob, orgId } = yield* setupTeam;
      yield* org.inviteMember(orgId, alice.id, bob.id, "member");
      yield* expire(orgId, bob.id);
      expect(yield* refusal(org.acceptInvite(orgId, bob.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
      expect(yield* refusal(org.declineInvite(orgId, bob.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
      expect(yield* memberRows(orgId, bob.id)).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a withdrawn invite cannot be accepted", () =>
    Effect.gen(function* () {
      const { alice, bob, orgId } = yield* setupTeam;
      yield* org.inviteMember(orgId, alice.id, bob.id, "member");
      yield* org.withdrawInvite(orgId, alice.id, bob.id);
      expect(yield* refusal(org.acceptInvite(orgId, bob.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
      expect(yield* memberRows(orgId, bob.id)).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("accepting an invite never sent answers that there is none", () =>
    Effect.gen(function* () {
      const { bob, orgId } = yield* setupTeam;
      expect(yield* refusal(org.acceptInvite(orgId, bob.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("who may invite", () => {
  it.effect("a member who is not an admin may not", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      expect(yield* refusal(org.inviteMember(orgId, bob.id, carol.id, "member"))).toEqual({
        tag: "OrgError",
        message: "Only admins can invite members",
      });
      expect(yield* pairs).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an admin who is not the owner may invite a member but not an admin", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      expect(yield* refusal(org.inviteMember(orgId, bob.id, carol.id, "admin"))).toEqual({
        tag: "OrgError",
        message: "Only the owner can grant admin",
      });
      yield* org.inviteMember(orgId, bob.id, carol.id, "member");
      yield* org.acceptInvite(orgId, carol.id);
      expect(yield* memberRows(orgId, carol.id)).toEqual([{ role: "member" }]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an organisation that does not exist answers that it is not found", () =>
    Effect.gen(function* () {
      const alice = yield* register("alice");
      const bob = yield* register("bob");
      expect(yield* refusal(org.inviteMember("org_missing", alice.id, bob.id, "member"))).toEqual({
        tag: "NotFoundError",
        message: "Organisation not found",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("whom an admin may invite", () => {
  const unknown = (orgId: string, callerId: string) =>
    refusal(org.inviteMember(orgId, callerId, "usr_missing", "member"));

  it.effect("a block either way answers exactly as an unknown profile, and writes nothing", () =>
    Effect.gen(function* () {
      const { alice, dave, eve, orgId } = yield* setupTeam;
      const asUnknown = yield* unknown(orgId, alice.id);
      expect(asUnknown).toEqual({ tag: "OrgError", message: "Target profile not found" });

      yield* graph.blockProfile(dave.id, alice.id);
      expect(yield* refusal(org.inviteMember(orgId, alice.id, dave.id, "member"))).toEqual(
        asUnknown,
      );
      yield* graph.blockProfile(alice.id, eve.id);
      expect(yield* refusal(org.inviteMember(orgId, alice.id, eve.id, "member"))).toEqual(
        asUnknown,
      );
      expect(yield* pairs).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a profile whose account is pending deletion answers as an unknown profile", () =>
    Effect.gen(function* () {
      const { alice, dave, orgId } = yield* setupTeam;
      yield* markPendingDeletion(dave.accountId);
      expect(yield* refusal(org.inviteMember(orgId, alice.id, dave.id, "member"))).toEqual(
        yield* unknown(orgId, alice.id),
      );
      expect(yield* pairs).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a member, or a profile already invited, is refused", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      expect(yield* refusal(org.inviteMember(orgId, alice.id, bob.id, "member"))).toEqual({
        tag: "OrgError",
        message: "Profile is already a member",
      });
      yield* org.inviteMember(orgId, alice.id, carol.id, "member");
      expect(yield* refusal(org.inviteMember(orgId, alice.id, carol.id, "admin"))).toEqual({
        tag: "OrgError",
        message: "Profile is already invited",
      });
      expect((yield* invites).filter((row) => row.profileId === carol.id)).toHaveLength(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a listed member is already a member, whether or not a block stands", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* graph.blockProfile(bob.id, alice.id);
      yield* graph.blockProfile(alice.id, carol.id);
      const member = { tag: "OrgError", message: "Profile is already a member" };
      expect(yield* refusal(org.inviteMember(orgId, alice.id, bob.id, "member"))).toEqual(member);
      expect(yield* refusal(org.inviteMember(orgId, alice.id, carol.id, "member"))).toEqual(member);
      expect(yield* pairs).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an invite over an expired one replaces it", () =>
    Effect.gen(function* () {
      const { alice, carol, orgId } = yield* setupTeam;
      yield* org.inviteMember(orgId, alice.id, carol.id, "member");
      yield* expire(orgId, carol.id);
      yield* org.inviteMember(orgId, alice.id, carol.id, "admin");
      const rows = yield* invites;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.role).toBe("admin");
      expect(rows[0]!.expiresAt).toBeGreaterThan(nowSec());
    }).pipe(Effect.provide(createTestLayer())),
  );
});

function held() {
  const { db, sqlite, email } = createTestLayerWithSqlite();
  const queries = holdQueries(db);
  return {
    layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
    hold: queries.hold,
    count: (table: string) =>
      (sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n,
  };
}

const answer = (outcome: Result.Result<unknown, { readonly message?: string }>) =>
  outcome._tag === "Success" ? "ok" : (outcome.failure.message ?? "no message");

const across = <E extends { readonly message?: string }>(
  h: ReturnType<typeof held>,
  pattern: RegExp,
  write: Effect.Effect<unknown, E, Db>,
  between: Effect.Effect<unknown, unknown, Db>,
) =>
  Effect.gen(function* () {
    const gate = h.hold(pattern);
    const fiber = yield* Effect.forkChild(Effect.result(write));
    yield* Effect.promise(() => gate.reached);
    yield* between;
    gate.release();
    return answer(yield* Fiber.join(fiber));
  });

const inviteInsert = /^insert into "organisation_invites"/;
const memberInsert = /^insert into "organisation_members"/;

describe("an invite holds only while what it checked still holds", () => {
  it.live("an admin demoted since its check invites no one", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, bob, dave, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      const sent = yield* across(
        h,
        inviteInsert,
        org.inviteMember(orgId, bob.id, dave.id, "member"),
        org.updateMemberRole(orgId, alice.id, bob.id, "member"),
      );
      expect(sent).toBe("Only admins can invite members");
      expect(h.count("organisation_invites")).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("an invite to an organisation deleted since answers that it is gone", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, dave, orgId } = yield* setupTeam;
      const sent = yield* across(
        h,
        inviteInsert,
        org.inviteMember(orgId, alice.id, dave.id, "member"),
        org.deleteOrganisation(orgId, alice.id),
      );
      expect(sent).toBe("Organisation not found");
      expect(h.count("organisation_invites")).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a deletion requested since by the invited account leaves no invite", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, dave, orgId } = yield* setupTeam;
      const sent = yield* across(
        h,
        inviteInsert,
        org.inviteMember(orgId, alice.id, dave.id, "member"),
        accountErasure.requestErasure({
          accountId: dave.accountId,
          cancel: null,
          heldHandleDigest: digest,
        }),
      );
      expect(sent).toBe("Target profile not found");
      expect(h.count("organisation_invites")).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a deletion requested since by the inviting account leaves no invite", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, dave, orgId } = yield* setupTeam;
      const sent = yield* across(
        h,
        inviteInsert,
        org.inviteMember(orgId, alice.id, dave.id, "member"),
        accountErasure.requestErasure({
          accountId: alice.accountId,
          cancel: null,
          heldHandleDigest: digest,
        }),
      );
      expect(sent).toBe("Only admins can invite members");
      expect(h.count("organisation_invites")).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("an invite landing inside the invited account's deletion request leaves none", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, dave, orgId } = yield* setupTeam;
      yield* across(
        h,
        /^update "accounts" set "deleted_at"/,
        accountErasure.requestErasure({
          accountId: dave.accountId,
          cancel: null,
          heldHandleDigest: digest,
        }),
        org.inviteMember(orgId, alice.id, dave.id, "member"),
      );
      expect(h.count("organisation_invites")).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a block made since leaves no invite", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, dave, orgId } = yield* setupTeam;
      const sent = yield* across(
        h,
        inviteInsert,
        org.inviteMember(orgId, alice.id, dave.id, "member"),
        graph.blockProfile(dave.id, alice.id),
      );
      expect(sent).toBe("Target profile not found");
      expect(h.count("organisation_invites")).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("of two invites of one profile at once, the second answers as a repeat would", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, bob, dave, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      const sent = yield* across(
        h,
        inviteInsert,
        org.inviteMember(orgId, bob.id, dave.id, "member"),
        org.inviteMember(orgId, alice.id, dave.id, "member"),
      );
      expect(sent).toBe("Profile is already invited");
      expect(h.count("organisation_invites")).toBe(1);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("of two accepts at once, one makes the member and the other finds no invite", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, dave, orgId } = yield* setupTeam;
      yield* org.inviteMember(orgId, alice.id, dave.id, "member");
      const accepted = yield* across(
        h,
        memberInsert,
        org.acceptInvite(orgId, dave.id),
        org.acceptInvite(orgId, dave.id),
      );
      expect(accepted).toBe("Invite not found");
      expect(yield* memberRows(orgId, dave.id)).toEqual([{ role: "member" }]);
      expect(h.count("organisation_invites")).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("leaving", () => {
  it.effect("a member and an admin may leave; the owner may not; a stranger is not a member", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, dave, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");

      yield* org.leaveOrganisation(orgId, carol.id);
      expect(yield* memberRows(orgId, carol.id)).toEqual([]);
      yield* org.leaveOrganisation(orgId, bob.id);
      expect(yield* memberRows(orgId, bob.id)).toEqual([]);

      expect(yield* refusal(org.leaveOrganisation(orgId, alice.id))).toEqual({
        tag: "OrgError",
        message: "The owner cannot leave",
      });
      expect(yield* memberRows(orgId, alice.id)).toEqual([{ role: "admin" }]);
      expect(yield* refusal(org.leaveOrganisation(orgId, dave.id))).toEqual({
        tag: "NotFoundError",
        message: "Member not found",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an admin who leaves takes the invites it sent there with it, and no others", () =>
    Effect.gen(function* () {
      const { alice, bob, dave, eve, orgId } = yield* setupTeam;
      const other = yield* org.createOrganisation(alice.id, "globex", "Globex");
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      yield* joinOrg(org, other.id, alice.id, bob.id, "admin");
      yield* org.inviteMember(orgId, bob.id, dave.id, "member");
      yield* org.inviteMember(other.id, bob.id, dave.id, "member");
      yield* org.inviteMember(orgId, alice.id, eve.id, "member");

      yield* org.leaveOrganisation(orgId, bob.id);
      expect(yield* pairs).toEqual([pair(bob, dave, other.id), pair(alice, eve, orgId)].toSorted());
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("withdrawing", () => {
  it.effect("an admin withdraws a member invite; only the owner an admin one", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, dave, eve, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* org.inviteMember(orgId, alice.id, dave.id, "member");
      yield* org.inviteMember(orgId, alice.id, eve.id, "admin");

      expect(yield* refusal(org.withdrawInvite(orgId, carol.id, dave.id))).toEqual({
        tag: "OrgError",
        message: "Only admins can withdraw invites",
      });
      expect(yield* refusal(org.withdrawInvite(orgId, bob.id, eve.id))).toEqual({
        tag: "OrgError",
        message: "Only the owner can withdraw an admin invite",
      });
      yield* org.withdrawInvite(orgId, bob.id, dave.id);
      yield* org.withdrawInvite(orgId, alice.id, eve.id);
      expect(yield* pairs).toEqual([]);
      expect(yield* refusal(org.withdrawInvite(orgId, alice.id, eve.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("listing invites", () => {
  it.effect("the invitee sees its live invites newest first, with who sent them", () =>
    Effect.gen(function* () {
      const { alice, bob, orgId } = yield* setupTeam;
      const older = yield* org.createOrganisation(alice.id, "older", "Older");
      const expired = yield* org.createOrganisation(alice.id, "lapsed", "Lapsed");
      yield* org.inviteMember(older.id, alice.id, bob.id, "member");
      yield* org.inviteMember(expired.id, alice.id, bob.id, "member");
      yield* expire(expired.id, bob.id);
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(organisationInvites)
          .set({ createdAt: toDbDate(now().subtract({ minutes: 1 })) })
          .where(eq(organisationInvites.organisationId, older.id)),
      );
      yield* org.inviteMember(orgId, alice.id, bob.id, "admin");

      const mine = yield* org.listMyInvites(bob.id);
      expect(mine.map((row) => row.organisation.handle)).toEqual(["acme", "older"]);
      expect(mine[0]).toMatchObject({
        kind: "member",
        role: "admin",
        organisation: { handle: "acme", name: "Acme Corp", avatarUrl: null },
        inviter: { handle: "alice", displayName: null },
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("the invitee sees at most 50", () =>
    Effect.gen(function* () {
      const alice = yield* register("alice");
      const bob = yield* register("bob");
      for (let n = 0; n < 51; n++) {
        const created = yield* org.createOrganisation(alice.id, `org${n}`, `Org ${n}`);
        yield* org.inviteMember(created.id, alice.id, bob.id, "member");
      }
      expect(yield* org.listMyInvites(bob.id)).toHaveLength(50);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an organisation's admins see its live invites; anyone else nothing", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, dave, eve, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* org.inviteMember(orgId, bob.id, dave.id, "member");
      yield* org.inviteMember(orgId, alice.id, eve.id, "admin");
      yield* expire(orgId, eve.id);

      const listed = yield* org.listOrgInvites(orgId, bob.id);
      expect(listed).toEqual([
        expect.objectContaining({
          kind: "member",
          role: "member",
          invitee: { handle: "dave", displayName: null },
          inviterHandle: "bob",
        }),
      ]);
      expect(yield* org.listOrgInvites(orgId, carol.id)).toBeNull();
      expect(yield* org.listOrgInvites(orgId, dave.id)).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("a pending invite stands only while its sender could still send it", () => {
  const twoOrgs = Effect.gen(function* () {
    const team = yield* setupTeam;
    const { alice, bob, dave, eve, orgId } = team;
    const other = yield* org.createOrganisation(alice.id, "globex", "Globex");
    yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
    yield* joinOrg(org, other.id, alice.id, bob.id, "admin");
    yield* org.inviteMember(orgId, bob.id, dave.id, "member");
    yield* org.inviteMember(other.id, bob.id, dave.id, "member");
    yield* org.inviteMember(orgId, alice.id, eve.id, "member");
    return { ...team, otherId: other.id };
  });

  it.effect("removing an admin drops what it sent there", () =>
    Effect.gen(function* () {
      const { alice, bob, dave, eve, orgId, otherId } = yield* twoOrgs;
      yield* org.removeMember(orgId, alice.id, bob.id);
      expect(yield* pairs).toEqual([pair(bob, dave, otherId), pair(alice, eve, orgId)].toSorted());
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("demoting an admin drops what it sent there", () =>
    Effect.gen(function* () {
      const { alice, bob, dave, eve, orgId, otherId } = yield* twoOrgs;
      yield* org.updateMemberRole(orgId, alice.id, bob.id, "member");
      expect(yield* pairs).toEqual([pair(bob, dave, otherId), pair(alice, eve, orgId)].toSorted());
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("promoting a member drops nothing", () =>
    Effect.gen(function* () {
      const { alice, carol, orgId } = yield* twoOrgs;
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      const before = yield* pairs;
      yield* org.updateMemberRole(orgId, alice.id, carol.id, "admin");
      expect(yield* pairs).toEqual(before);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("deleting the organisation drops every invite of it and no other", () =>
    Effect.gen(function* () {
      const { alice, bob, dave, orgId, otherId } = yield* twoOrgs;
      yield* org.deleteOrganisation(orgId, alice.id);
      expect(yield* pairs).toEqual([pair(bob, dave, otherId)]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a block either way drops the invites between the two, and no other", () =>
    Effect.gen(function* () {
      const { alice, bob, dave, eve, orgId } = yield* twoOrgs;
      yield* graph.blockProfile(dave.id, bob.id);
      expect(yield* pairs).toEqual([pair(alice, eve, orgId)]);
      yield* graph.blockProfile(alice.id, eve.id);
      expect(yield* pairs).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a decline that passes the organisation on drops the decliner's invites", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, dave, orgId, otherId } = yield* twoOrgs;
      yield* org.inviteMember(orgId, alice.id, carol.id, "admin");
      yield* inherit(orgId);
      const declined = yield* org.declineOwnership(yield* handleOf(orgId), alice.id);
      expect(declined.outcome).toBe("passed");
      expect((yield* ownerOf(orgId))!.ownerId).toBe(bob.id);
      expect(yield* pairs).toEqual([pair(bob, dave, orgId), pair(bob, dave, otherId)].toSorted());
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a decline that deletes the organisation drops every invite of it", () =>
    Effect.gen(function* () {
      const alice = yield* register("alice");
      const dave = yield* register("dave");
      const kept = yield* org.createOrganisation(alice.id, "kept", "Kept");
      const declined = yield* org.createOrganisation(alice.id, "gone", "Gone");
      yield* org.inviteMember(declined.id, alice.id, dave.id, "member");
      yield* org.inviteMember(kept.id, alice.id, dave.id, "member");
      yield* inherit(declined.id);
      expect((yield* org.declineOwnership("gone", alice.id)).outcome).toBe("deleted");
      expect(yield* pairs).toEqual([pair(alice, dave, kept.id)]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an accepted offer drops the old owner's admin invites, not its member ones", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, dave, eve, orgId, otherId } = yield* twoOrgs;
      yield* org.inviteMember(orgId, alice.id, carol.id, "admin");
      yield* org.offerOwnership(orgId, alice.id, bob.id);
      expect(yield* org.acceptInvite(orgId, bob.id)).toEqual({ kind: "ownership" });
      expect(yield* pairs).toEqual(
        [pair(bob, dave, orgId), pair(bob, dave, otherId), pair(alice, eve, orgId)].toSorted(),
      );
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("the hard delete of an account drops every invite to or from it", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, eve, orgId, otherId } = yield* twoOrgs;
      const own = yield* org.createOrganisation(carol.id, "carolco", "Carol Co");
      yield* org.inviteMember(own.id, carol.id, eve.id, "member");
      yield* org.inviteMember(otherId, alice.id, carol.id, "member");
      yield* readyForHardDelete(bob.accountId);
      yield* readyForHardDelete(carol.accountId);
      const result = yield* accountErasure.runHardDeleteSweep({
        aiExpected: false,
        supportExpected: false,
        now: Temporal.Instant.fromEpochMilliseconds(5_000_000),
      });
      expect(result.purged).toBe(2);
      expect(yield* pairs).toEqual([pair(alice, eve, orgId)]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "deleting a profile drops every invite to or from it, and its account's others stay",
    () =>
      Effect.gen(function* () {
        const { alice, bob, dave, eve, orgId, otherId } = yield* twoOrgs;
        const alt = yield* profiles.createProfile(bob.accountId, "bob_alt");
        yield* org.inviteMember(otherId, alice.id, alt.id, "member");
        yield* joinOrg(org, orgId, alice.id, alt.id, "admin");
        yield* org.withdrawInvite(orgId, alice.id, eve.id);
        yield* org.inviteMember(orgId, alt.id, eve.id, "member");
        const before = yield* pairs;
        expect(before).toContain(pair(alice, alt, otherId));
        expect(before).toContain(pair(alt, eve, orgId));

        yield* profiles.deleteProfile(bob.accountId, alt.id);
        expect(yield* pairs).toEqual([pair(bob, dave, orgId), pair(bob, dave, otherId)].toSorted());
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "requesting an account's deletion drops every invite to or from its profiles, and still schedules it",
    () =>
      Effect.gen(function* () {
        const { alice, bob, eve, orgId } = yield* twoOrgs;
        const scheduled = yield* accountErasure.requestErasure({
          accountId: bob.accountId,
          cancel: null,
          heldHandleDigest: digest,
        });
        expect(scheduled.newlyScheduled).toBe(true);
        expect(yield* pairs).toEqual([pair(alice, eve, orgId)]);
      }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("a refused write drops no invite", () => {
  it.live(
    "a removal refused at its write leaves the offer to the member it meant to remove",
    () => {
      const h = held();
      return Effect.gen(function* () {
        const { alice, bob, carol, orgId } = yield* setupTeam;
        yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
        yield* joinOrg(org, orgId, alice.id, carol.id, "member");
        yield* org.offerOwnership(orgId, alice.id, carol.id);
        const removed = yield* across(
          h,
          /^delete from "organisation_members"/,
          org.removeMember(orgId, bob.id, carol.id),
          org.updateMemberRole(orgId, alice.id, carol.id, "admin"),
        );
        expect(removed).toBe("Only the owner can remove an admin");
        expect(yield* pairs).toEqual([pair(alice, carol, orgId)]);
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live("a demotion refused at its write leaves the admin's invites", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, bob, carol, dave, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* org.inviteMember(orgId, bob.id, dave.id, "member");
      yield* org.offerOwnership(orgId, alice.id, carol.id);
      const demoted = yield* across(
        h,
        /^update "organisation_members"/,
        org.updateMemberRole(orgId, alice.id, bob.id, "member"),
        org.acceptInvite(orgId, carol.id),
      );
      expect(demoted).toBe("Only the owner can change roles");
      expect(yield* memberRows(orgId, bob.id)).toEqual([{ role: "admin" }]);
      expect(yield* pairs).toEqual([pair(bob, dave, orgId)]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a leave refused at its write leaves the leaver's invites", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, carol, dave, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, carol.id, "admin");
      yield* org.inviteMember(orgId, carol.id, dave.id, "member");
      yield* org.offerOwnership(orgId, alice.id, carol.id);
      const left = yield* across(
        h,
        /^delete from "organisation_members"/,
        org.leaveOrganisation(orgId, carol.id),
        org.acceptInvite(orgId, carol.id),
      );
      expect(left).toBe("The owner cannot leave");
      expect(yield* memberRows(orgId, carol.id)).toEqual([{ role: "admin" }]);
      expect(yield* pairs).toEqual([pair(carol, dave, orgId)]);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("handing an organisation over", () => {
  it.effect(
    "an accepted offer moves the owner, promotes the new one, and leaves the old an admin",
    () =>
      Effect.gen(function* () {
        const { alice, bob, orgId } = yield* setupTeam;
        yield* joinOrg(org, orgId, alice.id, bob.id, "member");
        const offered = yield* org.offerOwnership(orgId, alice.id, bob.id);
        expect(offered).toMatchObject({
          outcome: "offered",
          recipientEmail: "bob@example.com",
          recipientHandle: "bob",
          organisationHandle: "acme",
          ownerHandle: "alice",
        });
        expect((yield* ownerOf(orgId))!.ownerId).toBe(alice.id);
        expect(yield* memberRows(orgId, bob.id)).toEqual([{ role: "member" }]);

        yield* inherit(orgId);
        expect(yield* org.acceptInvite(orgId, bob.id)).toEqual({ kind: "ownership" });
        expect(yield* ownerOf(orgId)).toEqual({ ownerId: bob.id, inheritedAt: null });
        expect(yield* memberRows(orgId, bob.id)).toEqual([{ role: "admin" }]);
        expect(yield* memberRows(orgId, alice.id)).toEqual([{ role: "admin" }]);
        expect(yield* pairs).toEqual([]);

        yield* org.leaveOrganisation(orgId, alice.id);
        expect(yield* memberRows(orgId, alice.id)).toEqual([]);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an offer may go to the owner's own other profile, which then owns it", () =>
    Effect.gen(function* () {
      const { alice, orgId } = yield* setupTeam;
      const alt = yield* profiles.createProfile(alice.accountId, "alice_alt");
      yield* joinOrg(org, orgId, alice.id, alt.id, "member");
      expect((yield* org.offerOwnership(orgId, alice.id, alt.id)).outcome).toBe("offered");
      yield* org.acceptInvite(orgId, alt.id);
      expect((yield* ownerOf(orgId))!.ownerId).toBe(alt.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("only the owner may offer, and only to another member it has no block with", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, dave, eve, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* joinOrg(org, orgId, alice.id, eve.id, "member");
      const notMember = { tag: "NotFoundError", message: "Member not found" };

      expect(yield* org.offerOwnership(orgId, bob.id, carol.id)).toEqual({ outcome: "not_owner" });
      expect(yield* refusal(org.offerOwnership(orgId, alice.id, alice.id))).toEqual(notMember);
      expect(yield* refusal(org.offerOwnership(orgId, alice.id, dave.id))).toEqual(notMember);
      yield* graph.blockProfile(carol.id, alice.id);
      expect(yield* refusal(org.offerOwnership(orgId, alice.id, carol.id))).toEqual(notMember);
      yield* graph.blockProfile(alice.id, bob.id);
      expect(yield* refusal(org.offerOwnership(orgId, alice.id, bob.id))).toEqual(notMember);
      yield* markPendingDeletion(eve.accountId);
      expect(yield* refusal(org.offerOwnership(orgId, alice.id, eve.id))).toEqual(notMember);
      expect(yield* refusal(org.offerOwnership("org_missing", alice.id, eve.id))).toEqual({
        tag: "NotFoundError",
        message: "Organisation not found",
      });
      expect(yield* pairs).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a second offer replaces the first", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* org.offerOwnership(orgId, alice.id, bob.id);
      yield* org.offerOwnership(orgId, alice.id, carol.id);
      expect(yield* pairs).toEqual([pair(alice, carol, orgId)]);
      expect(yield* refusal(org.acceptInvite(orgId, bob.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("the owner withdraws an offer", () =>
    Effect.gen(function* () {
      const { alice, bob, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      yield* org.offerOwnership(orgId, alice.id, bob.id);
      yield* org.withdrawInvite(orgId, alice.id, bob.id);
      expect(yield* pairs).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an expired offer changes nothing", () =>
    Effect.gen(function* () {
      const { alice, bob, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      yield* org.offerOwnership(orgId, alice.id, bob.id);
      yield* expire(orgId, bob.id);
      expect(yield* refusal(org.acceptInvite(orgId, bob.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
      expect((yield* ownerOf(orgId))!.ownerId).toBe(alice.id);
      expect(yield* memberRows(orgId, bob.id)).toEqual([{ role: "member" }]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("leaving or being removed drops an offer to the member, and its card", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* org.offerOwnership(orgId, alice.id, bob.id);
      expect((yield* org.listMyInvites(bob.id)).map((row) => row.kind)).toEqual(["ownership"]);
      yield* org.leaveOrganisation(orgId, bob.id);
      expect(yield* pairs).toEqual([]);
      expect(yield* org.listMyInvites(bob.id)).toEqual([]);

      yield* org.offerOwnership(orgId, alice.id, carol.id);
      yield* org.removeMember(orgId, alice.id, carol.id);
      expect(yield* pairs).toEqual([]);
      expect(yield* refusal(org.acceptInvite(orgId, carol.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an offer stranded by a decline is not found, and changes no role", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* org.offerOwnership(orgId, alice.id, carol.id);
      yield* inherit(orgId);
      yield* org.declineOwnership("acme", alice.id);
      expect(yield* refusal(org.acceptInvite(orgId, carol.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
      expect((yield* ownerOf(orgId))!.ownerId).toBe(bob.id);
      expect(yield* memberRows(orgId, carol.id)).toEqual([{ role: "member" }]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an offer stranded by the owner's erasure is not found, and changes no role", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "admin");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* org.offerOwnership(orgId, alice.id, carol.id);
      yield* readyForHardDelete(alice.accountId);
      yield* accountErasure.runHardDeleteSweep({
        aiExpected: false,
        supportExpected: false,
        now: Temporal.Instant.fromEpochMilliseconds(5_000_000),
      });
      expect(yield* refusal(org.acceptInvite(orgId, carol.id))).toEqual({
        tag: "NotFoundError",
        message: "Invite not found",
      });
      expect((yield* ownerOf(orgId))!.ownerId).toBe(bob.id);
      expect(yield* memberRows(orgId, carol.id)).toEqual([{ role: "member" }]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.live("an accept whose offer was replaced since changes no owner and no role", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* org.offerOwnership(orgId, alice.id, bob.id);
      const accepted = yield* across(
        h,
        /^update "organisations"/,
        org.acceptInvite(orgId, bob.id),
        Effect.gen(function* () {
          yield* org.offerOwnership(orgId, alice.id, carol.id);
          yield* org.acceptInvite(orgId, carol.id);
        }),
      );
      expect(accepted).toBe("Invite not found");
      expect((yield* ownerOf(orgId))!.ownerId).toBe(carol.id);
      expect(yield* memberRows(orgId, bob.id)).toEqual([{ role: "member" }]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("an owner whose account requests deletion since its check offers nothing", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, bob, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      const gate = h.hold(inviteInsert);
      const offer = yield* Effect.forkChild(org.offerOwnership(orgId, alice.id, bob.id));
      yield* Effect.promise(() => gate.reached);
      yield* accountErasure.requestErasure({
        accountId: alice.accountId,
        cancel: null,
        heldHandleDigest: digest,
      });
      gate.release();
      expect(yield* Fiber.join(offer)).toEqual({ outcome: "not_owner" });
      expect(h.count("organisation_invites")).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("an offer refused since its check leaves the offer that stood", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      yield* org.offerOwnership(orgId, alice.id, bob.id);
      const offered = yield* across(
        h,
        /^delete from "organisation_invites"/,
        org.offerOwnership(orgId, alice.id, carol.id),
        org.leaveOrganisation(orgId, carol.id),
      );
      expect(offered).toBe("Member not found");
      expect(yield* pairs).toEqual([pair(alice, bob, orgId)]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("of two offers at once, one stands and the other is refused", () => {
    const h = held();
    return Effect.gen(function* () {
      const { alice, bob, carol, orgId } = yield* setupTeam;
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      yield* joinOrg(org, orgId, alice.id, carol.id, "member");
      const gate = h.hold(inviteInsert);
      const first = yield* Effect.forkChild(org.offerOwnership(orgId, alice.id, bob.id));
      yield* Effect.promise(() => gate.reached);
      const second = yield* org.offerOwnership(orgId, alice.id, carol.id);
      gate.release();
      expect(second.outcome).toBe("offered");
      expect(yield* Fiber.join(first)).toEqual({ outcome: "offer_pending" });
      expect(yield* pairs).toEqual([pair(alice, carol, orgId)]);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("what deleting an account would drop", () => {
  it.effect("counts the live invites and offers its profiles sent or received", () =>
    Effect.gen(function* () {
      const { alice, bob, carol, dave, eve, orgId } = yield* setupTeam;
      const alt = yield* profiles.createProfile(alice.accountId, "alice_alt");
      yield* joinOrg(org, orgId, alice.id, bob.id, "member");
      yield* org.offerOwnership(orgId, alice.id, bob.id);
      yield* org.inviteMember(orgId, alice.id, carol.id, "member");
      yield* org.inviteMember(orgId, alice.id, dave.id, "member");
      yield* expire(orgId, dave.id);
      const other = yield* org.createOrganisation(eve.id, "evecorp", "Eve Corp");
      yield* org.inviteMember(other.id, eve.id, alt.id, "member");

      expect(yield* countPendingInvitesOfAccount(alice.accountId)).toBe(3);
      expect(yield* countPendingInvitesOfAccount(bob.accountId)).toBe(1);
      expect(yield* countPendingInvitesOfAccount(dave.accountId)).toBe(0);
    }).pipe(Effect.provide(createTestLayer())),
  );
});
