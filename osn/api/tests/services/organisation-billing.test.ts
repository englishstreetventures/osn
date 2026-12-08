import { it, expect, describe } from "@effect/vitest";
import { organisations } from "@osn/db/schema";
import { eq } from "drizzle-orm";
import { Effect, Layer, Logger, Tracer } from "effect";
import { afterEach, vi } from "vitest";

import * as metrics from "../../src/metrics";
import { runHardDeleteSweep } from "../../src/services/account-erasure";
import {
  billingForgetMaxPasses,
  billingRef,
  drainOrganisationBilling,
  drainOrganisationBillingQueue,
  FAILED_SLOTS,
  FORGETS_PER_PASS,
  NO_ORGANISATION_BILLING,
  organisationBillingConfig,
  queueBillingForgets,
  type ForgetReply,
  type OrganisationBillingBinding,
  type OrganisationBillingConfig,
} from "../../src/services/organisation-billing";
import { createTestLayerWithSqlite } from "../helpers/db";

/**
 * The drain of the billing forget queue: what it sends the billing Worker,
 * which answers delete a row, and which leave it for the next pass. Each
 * destructive case has a live organisation beside it whose billing the
 * Worker still holds afterwards.
 */

const ISSUER = "https://id.musubi.social";
const NOW = 1_800_000_000;

afterEach(() => {
  vi.restoreAllMocks();
});

/** Each `osn.org.billing.forgets` count a run makes, as `[outcome, count]`. */
const countForgets = () => vi.spyOn(metrics, "metricOrgBillingForgets");

type Sqlite = ReturnType<typeof createTestLayerWithSqlite>["sqlite"];

/** `acc_<name>` with its one profile, `usr_<name>`. */
function seedProfile(sqlite: Sqlite, name: string, deletedAt: number | null = null): void {
  sqlite.run(
    "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at, deleted_at) VALUES (?, ?, ?, 0, 0, ?)",
    [`acc_${name}`, `${name}@example.com`, `pku_${name}`, deletedAt],
  );
  sqlite.run(
    "INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)",
    [`usr_${name}`, `acc_${name}`, name],
  );
}

/** A live organisation `id` owned by `usr_<owner>`, the owner its admin. */
function seedOrganisation(sqlite: Sqlite, id: string, owner: string): void {
  sqlite.run(
    "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)",
    [id, id.replace("org_", "h_"), id, `usr_${owner}`],
  );
  sqlite.run(
    "INSERT INTO organisation_members (id, organisation_id, profile_id, role, created_at) VALUES (?, ?, ?, 'admin', 0)",
    [`orgm_${id}`, id, `usr_${owner}`],
  );
}

function queue(sqlite: Sqlite, id: string, queuedAt = NOW - 60, failedAt: number | null = null) {
  sqlite.run(
    "INSERT INTO organisation_billing_forgets (organisation_id, queued_at, failed_at) VALUES (?, ?, ?)",
    [id, queuedAt, failedAt],
  );
}

const queued = (sqlite: Sqlite) =>
  sqlite
    .query(
      "SELECT organisation_id AS id, failed_at AS failedAt FROM organisation_billing_forgets ORDER BY organisation_id",
    )
    .all() as { id: string; failedAt: number | null }[];

/**
 * A billing Worker that holds a customer for each reference in `held`: it
 * forgets one and answers `forgotten: true`, `false` when it holds none.
 * `answer` overrides the answer to a call by its number, from 1.
 */
function worker(
  held: Iterable<string>,
  answer?: (call: number, ref: string) => unknown,
): { binding: OrganisationBillingBinding; calls: string[]; held: Set<string> } {
  const holding = new Set(held);
  const calls: string[] = [];
  return {
    calls,
    held: holding,
    binding: {
      forget: async (ref) => {
        calls.push(ref);
        const given = answer?.(calls.length, ref);
        // An answer outside the contract is what some cases send: the drain decodes every one.
        if (given !== undefined) return given as ForgetReply;
        return { ok: true, forgotten: holding.delete(ref) };
      },
    },
  };
}

const configFor = (binding: OrganisationBillingBinding | null): OrganisationBillingConfig =>
  organisationBillingConfig({ OSN_ENV: "production", OSN_ISSUER_URL: ISSUER }, binding);

const ref = (orgId: string) => `${ISSUER}:${orgId}`;

/** The structured log lines a run writes. */
function capturedLogs() {
  const lines: { level: string; message: unknown; annotations: Record<string, unknown> }[] = [];
  const layer = Logger.layer([
    Logger.map(Logger.formatStructured, (line) => {
      lines.push(line);
    }),
  ]);
  return { lines, layer };
}

/** A gone organisation `org_gone` queued, and a live `org_live` beside it, both billed. */
function seeded() {
  const { layer, sqlite } = createTestLayerWithSqlite();
  seedProfile(sqlite, "alice");
  seedOrganisation(sqlite, "org_live", "alice");
  queue(sqlite, "org_gone");
  return { layer, sqlite };
}

describe("billingRef", () => {
  it("is the issuer's origin, a colon, then the organisation id", () => {
    expect(billingRef("https://id.musubi.social", "org_123")).toBe(
      "https://id.musubi.social:org_123",
    );
  });

  it.each([
    "https://id.musubi.social",
    "https://id.musubi.social/",
    "https://id.musubi.social/oidc/path?x=1",
  ])("takes the origin alone from an issuer of %s", (issuer) => {
    expect(organisationBillingConfig({ OSN_ISSUER_URL: issuer }, null).issuerOrigin).toBe(
      "https://id.musubi.social",
    );
  });

  it.each([undefined, "", "not a url", "mailto:billing@example.com"])(
    "has no issuer origin from %s, with no default",
    (issuer) => {
      expect(organisationBillingConfig({ OSN_ISSUER_URL: issuer }, null).issuerOrigin).toBeNull();
    },
  );
});

describe("drainOrganisationBilling", () => {
  it.effect("sends the deleted organisation's reference and deletes its row on ok", () => {
    const { layer, sqlite } = seeded();
    const billing = worker([ref("org_gone"), ref("org_live")]);
    return Effect.gen(function* () {
      const counted = countForgets();
      const result = yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
      expect(result).toEqual({ called: 1, cleared: 1, kept: 0 });
      expect(billing.calls).toEqual(["https://id.musubi.social:org_gone"]);
      expect(queued(sqlite)).toEqual([]);
      expect([...billing.held]).toEqual([ref("org_live")]);
      expect(counted.mock.calls).toEqual([["forgotten", 1]]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a repeat for the same organisation answers forgotten: false and clears it too", () => {
    const { layer, sqlite } = seeded();
    const billing = worker([ref("org_gone"), ref("org_live")]);
    return Effect.gen(function* () {
      const counted = countForgets();
      yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
      queue(sqlite, "org_gone");
      const again = yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
      expect(again).toEqual({ called: 1, cleared: 1, kept: 0 });
      expect(counted.mock.calls).toEqual([
        ["forgotten", 1],
        ["none_held", 1],
      ]);
      expect(billing.calls).toEqual([ref("org_gone"), ref("org_gone")]);
      expect(queued(sqlite)).toEqual([]);
      expect([...billing.held]).toEqual([ref("org_live")]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps a row the Worker answers unavailable for, and sends it again next pass", () => {
    const { layer, sqlite } = seeded();
    const billing = worker([ref("org_gone"), ref("org_live")], (call) =>
      call === 1 ? { ok: false, error: "unavailable" } : undefined,
    );
    return Effect.gen(function* () {
      const counted = countForgets();
      const first = yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
      expect(first).toEqual({ called: 1, cleared: 0, kept: 1 });
      expect(queued(sqlite)).toEqual([{ id: "org_gone", failedAt: NOW }]);
      expect(billing.held.has(ref("org_gone"))).toBe(true);
      expect(counted.mock.calls).toEqual([["unavailable", 1]]);

      const second = yield* drainOrganisationBilling(configFor(billing.binding), {
        nowSec: NOW + 21_600,
      });
      expect(second).toEqual({ called: 1, cleared: 1, kept: 0 });
      expect(billing.calls).toEqual([ref("org_gone"), ref("org_gone")]);
      expect(queued(sqlite)).toEqual([]);
      expect([...billing.held]).toEqual([ref("org_live")]);
    }).pipe(Effect.provide(layer));
  });

  const outsideTheContract: ReadonlyArray<readonly [string, () => unknown]> = [
    ["throws", () => Promise.reject(new Error("binding gone"))],
    ["answers nothing", () => undefined],
    ["answers ok without forgotten", () => ({ ok: true })],
    ["answers ok as a string", () => ({ ok: "true", forgotten: true })],
    ["answers an error tag that is free text", () => ({ ok: false, error: "Stripe said: no" })],
  ];

  for (const [label, answer] of outsideTheContract) {
    it.effect(`keeps the row when the call ${label}`, () => {
      const { layer, sqlite } = seeded();
      const billing = worker([ref("org_gone")], () => answer() ?? null);
      return Effect.gen(function* () {
        const counted = countForgets();
        const result = yield* drainOrganisationBilling(configFor(billing.binding), {
          nowSec: NOW,
        });
        expect(result).toEqual({ called: 1, cleared: 0, kept: 1 });
        expect(queued(sqlite)).toEqual([{ id: "org_gone", failedAt: NOW }]);
        expect(counted.mock.calls).toEqual([["failed", 1]]);
      }).pipe(Effect.provide(layer));
    });
  }

  it.effect(
    "logs a fixed error, and none of the Worker's words, for an answer outside the contract",
    () => {
      const { layer } = seeded();
      const logs = capturedLogs();
      const billing = worker([], () => ({ ok: false, error: "Free Text https://x:org_1" }));
      return Effect.gen(function* () {
        yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
        const failed = logs.lines.filter(
          (line) => (line.message as unknown[])[0] === "org.billing forget failed",
        );
        expect(failed).toHaveLength(1);
        expect((failed[0]!.message as unknown[])[1]).toEqual({
          outcome: "failed",
          error: "answer_outside_contract",
          age_hours: 0,
        });
        const text = JSON.stringify(logs.lines);
        expect(text).not.toContain("Free Text");
        expect(text).not.toContain("https://x:org_1");
      }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
    },
  );

  it.live("keeps the row when the call does not answer in time", () => {
    const { layer, sqlite } = seeded();
    const binding: OrganisationBillingBinding = { forget: () => new Promise(() => {}) };
    const config = { ...configFor(binding), timeoutMs: 20 };
    return Effect.gen(function* () {
      const result = yield* drainOrganisationBilling(config, { nowSec: NOW });
      expect(result).toEqual({ called: 1, cleared: 0, kept: 1 });
      expect(queued(sqlite)).toEqual([{ id: "org_gone", failedAt: NOW }]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps a row the Worker refuses, and logs the refusal as an error", () => {
    const { layer, sqlite } = seeded();
    const logs = capturedLogs();
    const billing = worker([], () => ({ ok: false, error: "invalid_ref" }));
    return Effect.gen(function* () {
      const counted = countForgets();
      yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
      expect(queued(sqlite)).toEqual([{ id: "org_gone", failedAt: NOW }]);
      expect(counted.mock.calls).toEqual([["refused", 1]]);
      const errors = logs.lines.filter((line) => line.level === "ERROR");
      expect(errors.map((line) => (line.message as unknown[])[0])).toEqual([
        "org.billing forget refused",
      ]);
      expect((errors[0]!.message as unknown[])[1]).toMatchObject({
        outcome: "refused",
        error: "invalid_ref",
      });
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  it.effect("never sends a queued row whose organisation still exists", () => {
    const { layer, sqlite } = seeded();
    queue(sqlite, "org_live");
    const billing = worker([ref("org_live")]);
    return Effect.gen(function* () {
      yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
      expect(billing.calls).toEqual([ref("org_gone")]);
      expect(queued(sqlite)).toEqual([{ id: "org_live", failedAt: null }]);
      expect([...billing.held]).toEqual([ref("org_live")]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("sends only the row `only` names", () => {
    const { layer, sqlite } = seeded();
    queue(sqlite, "org_other");
    const billing = worker([]);
    return Effect.gen(function* () {
      yield* drainOrganisationBilling(configFor(billing.binding), {
        nowSec: NOW,
        only: "org_other",
      });
      expect(billing.calls).toEqual([ref("org_other")]);
      expect(queued(sqlite)).toEqual([{ id: "org_gone", failedAt: null }]);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "two passes at once over one row, one answered unavailable and one ok, end with it gone",
    () => {
      const { layer, sqlite } = seeded();
      const logs = capturedLogs();
      const down = worker([], () => ({ ok: false, error: "unavailable" }));
      const up = worker([ref("org_gone")]);
      return Effect.gen(function* () {
        // The route's pass for its own organisation and the cron's pass, together.
        const [route, cron] = yield* Effect.all(
          [
            drainOrganisationBilling(configFor(down.binding), { nowSec: NOW, only: "org_gone" }),
            drainOrganisationBilling(configFor(up.binding), { nowSec: NOW }),
          ],
          { concurrency: "unbounded" },
        );
        expect(down.calls).toEqual([ref("org_gone")]);
        expect(up.calls).toEqual([ref("org_gone")]);
        expect(route).toEqual({ called: 1, cleared: 0, kept: 1 });
        expect(cron).toEqual({ called: 1, cleared: 1, kept: 0 });
        expect(queued(sqlite)).toEqual([]);
        expect(up.held.size).toBe(0);
        expect(
          logs.lines.filter(
            (line) => (line.message as unknown[])[0] === "org.billing drain failed",
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
    },
  );

  it.each([
    ["ok", { ok: true, forgotten: true }],
    ["unavailable", { ok: false, error: "unavailable" }],
  ] as const)(
    "leaves a row queued again while its call was out (answer %s), for the next pass",
    async (_label, firstAnswer) => {
      const { layer, sqlite, db } = createTestLayerWithSqlite();
      seedProfile(sqlite, "alice");
      queue(sqlite, "org_back", NOW - 60);
      const calls: string[] = [];
      const binding: OrganisationBillingBinding = {
        forget: async (sent) => {
          calls.push(sent);
          if (calls.length > 1) return { ok: true, forgotten: true };
          // The id is made again, and deleted again, while this call is out.
          seedOrganisation(sqlite, "org_back", "alice");
          await queueBillingForgets(db, eq(organisations.id, "org_back"), NOW);
          sqlite.run("DELETE FROM organisation_members WHERE organisation_id = 'org_back'");
          sqlite.run("DELETE FROM organisations WHERE id = 'org_back'");
          return firstAnswer;
        },
      };
      const queuedAt = () =>
        sqlite
          .query(
            "SELECT queued_at AS queuedAt, failed_at AS failedAt FROM organisation_billing_forgets",
          )
          .all();

      await Effect.runPromise(
        drainOrganisationBilling(configFor(binding), { nowSec: NOW }).pipe(Effect.provide(layer)),
      );
      expect(queuedAt()).toEqual([{ queuedAt: NOW, failedAt: null }]);

      await Effect.runPromise(
        drainOrganisationBilling(configFor(binding), { nowSec: NOW + 60 }).pipe(
          Effect.provide(layer),
        ),
      );
      expect(calls).toEqual([ref("org_back"), ref("org_back")]);
      expect(queuedAt()).toEqual([]);
    },
  );

  describe("with no binding or no issuer", () => {
    const cases = [
      [
        "no binding, on a deployed tier",
        { OSN_ENV: "production", OSN_ISSUER_URL: ISSUER },
        false,
        true,
      ],
      ["no binding, on a local run", { OSN_ISSUER_URL: ISSUER }, false, false],
      ["a binding and no issuer, on a deployed tier", { OSN_ENV: "production" }, true, true],
      ["a binding and no issuer, on a local run", {}, true, true],
    ] as const;

    for (const [label, env, bound, logged] of cases) {
      it.effect(`calls nothing and keeps every row: ${label}`, () => {
        const { layer, sqlite } = seeded();
        queue(sqlite, "org_gone_too");
        const logs = capturedLogs();
        const billing = worker([ref("org_gone"), ref("org_gone_too")]);
        const config = organisationBillingConfig(env, bound ? billing.binding : null);
        return Effect.gen(function* () {
          const counted = countForgets();
          const result = yield* drainOrganisationBilling(config, { nowSec: NOW });
          expect(result).toEqual({ called: 0, cleared: 0, kept: 2 });
          expect(billing.calls).toEqual([]);
          expect(queued(sqlite)).toEqual([
            { id: "org_gone", failedAt: null },
            { id: "org_gone_too", failedAt: null },
          ]);
          // One count for every row waiting.
          expect(counted.mock.calls).toEqual([["not_configured", 2]]);
          const errors = logs.lines.filter((line) => line.level === "ERROR");
          expect(errors.length).toBe(logged ? 1 : 0);
        }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
      });
    }

    it.effect("calls nothing with the empty config", () => {
      const { layer, sqlite } = seeded();
      return Effect.gen(function* () {
        expect(yield* drainOrganisationBilling(NO_ORGANISATION_BILLING, { nowSec: NOW })).toEqual({
          called: 0,
          cleared: 0,
          kept: 1,
        });
        expect(queued(sqlite)).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    });
  });

  it.effect(
    `sends at most ${FORGETS_PER_PASS} rows a pass, ${FAILED_SLOTS} of them kept for rows that failed`,
    () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      // Three rows failed before, queued first; twenty never failed.
      queue(sqlite, "org_failed_a", NOW - 900, NOW - 600);
      queue(sqlite, "org_failed_b", NOW - 900, NOW - 300);
      queue(sqlite, "org_failed_c", NOW - 900, NOW - 100);
      const fresh = Array.from({ length: 20 }, (_, i) => `org_fresh_${String(i).padStart(2, "0")}`);
      fresh.forEach((id, i) => queue(sqlite, id, NOW - 500 + i));
      const billing = worker([]);
      return Effect.gen(function* () {
        const first = yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
        expect(first.called).toBe(FORGETS_PER_PASS);
        // The oldest never-failed rows, and the least recently failed ones,
        // though the queue holds more never-failed rows than a pass sends.
        expect(billing.calls.toSorted()).toEqual(
          [...fresh.slice(0, FORGETS_PER_PASS - FAILED_SLOTS), "org_failed_a", "org_failed_b"]
            .map(ref)
            .toSorted(),
        );
        expect(queued(sqlite).map((row) => row.id)).toContain("org_failed_c");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("gives the slots no failed row needs to never-failed rows", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const fresh = Array.from({ length: 9 }, (_, i) => `org_fresh_${i}`);
    fresh.forEach((id, i) => queue(sqlite, id, NOW - 500 + i));
    const billing = worker([]);
    return Effect.gen(function* () {
      yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
      expect(billing.calls.toSorted()).toEqual(
        fresh.slice(0, FORGETS_PER_PASS).map(ref).toSorted(),
      );
      expect(queued(sqlite)).toEqual([{ id: "org_fresh_8", failedAt: null }]);
    }).pipe(Effect.provide(layer));
  });

  describe("drainOrganisationBillingQueue, the cron's passes", () => {
    /** `count` never-failed rows, queued in order. */
    function queueMany(count: number) {
      const { layer, sqlite } = createTestLayerWithSqlite();
      for (let i = 0; i < count; i++) {
        queue(sqlite, `org_${String(i).padStart(3, "0")}`, NOW - 1_000 + i);
      }
      return { layer, sqlite };
    }

    const cases = [
      ["repeats a full pass that cleared a row, up to the cap", 30, 3, undefined, 3, 24, 6],
      ["sends one pass with a cap of one", 30, 1, undefined, 1, 8, 22],
      ["stops after a pass that was not full", 10, 3, undefined, 2, 10, 0],
      [
        "stops after a full pass that cleared nothing",
        20,
        3,
        { ok: false, error: "unavailable" },
        1,
        8,
        20,
      ],
    ] as const;

    for (const [label, rows, maxPasses, answer, passes, called, left] of cases) {
      it.effect(label, () => {
        const { layer, sqlite } = queueMany(rows);
        const billing = worker([], () => answer);
        return Effect.gen(function* () {
          const result = yield* drainOrganisationBillingQueue(configFor(billing.binding), {
            maxPasses,
            nowSec: NOW,
          });
          expect(result.passes).toBe(passes);
          expect(result.called).toBe(called);
          expect(billing.calls).toHaveLength(called);
          expect(new Set(billing.calls).size).toBe(called);
          expect(queued(sqlite)).toHaveLength(left);
        }).pipe(Effect.provide(layer));
      });
    }

    it.each([
      [undefined, 1],
      ["", 1],
      ["1", 1],
      ["3", 3],
      ["0", "invalid"],
      ["4", "invalid"],
      ["1.5", "invalid"],
      ["abc", "invalid"],
    ] as const)("reads OSN_BILLING_FORGET_MAX_PASSES %j as %j", (raw, expected) => {
      expect(billingForgetMaxPasses(raw)).toBe(expected);
    });
  });

  it.effect("logs and traces no organisation id and no reference", () => {
    const { layer, sqlite } = seeded();
    queue(sqlite, "org_refused");
    queue(sqlite, "org_failing");
    const logs = capturedLogs();
    const spans: Tracer.NativeSpan[] = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    const billing = worker([ref("org_gone")], (_call, sent) =>
      sent.endsWith("org_refused")
        ? { ok: false, error: "invalid_ref" }
        : sent.endsWith("org_failing")
          ? { ok: false, error: "unavailable" }
          : undefined,
    );
    return Effect.gen(function* () {
      yield* drainOrganisationBilling(configFor(billing.binding), { nowSec: NOW });
      expect(billing.calls).toHaveLength(3);
      expect(logs.lines.length).toBeGreaterThan(0);
      expect(spans.map((span) => span.name)).toContain("org.billing.forget");
      const text = JSON.stringify([
        logs.lines,
        spans.map((span) => ({ name: span.name, attributes: [...span.attributes] })),
      ]);
      for (const id of ["org_gone", "org_refused", "org_failing", ISSUER]) {
        expect(text).not.toContain(id);
      }
    }).pipe(
      Effect.provide(layer),
      Effect.provide(logs.layer),
      Effect.provide(Layer.succeed(Tracer.Tracer)(tracer)),
    );
  });
});

describe("a hard delete, then the drain", () => {
  it.effect(
    "sends the deleted organisation's reference, not the passed-on one's or another account's",
    () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      seedProfile(sqlite, "alice", NOW - 8 * 86_400);
      seedProfile(sqlite, "bob");
      seedProfile(sqlite, "eve");
      seedOrganisation(sqlite, "org_alone", "alice");
      seedOrganisation(sqlite, "org_passed", "alice");
      sqlite.run(
        "INSERT INTO organisation_members (id, organisation_id, profile_id, role, created_at) VALUES ('orgm_bob', 'org_passed', 'usr_bob', 'admin', 10)",
      );
      seedOrganisation(sqlite, "org_eve", "eve");
      // Every app is done with alice's job, and its window closed a day ago.
      const now = Math.floor(Date.now() / 1_000);
      sqlite.run(
        "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, pulse_done_at, zap_done_at, cire_done_at) VALUES ('acc_alice', ?, ?, ?, ?, ?)",
        [now - 8 * 86_400, now - 86_400, now - 86_400, now - 86_400, now - 86_400],
      );
      const billing = worker([ref("org_alone"), ref("org_passed"), ref("org_eve")]);
      return Effect.gen(function* () {
        yield* runHardDeleteSweep({ batchSize: 4 });
        expect(queued(sqlite)).toEqual([{ id: "org_alone", failedAt: null }]);

        yield* drainOrganisationBilling(configFor(billing.binding));
        expect(billing.calls).toEqual(["https://id.musubi.social:org_alone"]);
        expect(queued(sqlite)).toEqual([]);
        expect([...billing.held].toSorted()).toEqual([ref("org_eve"), ref("org_passed")]);
      }).pipe(Effect.provide(layer));
    },
  );
});
