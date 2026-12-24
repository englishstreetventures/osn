import { it, expect, describe } from "@effect/vitest";
import { accounts, organisationMembers, organisations, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { beforeAll } from "vitest";

import { now as clockNow, toDbDate } from "../../src/lib/clock";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import { createAuthService } from "../../src/services/auth";
import { createGraphService } from "../../src/services/graph";
import { createOrganisationService } from "../../src/services/organisation";
import { createRecommendationService } from "../../src/services/recommendations";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer, createTestLayerWithSqlite } from "../helpers/db";
import { joinOrg } from "../helpers/join-org";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;
const graph = createGraphService();
const orgs = createOrganisationService({ heldHandleDigest: makeHeldHandleDigest(undefined) });
const recs = createRecommendationService();

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
});

const deleteOrganisationRowOnly = (organisationId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(async () => {
      await db.run(sql`PRAGMA foreign_keys = OFF`);
      await db.delete(organisations).where(eq(organisations.id, organisationId));
      await db.run(sql`PRAGMA foreign_keys = ON`);
    });
  });

const connect = (a: string, b: string) =>
  Effect.gen(function* () {
    yield* graph.sendConnectionRequest(a, b);
    yield* graph.acceptConnection(b, a);
  });

describe("suggestConnections", () => {
  it.effect("returns [] when caller has no connections", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("alice@example.com", "alice");
      const bob = yield* auth.registerProfile("bob@example.com", "bob");
      const carol = yield* auth.registerProfile("carol@example.com", "carol");
      yield* connect(bob.id, carol.id);
      const org = yield* orgs.createOrganisation(bob.id, "acme", "Acme Inc");
      yield* joinOrg(orgs, org.id, bob.id, carol.id, "member");
      const result = yield* recs.suggestConnections(alice.id);
      expect(result).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("excludes existing connections of the caller", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      yield* connect(alice.id, bob.id);
      yield* connect(alice.id, dana.id);
      yield* connect(bob.id, dana.id);

      const result = yield* recs.suggestConnections(alice.id);
      expect(result).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("excludes the caller from their own suggestions", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      yield* connect(alice.id, bob.id);

      const result = yield* recs.suggestConnections(alice.id);
      expect(result.map((s) => s.handle)).not.toContain("alice");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("excludes blocked profiles (either direction)", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      const eve = yield* auth.registerProfile("e@e.com", "eve");
      const frank = yield* auth.registerProfile("f@e.com", "frank");
      yield* connect(alice.id, bob.id);
      yield* connect(bob.id, dana.id);
      yield* connect(bob.id, eve.id);
      yield* connect(bob.id, frank.id);
      yield* graph.blockProfile(alice.id, dana.id);
      yield* graph.blockProfile(eve.id, alice.id);

      const result = yield* recs.suggestConnections(alice.id);
      expect(result.map((s) => s.handle)).not.toContain("dana");
      expect(result.map((s) => s.handle)).not.toContain("eve");
      expect(result.map((s) => s.handle)).toEqual(["frank"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sorts suggestions by mutual count descending", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const charlie = yield* auth.registerProfile("c@e.com", "charlie");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      const eli = yield* auth.registerProfile("e@e.com", "eli");
      yield* connect(alice.id, bob.id);
      yield* connect(alice.id, charlie.id);
      yield* connect(bob.id, dana.id);
      yield* connect(bob.id, eli.id);
      yield* connect(charlie.id, eli.id);

      const result = yield* recs.suggestConnections(alice.id);
      expect(result).toHaveLength(2);
      expect(result[0]!.handle).toBe("eli");
      expect(result[0]!.mutualCount).toBe(2);
      expect(result[1]!.handle).toBe("dana");
      expect(result[1]!.mutualCount).toBe(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("clamps limit to a maximum of 50", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      yield* connect(alice.id, bob.id);

      for (let i = 0; i < 60; i++) {
        const fof = yield* auth.registerProfile(`u${i}@e.com`, `u${i}`);
        yield* connect(bob.id, fof.id);
      }

      const result = yield* recs.suggestConnections(alice.id, 1000);
      expect(result.length).toBe(50);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("clamps limit to a minimum of 1 when passed 0 or negative", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      const eve = yield* auth.registerProfile("e@e.com", "eve");
      yield* connect(alice.id, bob.id);
      yield* connect(bob.id, dana.id);
      yield* connect(bob.id, eve.id);

      const zero = yield* recs.suggestConnections(alice.id, 0);
      const neg = yield* recs.suggestConnections(alice.id, -5);
      expect(zero.length).toBe(1);
      expect(neg.length).toBe(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "does not surface friend-of-friend edges that are between two of the caller's own friends",
    () =>
      Effect.gen(function* () {
        const alice = yield* auth.registerProfile("a@e.com", "alice");
        const bob = yield* auth.registerProfile("b@e.com", "bob");
        const charlie = yield* auth.registerProfile("c@e.com", "charlie");
        yield* connect(alice.id, bob.id);
        yield* connect(alice.id, charlie.id);
        yield* connect(bob.id, charlie.id);

        const result = yield* recs.suggestConnections(alice.id);
        expect(result).toEqual([]);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("excludes profiles with a connection request already in flight", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      yield* connect(alice.id, bob.id);
      yield* connect(bob.id, dana.id);
      yield* graph.sendConnectionRequest(alice.id, dana.id);

      const result = yield* recs.suggestConnections(alice.id);
      expect(result.map((s) => s.handle)).not.toContain("dana");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("excludes profiles who have sent the caller a request", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      yield* connect(alice.id, bob.id);
      yield* connect(bob.id, dana.id);
      yield* graph.sendConnectionRequest(dana.id, alice.id);

      const result = yield* recs.suggestConnections(alice.id);
      expect(result.map((s) => s.handle)).not.toContain("dana");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("suggests organisation co-members to a caller with no connections", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const org = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* joinOrg(orgs, org.id, alice.id, bob.id, "member");

      const result = yield* recs.suggestConnections(alice.id);
      expect(result).toHaveLength(1);
      expect(result[0]!.handle).toBe("bob");
      expect(result[0]!.reason).toBe("shared_organisation");
      expect(result[0]!.mutualCount).toBe(0);
      expect(result[0]!.sharedOrganisation).toEqual({ handle: "acme", name: "Acme Inc" });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks mutual connections above shared organisations", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      const erin = yield* auth.registerProfile("e@e.com", "erin");
      yield* connect(alice.id, bob.id);
      yield* connect(bob.id, dana.id);
      const org = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* joinOrg(orgs, org.id, alice.id, erin.id, "member");

      const result = yield* recs.suggestConnections(alice.id);
      expect(result.map((s) => s.handle)).toEqual(["dana", "erin"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("annotates a friend-of-friend who is also an organisation co-member", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      yield* connect(alice.id, bob.id);
      yield* connect(bob.id, dana.id);
      const org = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* joinOrg(orgs, org.id, alice.id, dana.id, "member");

      const result = yield* recs.suggestConnections(alice.id);
      expect(result).toHaveLength(1);
      expect(result[0]!.reason).toBe("mutual_connections");
      expect(result[0]!.sharedOrganisation).toEqual({ handle: "acme", name: "Acme Inc" });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("labels each candidate with the organisation it actually shares", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const cara = yield* auth.registerProfile("c@e.com", "cara");
      const acme = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      const beta = yield* orgs.createOrganisation(alice.id, "beta", "Beta Ltd");
      yield* joinOrg(orgs, acme.id, alice.id, bob.id, "member");
      yield* joinOrg(orgs, beta.id, alice.id, cara.id, "member");

      const result = yield* recs.suggestConnections(alice.id);
      const byHandle = new Map(result.map((x) => [x.handle, x.sharedOrganisation]));

      expect(byHandle.get("bob")).toEqual({ handle: "acme", name: "Acme Inc" });
      expect(byHandle.get("cara")).toEqual({ handle: "beta", name: "Beta Ltd" });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("hydrates a partial map without borrowing another candidate's label", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const cara = yield* auth.registerProfile("c@e.com", "cara");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      const erin = yield* auth.registerProfile("e@e.com", "erin");

      const acme = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      const beta = yield* orgs.createOrganisation(alice.id, "beta", "Beta Ltd");
      yield* joinOrg(orgs, acme.id, alice.id, bob.id, "member");
      yield* joinOrg(orgs, beta.id, alice.id, cara.id, "member");
      yield* joinOrg(orgs, beta.id, alice.id, erin.id, "member");
      yield* connect(alice.id, cara.id);
      yield* connect(cara.id, dana.id);

      yield* deleteOrganisationRowOnly(beta.id);

      const result = yield* recs.suggestConnections(alice.id);
      const byHandle = new Map(result.map((x) => [x.handle, x.sharedOrganisation]));

      expect(byHandle.get("bob")).toEqual({ handle: "acme", name: "Acme Inc" });
      expect(byHandle.get("dana")).toBeNull();
      expect(byHandle.has("erin")).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("never suggests a friend-of-friend whose account is tombstoned", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      yield* connect(alice.id, bob.id);
      yield* connect(bob.id, dana.id);

      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(accounts)
          .set({ deletedAt: 1_700_000_000 })
          .where(eq(accounts.id, dana.accountId)),
      );

      expect(yield* recs.suggestConnections(alice.id)).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("drops the label, not the suggestion, when the organisation is gone", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const dana = yield* auth.registerProfile("d@e.com", "dana");
      yield* connect(alice.id, bob.id);
      yield* connect(bob.id, dana.id);
      const org = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* joinOrg(orgs, org.id, alice.id, dana.id, "member");

      yield* deleteOrganisationRowOnly(org.id);

      const result = yield* recs.suggestConnections(alice.id);
      expect(result).toHaveLength(1);
      expect(result[0]!.handle).toBe("dana");
      expect(result[0]!.reason).toBe("mutual_connections");
      expect(result[0]!.sharedOrganisation).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("drops an organisation-only candidate whose organisation is gone", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const org = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* joinOrg(orgs, org.id, alice.id, bob.id, "member");

      expect((yield* recs.suggestConnections(alice.id)).map((x) => x.handle)).toEqual(["bob"]);

      yield* deleteOrganisationRowOnly(org.id);

      expect(yield* recs.suggestConnections(alice.id)).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("never suggests an organisation co-member the caller has blocked", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      const org = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* joinOrg(orgs, org.id, alice.id, bob.id, "member");
      yield* graph.blockProfile(alice.id, bob.id);

      const result = yield* recs.suggestConnections(alice.id);
      expect(result).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "every organisation the caller belongs to contributes candidates, not just the biggest one",
    () =>
      Effect.gen(function* () {
        const alice = yield* auth.registerProfile("a@e.com", "alice");
        const smallOneMember = yield* auth.registerProfile("s1@e.com", "smallone");
        const smallTwoMember = yield* auth.registerProfile("s2@e.com", "smalltwo");

        const { db } = yield* Db;
        const now = toDbDate(clockNow());

        yield* Effect.promise(async () => {
          await db.insert(organisations).values([
            {
              id: "org_0_big",
              handle: "big",
              name: "Big Org",
              ownerId: alice.id,
              createdAt: now,
              updatedAt: now,
            },
            {
              id: "org_1_small",
              handle: "small1",
              name: "Small One",
              ownerId: alice.id,
              createdAt: now,
              updatedAt: now,
            },
            {
              id: "org_2_small",
              handle: "small2",
              name: "Small Two",
              ownerId: alice.id,
              createdAt: now,
              updatedAt: now,
            },
          ]);
          await db.insert(organisationMembers).values([
            {
              id: "orgm_alice_big",
              organisationId: "org_0_big",
              profileId: alice.id,
              role: "admin",
              createdAt: now,
            },
            {
              id: "orgm_alice_s1",
              organisationId: "org_1_small",
              profileId: alice.id,
              role: "admin",
              createdAt: now,
            },
            {
              id: "orgm_alice_s2",
              organisationId: "org_2_small",
              profileId: alice.id,
              role: "admin",
              createdAt: now,
            },
            {
              id: "orgm_s1_member",
              organisationId: "org_1_small",
              profileId: smallOneMember.id,
              role: "member",
              createdAt: now,
            },
            {
              id: "orgm_s2_member",
              organisationId: "org_2_small",
              profileId: smallTwoMember.id,
              role: "member",
              createdAt: now,
            },
          ]);
        });

        const FILLER_COUNT = 2_001;
        const fillerAccounts = Array.from({ length: FILLER_COUNT }, (_, i) => ({
          id: `acc_zzz_filler_${String(i).padStart(5, "0")}`,
          email: `filler${i}@example.com`,
          passkeyUserId: crypto.randomUUID(),
          createdAt: now,
          updatedAt: now,
        }));
        const fillerUsers = fillerAccounts.map((a, i) => ({
          id: `usr_zzz_filler_${String(i).padStart(5, "0")}`,
          accountId: a.id,
          handle: `zzzfiller${i}`,
          createdAt: now,
          updatedAt: now,
        }));
        const fillerMemberships = fillerUsers.map((u, i) => ({
          id: `orgm_zzz_filler_${String(i).padStart(5, "0")}`,
          organisationId: "org_0_big",
          profileId: u.id,
          role: "member" as const,
          createdAt: now,
        }));
        const CHUNK = 200;
        yield* Effect.promise(async () => {
          for (let i = 0; i < FILLER_COUNT; i += CHUNK) {
            // eslint-disable-next-line no-await-in-loop -- sequential bulk
            await db.insert(accounts).values(fillerAccounts.slice(i, i + CHUNK));
            // eslint-disable-next-line no-await-in-loop
            await db.insert(users).values(fillerUsers.slice(i, i + CHUNK));
            // eslint-disable-next-line no-await-in-loop
            await db.insert(organisationMembers).values(fillerMemberships.slice(i, i + CHUNK));
          }
        });

        const result = yield* recs.suggestConnections(alice.id, 50);
        const handles = new Set(result.map((s) => s.handle));
        expect(handles.has("smallone")).toBe(true);
        expect(handles.has("smalltwo")).toBe(true);
      }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("searchProfiles", () => {
  it.effect("returns [] for an empty query", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "ab");

      expect(yield* recs.searchProfiles(alice.id, "")).toEqual([]);
      expect(yield* recs.searchProfiles(alice.id, "   ")).toEqual([]);
      expect(yield* recs.searchProfiles(alice.id, "@")).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("answers a one-character query from the caller's connections only", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      yield* auth.registerProfile("c@e.com", "bella");
      yield* connect(alice.id, bob.id);

      expect((yield* recs.searchProfiles(alice.id, "b")).map((r) => r.handle)).toEqual(["bob"]);
      expect((yield* recs.searchProfiles(alice.id, "be")).map((r) => r.handle)).toEqual(["bella"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a one-character query from a caller with no connections returns []", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "bob");

      expect(yield* recs.searchProfiles(alice.id, "b")).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a separator cannot buy length past the global gates", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "bob", "Bobby Tables");

      for (const q of ["b.", "b!", "b-", "b b", "b_"]) {
        expect(yield* recs.searchProfiles(alice.id, q)).toEqual([]);
      }

      expect((yield* recs.searchProfiles(alice.id, "bo")).map((r) => r.handle)).toEqual(["bob"]);
      expect((yield* recs.searchProfiles(alice.id, "b o")).map((r) => r.handle)).toEqual(["bob"]);
      expect((yield* recs.searchProfiles(alice.id, "obb")).map((r) => r.handle)).toEqual(["bob"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a short token alongside a real one still scans", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("j@e.com", "zzz", "John Smith");

      expect((yield* recs.searchProfiles(alice.id, "j smith")).map((r) => r.handle)).toEqual([
        "zzz",
      ]);
      expect(yield* recs.searchProfiles(alice.id, "j s")).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("treats a typed % literally rather than as a wildcard", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "bob", "100% Cotton");

      expect(yield* recs.searchProfiles(alice.id, "a%e")).toEqual([]);
      expect((yield* recs.searchProfiles(alice.id, "100%")).map((r) => r.handle)).toEqual(["bob"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks pending edges between connections and organisation co-members", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const connected = yield* auth.registerProfile("c@e.com", "zeta_d");
      const pending = yield* auth.registerProfile("p@e.com", "zeta_c");
      const colleague = yield* auth.registerProfile("o@e.com", "zeta_b");
      yield* auth.registerProfile("s@e.com", "zeta_a");

      yield* connect(alice.id, connected.id);
      yield* graph.sendConnectionRequest(pending.id, alice.id);
      const org = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* joinOrg(orgs, org.id, alice.id, colleague.id, "member");

      const result = yield* recs.searchProfiles(alice.id, "zeta");
      expect(result.map((r) => r.handle)).toEqual(["zeta_d", "zeta_c", "zeta_b", "zeta_a"]);
      expect(result[1]!.connectionStatus).toBe("pending_received");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks a name-token prefix above a name that merely contains the tokens", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "yyy", "Blacksmith Johnson");
      yield* auth.registerProfile("j@e.com", "zzz", "John Smith");

      expect((yield* recs.searchProfiles(alice.id, "smith john")).map((r) => r.handle)).toEqual([
        "zzz",
        "yyy",
      ]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("matches on a handle prefix and excludes the caller", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "alicia");
      yield* auth.registerProfile("c@e.com", "bob");

      const result = yield* recs.searchProfiles(alice.id, "ali");
      expect(result.map((r) => r.handle)).toEqual(["alicia"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("strips a leading @ sigil and is case-insensitive", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "bobby");

      const result = yield* recs.searchProfiles(alice.id, "@BOB");
      expect(result.map((r) => r.handle)).toEqual(["bobby"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("falls back to display-name and infix matches when the prefix pass is thin", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "bob", "Roberta Smith");

      const result = yield* recs.searchProfiles(alice.id, "robert");
      expect(result.map((r) => r.handle)).toEqual(["bob"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("does not run the infix scan for a two-character query", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "zebra", "Bobby Tables");

      expect(yield* recs.searchProfiles(alice.id, "ob")).toEqual([]);
      expect((yield* recs.searchProfiles(alice.id, "obb")).map((r) => r.handle)).toEqual(["zebra"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("matches the handle prefix exactly, without LIKE wildcard semantics", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "ab");
      yield* auth.registerProfile("c@e.com", "abz");
      yield* auth.registerProfile("d@e.com", "ac");

      const result = yield* recs.searchProfiles(alice.id, "ab");
      expect(result.map((r) => r.handle).toSorted()).toEqual(["ab", "abz"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("returns [] for a query that cannot prefix any handle", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "bob", "Zoë Smith");

      expect((yield* recs.searchProfiles(alice.id, "zoë")).map((r) => r.handle)).toEqual(["bob"]);
      expect(yield* recs.searchProfiles(alice.id, "!!!")).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks every lexical tier in order", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("e@e.com", "bob");
      yield* auth.registerProfile("p@e.com", "bobx");
      yield* auth.registerProfile("n@e.com", "zed", "Bobby Zed");
      yield* auth.registerProfile("m@e.com", "zeta", "Rob Bobson");
      yield* auth.registerProfile("i@e.com", "carbob");
      yield* auth.registerProfile("f@e.com", "yak", "Rabobank Ltd");

      const result = yield* recs.searchProfiles(alice.id, "bob");
      expect(result.map((r) => r.handle)).toEqual(["bob", "bobx", "zed", "zeta", "carbob", "yak"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks a connection above a stranger on the same lexical tier", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "bella");
      const zoe = yield* auth.registerProfile("z@e.com", "bezoe");
      yield* connect(alice.id, zoe.id);

      const result = yield* recs.searchProfiles(alice.id, "be");
      expect(result.map((r) => r.handle)).toEqual(["bezoe", "bella"]);
      expect(result[0].connectionStatus).toBe("connected");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("lets a connection's weaker text match outrank a stranger's handle prefix", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("s@e.com", "smithers");
      const friend = yield* auth.registerProfile("f@e.com", "rbt", "Roberta Smith");
      yield* connect(alice.id, friend.id);

      const result = yield* recs.searchProfiles(alice.id, "smith");
      expect(result.map((r) => r.handle)).toEqual(["rbt", "smithers"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an exact handle still outranks a connection matched less precisely", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "bob");
      const friend = yield* auth.registerProfile("f@e.com", "bobby");
      yield* connect(alice.id, friend.id);

      expect((yield* recs.searchProfiles(alice.id, "bob")).map((r) => r.handle)).toEqual([
        "bob",
        "bobby",
      ]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks a shared-organisation co-member above an unrelated stranger", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "bella");
      const colleague = yield* auth.registerProfile("c@e.com", "bezoe");
      const org = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* joinOrg(orgs, org.id, alice.id, colleague.id, "member");

      expect((yield* recs.searchProfiles(alice.id, "be")).map((r) => r.handle)).toEqual([
        "bezoe",
        "bella",
      ]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("finds a connection the global prefix window would have crowded out", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      for (let i = 0; i < 40; i++) {
        yield* auth.registerProfile(`p${i}@e.com`, `pat${String(i).padStart(2, "0")}`);
      }
      const friend = yield* auth.registerProfile("f@e.com", "zzz_pat");
      yield* connect(alice.id, friend.id);

      const result = yield* recs.searchProfiles(alice.id, "pat", 5);
      expect(result[0].handle).toBe("zzz_pat");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("matches a multi-word query against display-name tokens in any order", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("j@e.com", "jsm", "John Smith");

      for (const q of ["john smith", "smith john", "smi joh", "Smith, John"]) {
        expect((yield* recs.searchProfiles(alice.id, q)).map((r) => r.handle)).toEqual(["jsm"]);
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("resolves a multi-word query to the handle it spells", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("j@e.com", "johnsmith");

      expect((yield* recs.searchProfiles(alice.id, "john smith")).map((r) => r.handle)).toEqual([
        "johnsmith",
      ]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("still excludes a blocked profile that matches strongly", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const org = yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      yield* joinOrg(orgs, org.id, alice.id, bob.id, "member");
      yield* graph.blockProfile(alice.id, bob.id);

      expect(yield* recs.searchProfiles(alice.id, "bob")).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("still fills the page when blocked profiles are filtered out", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const blocked: string[] = [];
      for (let i = 0; i < 12; i++) {
        const p = yield* auth.registerProfile(`z${i}@e.com`, `zeta${i}`);
        if (i < 4) blocked.push(p.id);
      }
      for (const id of blocked) yield* graph.blockProfile(alice.id, id);

      const result = yield* recs.searchProfiles(alice.id, "zeta", 8);
      expect(result).toHaveLength(8);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("never returns a profile whose account is tombstoned", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const doomed = yield* auth.registerProfile("z@e.com", "zeta");

      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(accounts)
          .set({ deletedAt: 1_700_000_000 })
          .where(eq(accounts.id, doomed.accountId)),
      );

      expect(yield* recs.searchProfiles(alice.id, "zeta")).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks an exact handle match first", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bobby = yield* auth.registerProfile("b@e.com", "bobby");
      yield* auth.registerProfile("c@e.com", "bobbie");
      yield* auth.registerProfile("d@e.com", "bob");
      yield* connect(alice.id, bobby.id);

      const result = yield* recs.searchProfiles(alice.id, "bob");
      expect(result[0]!.handle).toBe("bob");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("reports the caller's connection state per result", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const connected = yield* auth.registerProfile("b@e.com", "zeta_connected");
      const sent = yield* auth.registerProfile("c@e.com", "zeta_sent");
      const received = yield* auth.registerProfile("d@e.com", "zeta_received");
      yield* auth.registerProfile("e@e.com", "zeta_none");

      yield* connect(alice.id, connected.id);
      yield* graph.sendConnectionRequest(alice.id, sent.id);
      yield* graph.sendConnectionRequest(received.id, alice.id);

      const result = yield* recs.searchProfiles(alice.id, "zeta");
      const byHandle = new Map(result.map((r) => [r.handle, r.connectionStatus]));
      expect(byHandle.get("zeta_connected")).toBe("connected");
      expect(byHandle.get("zeta_sent")).toBe("pending_sent");
      expect(byHandle.get("zeta_received")).toBe("pending_received");
      expect(byHandle.get("zeta_none")).toBe("none");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("excludes profiles blocked in either direction", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const blockedByAlice = yield* auth.registerProfile("b@e.com", "zeta_one");
      const blockerOfAlice = yield* auth.registerProfile("c@e.com", "zeta_two");
      yield* auth.registerProfile("d@e.com", "zeta_three");

      yield* graph.blockProfile(alice.id, blockedByAlice.id);
      yield* graph.blockProfile(blockerOfAlice.id, alice.id);

      const result = yield* recs.searchProfiles(alice.id, "zeta");
      expect(result.map((r) => r.handle)).toEqual(["zeta_three"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("treats an underscore in the query literally, not as a LIKE wildcard", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("b@e.com", "jo_smith");
      yield* auth.registerProfile("c@e.com", "joxsmith");

      const result = yield* recs.searchProfiles(alice.id, "jo_s");
      expect(result.map((r) => r.handle)).toEqual(["jo_smith"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("finds a non-ASCII display name", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("m@e.com", "mul", "Zoë Müller");

      for (const q of ["müller", "MÜLLER", "Müller", "zoë mül"]) {
        expect((yield* recs.searchProfiles(alice.id, q)).map((r) => r.handle)).toEqual(["mul"]);
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("finds a CJK display name, whose tokens are two characters", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* auth.registerProfile("t@e.com", "taro", "日本 太郎");

      for (const q of ["日本 太郎", "太郎", "日本"]) {
        expect((yield* recs.searchProfiles(alice.id, q)).map((r) => r.handle)).toEqual(["taro"]);
      }
      expect(yield* recs.searchProfiles(alice.id, "本")).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("truncates the connections pass at its cap, alphabetically", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      for (let i = 0; i < 60; i++) {
        const friend = yield* auth.registerProfile(
          `z${i}@e.com`,
          `zeta${String(i).padStart(2, "0")}`,
        );
        yield* connect(alice.id, friend.id);
      }

      const result = yield* recs.searchProfiles(alice.id, "z", 20);
      expect(result).toHaveLength(20);
      expect(result.map((r) => r.handle)).toEqual(
        Array.from({ length: 20 }, (_, i) => `zeta${String(i).padStart(2, "0")}`),
      );
      expect(result.every((r) => r.connectionStatus === "connected")).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("survives the largest candidate set the bounds allow", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      for (let i = 0; i < 60; i++) {
        const friend = yield* auth.registerProfile(
          `f${i}@e.com`,
          `zeta_f${String(i).padStart(2, "0")}`,
        );
        yield* connect(alice.id, friend.id);
      }
      for (let i = 0; i < 80; i++) {
        yield* auth.registerProfile(`s${i}@e.com`, `zeta_s${String(i).padStart(2, "0")}`);
      }

      const result = yield* recs.searchProfiles(alice.id, "zeta", 20);
      expect(result).toHaveLength(20);
      expect(result.every((r) => r.connectionStatus === "connected")).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("surfaces a failing probe as DatabaseError, not a partial result", () =>
    Effect.gen(function* () {
      const { layer, sqlite } = createTestLayerWithSqlite();
      const alice = yield* auth.registerProfile("a@e.com", "alice").pipe(Effect.provide(layer));
      yield* auth.registerProfile("b@e.com", "bobby").pipe(Effect.provide(layer));

      sqlite.exec("DROP TABLE blocks");

      const error = yield* Effect.flip(
        recs.searchProfiles(alice.id, "bob").pipe(Effect.provide(layer)),
      );
      expect(error._tag).toBe("DatabaseError");
    }),
  );

  it.effect("clamps the limit to [1, 20]", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      for (let i = 0; i < 25; i++) {
        yield* auth.registerProfile(`z${i}@e.com`, `zeta${i}`);
      }

      expect((yield* recs.searchProfiles(alice.id, "zeta", 1000)).length).toBe(20);
      expect((yield* recs.searchProfiles(alice.id, "zeta", 0)).length).toBe(1);
      expect((yield* recs.searchProfiles(alice.id, "zeta", Number.NaN)).length).toBe(8);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("searchOrganisations", () => {
  it.effect("answers a one-character query from the caller's own organisations only", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* orgs.createOrganisation(bob.id, "apex", "Apex Ltd");

      expect((yield* recs.searchOrganisations(alice.id, "a")).map((o) => o.handle)).toEqual([
        "acme",
      ]);
      expect((yield* recs.searchOrganisations(bob.id, "ac")).map((o) => o.handle)).toEqual([
        "acme",
      ]);
      expect(yield* recs.searchOrganisations(alice.id, "")).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a one-character query from a caller with no memberships returns []", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      yield* orgs.createOrganisation(bob.id, "acme", "Acme Inc");

      expect(yield* recs.searchOrganisations(alice.id, "a")).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("matches on handle prefix and flags the caller's membership", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");
      yield* orgs.createOrganisation(bob.id, "acorn", "Acorn Ltd");

      const result = yield* recs.searchOrganisations(alice.id, "ac");
      expect(result.map((o) => o.handle)).toEqual(["acme", "acorn"]);
      expect(result.find((o) => o.handle === "acme")!.isMember).toBe(true);
      expect(result.find((o) => o.handle === "acorn")!.isMember).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("falls back to a name match when the handle prefix pass is thin", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* orgs.createOrganisation(alice.id, "zzz", "Brighton Rowing Club");

      const result = yield* recs.searchOrganisations(alice.id, "rowing");
      expect(result.map((o) => o.handle)).toEqual(["zzz"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks an exact handle match first", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      yield* orgs.createOrganisation(alice.id, "acmecorp", "Acme Corp");
      yield* orgs.createOrganisation(bob.id, "acme", "Acme Inc");

      const result = yield* recs.searchOrganisations(alice.id, "acme");
      expect(result[0]!.handle).toBe("acme");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("addresses results by handle, not the internal org_* id", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* orgs.createOrganisation(alice.id, "acme", "Acme Inc");

      const result = yield* recs.searchOrganisations(alice.id, "acme");
      expect(result[0]!.handle).toBe("acme");
      expect(result[0]).not.toHaveProperty("id");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("treats an underscore in the query literally", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* orgs.createOrganisation(alice.id, "ac_me", "Underscore Org");
      yield* orgs.createOrganisation(alice.id, "acxme", "Other Org");

      const result = yield* recs.searchOrganisations(alice.id, "ac_m");
      expect(result.map((o) => o.handle)).toEqual(["ac_me"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks an organisation the caller belongs to above a stranger's", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      const bob = yield* auth.registerProfile("b@e.com", "bob");
      yield* orgs.createOrganisation(bob.id, "acorn", "Acorn Ltd");
      yield* orgs.createOrganisation(bob.id, "acme", "Acme Inc");
      const mine = yield* orgs.createOrganisation(bob.id, "acrid", "Acrid Ltd");
      yield* joinOrg(orgs, mine.id, bob.id, alice.id, "member");

      const result = yield* recs.searchOrganisations(alice.id, "ac");
      expect(result[0]!.handle).toBe("acrid");
      expect(result[0]!.isMember).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ranks a name-token prefix above a handle infix", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* orgs.createOrganisation(alice.id, "zzz", "Brighton Rowing Club");
      yield* orgs.createOrganisation(alice.id, "aaarowingx", "Unrelated");

      const result = yield* recs.searchOrganisations(alice.id, "rowing");
      expect(result.map((o) => o.handle)).toEqual(["zzz", "aaarowingx"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("matches a multi-word query against name tokens in any order", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("a@e.com", "alice");
      yield* orgs.createOrganisation(alice.id, "brc", "Brighton Rowing Club");

      for (const q of ["brighton club", "club brighton", "row club"]) {
        expect((yield* recs.searchOrganisations(alice.id, q)).map((o) => o.handle)).toEqual([
          "brc",
        ]);
      }
    }).pipe(Effect.provide(createTestLayer())),
  );
});
