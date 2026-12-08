import {
  accounts,
  deletionJobs,
  organisationBillingForgets,
  organisationMembers,
  organisations,
  users,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { eq } from "drizzle-orm";
import { Effect, Layer, Logger } from "effect";
import { describe, expect, it } from "vitest";

import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import { hardDeleteAccount } from "../../src/services/account-erasure";
import { createOrganisationService } from "../../src/services/organisation";
import {
  billingRef,
  drainOrganisationBilling,
  type ForgetReply,
  type OrganisationBillingConfig,
} from "../../src/services/organisation-billing";
import { createTestLayer } from "../helpers/db";
import { type Answer, type BillingEv, type Mem, type Org, list, model, seeded } from "./model";

/**
 * One organisation's billing (laws/account-deletion/billing.bend) against
 * osn-api's services on bun:sqlite. Each trace seeds the organisation, owned
 * by profile 0 of account 0 and received inside the decline window, with its
 * members in order of joining, and a bystander organisation of account 9 that
 * the billing Worker bills throughout. It runs the trace's events through the
 * model and through the code, and after each one compares the two: whether
 * the organisation exists, whether the Worker holds billing for it, and
 * whether its forget is queued. The bystander's billing must never be touched.
 *
 * The Worker is a stand-in: a set of the references it bills. A checkout
 * bills a reference while its organisation exists, as cire-api allows one
 * only for an organisation osn-api lists. Its `forget` answers what the event
 * says: `Cleared` deletes the reference and answers `ok: true`; `Kept` deletes
 * nothing and answers `unavailable`, another error, something outside the
 * contract, or throws.
 *
 * At most one hard delete or one decline per trace, since either can change
 * the owner and the model does not follow who owns it; the owner's delete is
 * made by whoever owns it at the time.
 */

const ISSUER = "https://id.example.test";
const ORG = "org_target";
const BYSTANDER = "org_bystander";
const GONE = 0;

const org = createOrganisationService({ heldHandleDigest: makeHeldHandleDigest(undefined) });

const mem = (profile: number, account: number, admin: boolean): Mem => ({
  $: "Mem",
  profile,
  account,
  rank: { $: admin ? "Admin" : "Plain" },
});

const stored = (ans: Answer): string | null => {
  const action = `osn:organisation:${ORG}`;
  switch (ans.$) {
    case "Transfer":
      return JSON.stringify({ [action]: { choice: "transfer" } });
    case "Named":
      return JSON.stringify({
        [action]: { choice: "successor", successorProfileId: `usr_${ans.profile}` },
      });
    case "Remove":
      return JSON.stringify({ [action]: { choice: "delete" } });
    case "Unanswered":
      return null;
  }
};

/** A `forget` the Worker answers without deleting anything. */
const KEPT: ReadonlyArray<() => ForgetReply> = [
  () => ({ ok: false, error: "unavailable" }),
  () => ({ ok: false, error: "stripe_failed" }),
  () => ({ ok: "yes" }) as unknown as ForgetReply,
  () => {
    throw new Error("binding down");
  },
];

interface Trace {
  readonly members: Mem[];
  readonly events: BillingEv[];
  /** For each `Kept` drain, in order, which of {@link KEPT} the Worker gives. */
  readonly kept: number[];
}

interface Seen {
  readonly states: Org[];
  readonly forgets: string[];
  readonly bystanderBilled: boolean;
  readonly bystanderQueued: boolean;
}

/** The trace through the code: the state after each event, and every reference `forget` was given. */
async function throughCode({ members, events, kept }: Trace): Promise<Seen> {
  const now = Math.floor(Date.now() / 1_000);
  const at = new Date(now * 1_000);
  const held = new Set<string>([billingRef(ISSUER, BYSTANDER)]);
  const forgets: string[] = [];
  const answers: Array<"Cleared" | "Kept"> = [];
  const keptQueue = [...kept];
  const billing: OrganisationBillingConfig = {
    binding: {
      forget: async (ref) => {
        forgets.push(ref);
        const said = answers.shift();
        if (said === "Cleared") {
          const had = held.delete(ref);
          return { ok: true, forgotten: had };
        }
        return KEPT[keptQueue.shift() ?? 0]!();
      },
    },
    issuerOrigin: ISSUER,
    deployed: false,
    timeoutMs: 1_000,
  };
  const ref = billingRef(ISSUER, ORG);

  return Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const profiles = new Map<number, number>([[9, 9]]);
      for (const m of members) profiles.set(m.profile, m.account);
      for (const e of events) {
        if (e.$ === "HardDelete" && e.ans.$ === "Named" && !profiles.has(e.ans.profile)) {
          profiles.set(e.ans.profile, 8);
        }
      }
      for (const account of new Set(profiles.values())) {
        yield* Effect.promise(() =>
          db.insert(accounts).values({
            id: `acc_${account}`,
            email: `a${account}@example.com`,
            passkeyUserId: crypto.randomUUID(),
            maxProfiles: 10,
            createdAt: at,
            updatedAt: at,
          }),
        );
      }
      for (const [profile, account] of profiles) {
        yield* Effect.promise(() =>
          db.insert(users).values({
            id: `usr_${profile}`,
            accountId: `acc_${account}`,
            handle: `p${profile}`,
            isDefault: false,
            createdAt: at,
            updatedAt: at,
          }),
        );
      }
      for (const [id, handle, owner] of [
        [ORG, "targetorg", 0],
        [BYSTANDER, "bystanderorg", 9],
      ] as const) {
        yield* Effect.promise(() =>
          db.insert(organisations).values({
            id,
            handle,
            name: handle,
            ownerId: `usr_${owner}`,
            ownerInheritedAt: now - 60,
            createdAt: at,
            updatedAt: at,
          }),
        );
      }
      const rows = [
        ...members.map((m, i) => ({ orgId: ORG, m, i })),
        { orgId: BYSTANDER, m: mem(9, 9, true), i: 0 },
      ];
      for (const { orgId, m, i } of rows) {
        yield* Effect.promise(() =>
          db.insert(organisationMembers).values({
            id: `orgm_${orgId}_${String(i).padStart(3, "0")}`,
            organisationId: orgId,
            profileId: `usr_${m.profile}`,
            role: m.rank.$ === "Admin" ? "admin" : "member",
            createdAt: new Date((now - 1_000 + i) * 1_000),
          }),
        );
      }

      const ownerNow = Effect.promise(() =>
        db
          .select({ ownerId: organisations.ownerId })
          .from(organisations)
          .where(eq(organisations.id, ORG)),
      ).pipe(Effect.map(([row]) => row?.ownerId ?? null));
      const queued = (id: string) =>
        Effect.promise(() =>
          db
            .select({ id: organisationBillingForgets.organisationId })
            .from(organisationBillingForgets)
            .where(eq(organisationBillingForgets.organisationId, id)),
        ).pipe(Effect.map((found) => found.length > 0));

      const states: Org[] = [];
      for (const e of events) {
        switch (e.$) {
          case "Subscribe":
            if ((yield* ownerNow) !== null) held.add(ref);
            break;
          case "OwnerDeletes": {
            const owner = yield* ownerNow;
            if (owner !== null) yield* org.deleteOrganisation(ORG, owner);
            break;
          }
          case "HardDelete": {
            const choices = stored(e.ans);
            yield* Effect.promise(() =>
              db.insert(deletionJobs).values({
                accountId: `acc_${GONE}`,
                softDeletedAt: now - 8 * 86_400,
                hardDeleteAt: now - 86_400,
                reason: "user_request",
                pulseDoneAt: now,
                zapDoneAt: now,
                cireDoneAt: now,
                purgeStartedAt: now,
                choices,
              }),
            );
            yield* hardDeleteAccount(
              { accountId: `acc_${GONE}`, purgeStartedAt: now, choices },
              now,
            );
            break;
          }
          case "Declines":
            yield* org.declineOwnership("targetorg", `usr_${GONE}`);
            break;
          case "Drain":
            answers.length = 0;
            answers.push(e.said.$);
            yield* drainOrganisationBilling(billing, { nowSec: now });
            break;
        }
        states.push({
          $: "Org",
          live: (yield* ownerNow) !== null,
          billed: held.has(ref),
          queued: yield* queued(ORG),
        });
      }
      return {
        states,
        forgets,
        bystanderBilled: held.has(billingRef(ISSUER, BYSTANDER)),
        bystanderQueued: yield* queued(BYSTANDER),
      };
    }).pipe(Effect.provide(Layer.merge(createTestLayer(), Logger.layer([])))),
  );
}

async function expectModelAgrees(trace: Trace): Promise<void> {
  const expected: Org[] = [];
  let s = model["billing:init"]();
  for (const e of trace.events) {
    s = model["billing:step"](s, e);
    expected.push(s);
  }
  const at = JSON.stringify({ members: trace.members, events: trace.events, kept: trace.kept });
  const seen = await throughCode(trace);
  expect({ at, states: seen.states }).toEqual({ at, states: expected });
  expect({ at, forgets: [...new Set(seen.forgets)] }).toEqual({
    at,
    forgets: seen.forgets.length > 0 ? [billingRef(ISSUER, ORG)] : [],
  });
  expect({ at, billed: seen.bystanderBilled, queued: seen.bystanderQueued }).toEqual({
    at,
    billed: true,
    queued: false,
  });
}

const owner = mem(0, GONE, true);
const transfer: Answer = { $: "Transfer" };
const drain = (said: "Cleared" | "Kept"): BillingEv => ({ $: "Drain", said: { $: said } });
const hardDelete = (members: Mem[], ans: Answer): BillingEv => ({
  $: "HardDelete",
  gone: GONE,
  ms: list(members),
  ans,
});
const declines = (members: Mem[]): BillingEv => ({
  $: "Declines",
  gone: GONE,
  ms: list(members),
});
const SUBSCRIBE: BillingEv = { $: "Subscribe" };
const OWNER_DELETES: BillingEv = { $: "OwnerDeletes" };

describe("organisation billing: the model and the code agree", () => {
  it("the owner's delete queues the forget, which a refusal and a failure keep and an answer clears", async () => {
    await expectModelAgrees({
      members: [owner],
      events: [SUBSCRIBE, OWNER_DELETES, drain("Kept"), drain("Kept"), drain("Cleared")],
      kept: [1, 3],
    });
  });

  it("a hard delete with no heir queues the forget; one that passes the organisation on does not", async () => {
    await expectModelAgrees({
      members: [owner, mem(1, GONE, true)],
      events: [SUBSCRIBE, hardDelete([owner, mem(1, GONE, true)], transfer), drain("Cleared")],
      kept: [],
    });
    const members = [owner, mem(1, 1, false)];
    await expectModelAgrees({
      members,
      events: [SUBSCRIBE, hardDelete(members, transfer), drain("Cleared"), OWNER_DELETES],
      kept: [],
    });
  });

  it("a decline with no one to pass to queues the forget, and a checkout after it bills nothing", async () => {
    const members = [owner, mem(1, GONE, false)];
    await expectModelAgrees({
      members,
      events: [SUBSCRIBE, declines(members), SUBSCRIBE, drain("Kept"), drain("Cleared")],
      kept: [0],
    });
  });

  it("a forget queued for an organisation that never subscribed is cleared all the same", async () => {
    await expectModelAgrees({
      members: [owner],
      events: [OWNER_DELETES, drain("Cleared"), drain("Cleared")],
      kept: [],
    });
  });

  const draw = (seed: number): Trace => {
    const rand = seeded(seed);
    const members = [owner];
    const count = rand.int(4);
    for (let p = 1; p <= count; p++) {
      members.push(mem(p, rand.pick([GONE, 1, 2]), rand.chance(0.4)));
    }
    const length = 3 + rand.int(6);
    const events: BillingEv[] = [];
    const kept: number[] = [];
    let main = false;
    for (let i = 0; i < length; i++) {
      const roll = rand.int(10);
      if (roll < 3) {
        events.push(SUBSCRIBE);
      } else if (roll < 7) {
        const said = rand.chance(0.5) ? "Cleared" : "Kept";
        if (said === "Kept") kept.push(rand.int(KEPT.length));
        events.push(drain(said));
      } else if (roll < 8 || main) {
        events.push(OWNER_DELETES);
      } else {
        main = true;
        events.push(
          rand.chance(0.5)
            ? hardDelete(
                members,
                rand.pick<Answer>([
                  transfer,
                  { $: "Remove" },
                  { $: "Unanswered" },
                  { $: "Named", profile: rand.int(count + 2) },
                ]),
              )
            : declines(members),
        );
      }
    }
    return { members, events, kept };
  };

  for (let seed = 1; seed <= 40; seed++) {
    it(`agrees on seeded trace ${seed}`, async () => {
      await expectModelAgrees(draw(seed));
    });
  }
});
