import { it, expect, describe } from "@effect/vitest";
import {
  accounts,
  deletionJobs,
  organisationBillingForgets,
  organisations,
  users,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";
import { beforeAll } from "vitest";

import { now as clockNow, toDbDate, fromEpochSeconds } from "../../src/lib/clock";
import { lookupProfileEmails } from "../../src/services/account-emails";
import * as accountErasure from "../../src/services/account-erasure";
import { exportLines } from "../../src/services/account-export";
import { NO_AI } from "../../src/services/ai-forgets";
import { createAuthService } from "../../src/services/auth";
import { createGraphService } from "../../src/services/graph";
import {
  drainOrganisationBilling,
  FORGETS_PER_PASS,
  organisationBillingConfig,
} from "../../src/services/organisation-billing";
import { createRecommendationService } from "../../src/services/recommendations";
import { NO_SUPPORT } from "../../src/services/support-forgets";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { type CapturedStatement, createCapturingTestLayer } from "../helpers/db";

let auth: ReturnType<typeof createAuthService>;
const graph = createGraphService();
const recs = createRecommendationService();

beforeAll(async () => {
  auth = createAuthService(await makeTestAuthConfig());
});

const paramCounts = (captured: CapturedStatement[], needle: string): number[] =>
  captured.filter((c) => c.sql.includes(needle)).map((c) => c.params.length);

const seedAccountWithProfiles = (count: number) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const accountId = `acc_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = toDbDate(clockNow());
    yield* Effect.promise(() =>
      db.insert(accounts).values({
        id: accountId,
        email: `${accountId}@example.com`,
        passkeyUserId: crypto.randomUUID(),
        maxProfiles: count,
        createdAt: now,
        updatedAt: now,
      }),
    );
    const profileIds: string[] = [];
    for (let i = 0; i < count; i++) {
      const id = `usr_${accountId.slice(4)}_${i}`;
      profileIds.push(id);
      yield* Effect.promise(() =>
        db.insert(users).values({
          id,
          accountId,
          handle: `${accountId.slice(4, 10)}p${i}`,
          displayName: null,
          avatarUrl: null,
          isDefault: i === 0,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    return { accountId, profileIds };
  });

describe("searchProfiles", () => {
  it.effect("binds the candidate ids once per probe, past 60 candidates", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const alice = yield* auth.registerProfile("alice@example.com", "alice");
      for (let i = 0; i < 61; i++) {
        yield* auth.registerProfile(`p${i}@example.com`, `pat${String(i).padStart(2, "0")}`);
      }
      captured.length = 0;

      const result = yield* recs.searchProfiles(alice.id, "pat", 20);

      expect(result).toHaveLength(20);
      expect(paramCounts(captured, '"blocks"."blocked_id" in (')).toEqual([4]);
      expect(paramCounts(captured, '"connections"."addressee_id" in (')).toEqual([4]);
      expect(paramCounts(captured, '"organisation_members"."profile_id" in (')).toEqual([2]);
    }).pipe(Effect.provide(layer));
  });
});

describe("searchOrganisations", () => {
  it.effect("binds the candidate organisation ids once, past 60 candidates", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const alice = yield* auth.registerProfile("alice@example.com", "alice");
      const { db } = yield* Db;
      const now = toDbDate(clockNow());
      for (let i = 0; i < 61; i++) {
        yield* Effect.promise(() =>
          db.insert(organisations).values({
            id: `org_bulk_${i}`,
            handle: `acme${String(i).padStart(2, "0")}`,
            name: `Acme ${i}`,
            ownerId: alice.id,
            createdAt: now,
            updatedAt: now,
          }),
        );
      }
      captured.length = 0;

      const result = yield* recs.searchOrganisations(alice.id, "acme", 20);

      expect(result).toHaveLength(20);
      expect(paramCounts(captured, '"organisation_members"."organisation_id" in (')).toEqual([2]);
    }).pipe(Effect.provide(layer));
  });
});

describe("graph list reads", () => {
  it.effect("hydrate each list's profiles with one bound parameter", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const alice = yield* auth.registerProfile("alice@example.com", "alice");
      const peers = [];
      for (let i = 0; i < 12; i++) {
        peers.push(yield* auth.registerProfile(`peer${i}@example.com`, `peer${i}`));
      }
      for (const peer of peers.slice(0, 3)) {
        yield* graph.sendConnectionRequest(alice.id, peer.id);
        yield* graph.acceptConnection(peer.id, alice.id);
      }
      for (const peer of peers.slice(3, 6)) yield* graph.sendConnectionRequest(peer.id, alice.id);
      for (const peer of peers.slice(6, 9)) yield* graph.sendConnectionRequest(alice.id, peer.id);

      const reads: [string, () => Effect.Effect<readonly unknown[], unknown, Db>][] = [
        ["listConnections", () => graph.listConnections(alice.id)],
        ["listPendingRequests", () => graph.listPendingRequests(alice.id)],
        ["listOutgoingRequests", () => graph.listOutgoingRequests(alice.id)],
        ["listBlocks", () => graph.listBlocks(alice.id)],
      ];
      for (const peer of peers.slice(9, 12)) yield* graph.blockProfile(alice.id, peer.id);
      const seen: Record<string, { rows: number; params: number[] }> = {};
      for (const [name, read] of reads) {
        captured.length = 0;
        const rows = yield* read();
        seen[name] = { rows: rows.length, params: paramCounts(captured, '"users"."id" in (') };
      }

      expect(seen).toEqual({
        listConnections: { rows: 3, params: [1] },
        listPendingRequests: { rows: 3, params: [1] },
        listOutgoingRequests: { rows: 3, params: [1] },
        listBlocks: { rows: 3, params: [1] },
      });
    }).pipe(Effect.provide(layer));
  });
});

describe("lookupProfileEmails", () => {
  it.effect("binds the id list as one parameter at the 100-id cap", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const alice = yield* auth.registerProfile("alice@example.com", "alice");
      const ids = [alice.id, ...Array.from({ length: 99 }, (_, i) => `usr_absent_${i}`)];
      captured.length = 0;

      const found = yield* lookupProfileEmails(ids);

      expect(found.map((f) => f.profileId)).toEqual([alice.id]);
      expect(paramCounts(captured, '"users"."id" in (')).toEqual([1]);
    }).pipe(Effect.provide(layer));
  });
});

describe("account erasure and export", () => {
  it.effect("the hard-delete sweep binds the same parameters whatever the profile count", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const statementsFor = (profiles: number) =>
        Effect.gen(function* () {
          const { accountId } = yield* seedAccountWithProfiles(profiles);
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
              choices: JSON.stringify({
                "osn:organisation:org_named": {
                  choice: "successor",
                  successorProfileId: "usr_named",
                },
                "osn:organisation:org_gone": { choice: "delete" },
              }),
            }),
          );
          captured.length = 0;
          const result = yield* accountErasure.runHardDeleteSweep({
            aiExpected: false,
            supportExpected: false,
            now: Temporal.Instant.fromEpochMilliseconds(5_000_000),
          });
          expect(result.purged).toBe(1);
          return captured.map((c) => [c.sql, c.params.length] as const);
        });

      const few = yield* statementsFor(3);
      const many = yield* statementsFor(40);

      expect(many).toEqual(few);
      expect(Math.max(...few.map(([, n]) => n))).toBeLessThan(20);
      expect(paramCounts(captured, 'delete from "connections"')).toEqual([2]);
      expect(paramCounts(captured, 'delete from "blocks"')).toEqual([2]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("the soft delete makes the same statements whatever the profile count", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const statementsFor = (profiles: number) =>
        Effect.gen(function* () {
          const { accountId } = yield* seedAccountWithProfiles(profiles);
          captured.length = 0;
          yield* accountErasure.requestErasure({
            accountId,
            cancel: null,
            heldHandleDigest: auth.heldHandleDigest,
          });
          return captured.map((c) => [c.sql, c.params.length] as const);
        });

      const one = yield* statementsFor(1);
      const five = yield* statementsFor(5);

      expect(five).toEqual(one);
      expect(paramCounts(captured, 'insert into "handle_holds"')).toEqual([6]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("the export binds an account's profile ids once per list", () => {
    const { layer, captured, db } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const { accountId } = yield* seedAccountWithProfiles(3);
      captured.length = 0;

      const lines = yield* Effect.promise(async () => {
        const out: string[] = [];
        for await (const line of exportLines({
          db,
          accountId,
          ai: NO_AI,
          support: NO_SUPPORT,
          run: Effect.runPromise,
          downstreams: [],
          fetchStream: async () => new Response(""),
        })) {
          out.push(line);
        }
        return out;
      });

      expect(lines.filter((l) => l.includes('"section":"profiles"'))).toHaveLength(3);
      expect(paramCounts(captured, 'from "connections"')).toEqual([4]);
      expect(paramCounts(captured, 'from "blocks"')).toEqual([3]);
      expect(paramCounts(captured, '"organisations"."owner_id" in (')).toEqual([3]);
      expect(paramCounts(captured, '"organisation_members"."profile_id" in (')).toEqual([3]);
    }).pipe(Effect.provide(layer));
  });
});

describe("drainOrganisationBilling", () => {
  it.effect("deletes and stamps a full pass's rows with the id list bound once", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const { db } = yield* Db;
      const ids = Array.from({ length: FORGETS_PER_PASS * 2 }, (_, i) => `org_${i}`);
      yield* Effect.promise(() =>
        db
          .insert(organisationBillingForgets)
          .values(ids.map((id) => ({ organisationId: id, queuedAt: 1 }))),
      );
      let calls = 0;
      const config = organisationBillingConfig(
        { OSN_ISSUER_URL: "https://id.musubi.social" },
        {
          forget: async () =>
            ++calls % 2 === 0 ? { ok: true, forgotten: true } : { ok: false, error: "unavailable" },
        },
      );
      captured.length = 0;

      const result = yield* drainOrganisationBilling(config, { now: fromEpochSeconds(100) });

      expect(result).toEqual({
        called: FORGETS_PER_PASS,
        cleared: FORGETS_PER_PASS / 2,
        kept: FORGETS_PER_PASS / 2,
      });
      expect(paramCounts(captured, "union all")).toEqual([2]);
      expect(paramCounts(captured, 'delete from "organisation_billing_forgets"')).toEqual([1]);
      expect(paramCounts(captured, 'update "organisation_billing_forgets"')).toEqual([2]);
    }).pipe(Effect.provide(layer));
  });
});
