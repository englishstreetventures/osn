import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  setDefaultTimeout,
  spyOn,
} from "bun:test";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import {
  accounts,
  appEnrollments,
  connections,
  deletionJobs,
  handleHolds,
  organisationMembers,
  organisations,
  passkeys,
  recoveryCodes,
  securityEvents,
  serviceAccountKeys,
  serviceAccounts,
  sessions,
  totpCredentials,
  users,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import {
  clearPublicKeyCache,
  createArcToken,
  exportKeyToJwk,
  generateArcKeyPair,
} from "@shared/crypto";
import { base32Decode, deriveTotpCode } from "@shared/crypto/totp";
import { commitBatch, createD1Db, driverErrorText } from "@shared/db-utils";
import { makeLogEmailLive, type EmailService } from "@shared/email";
import { Temporal } from "@shared/temporal";
import * as webauthn from "@simplewebauthn/server";
import { count, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import { fromEpochSeconds, now as clockNow, toDbDate, toEpochSeconds } from "../../src/lib/clock";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import {
  createTotpKeyRing,
  decryptTotpSecret,
  generateEphemeralTotpEncryptionKey,
  TOTP_KEY_VERSION,
  type TotpKeyRing,
} from "../../src/lib/totp-secret-crypto";
import { UNIQUE_CONSTRAINT_ERROR } from "../../src/lib/unique-constraint";
import * as metrics from "../../src/metrics";
import { createInternalGraphRoutes } from "../../src/routes/graph-internal";
import {
  cancelErasure,
  getDeletionStatus,
  requestErasure,
} from "../../src/services/account-erasure";
import { createAuthService, type AuthConfig } from "../../src/services/auth";
import {
  MAX_PASSKEYS_PER_ACCOUNT,
  RECOVERY_ENROLMENT_PASSKEY_CEILING,
} from "../../src/services/auth/constants";
import { createRecommendationService } from "../../src/services/recommendations";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { completeTotpStepUp, mintStepUpToken } from "../helpers/step-up-session";

const realVerifyRegistration = webauthn.verifyRegistrationResponse;
let stubAttestation = false;
void mock.module("@simplewebauthn/server", () => ({
  ...webauthn,
  verifyRegistrationResponse: (async (...args: Parameters<typeof realVerifyRegistration>) =>
    stubAttestation
      ? {
          verified: true,
          registrationInfo: {
            credential: {
              id: `cred-d1-${crypto.randomUUID()}`,
              publicKey: new Uint8Array([1, 2, 3, 4]),
              counter: 0,
              transports: undefined,
            },
            aaguid: "00000000-0000-0000-0000-000000000000",
            credentialBackedUp: false,
            credentialDeviceType: "singleDevice",
          },
        }
      : realVerifyRegistration(...args)) as typeof realVerifyRegistration,
}));

/* eslint-disable no-await-in-loop */

const ACCOUNT_ID = "acc_d1test";

const MF_TIMEOUT_MS = 30_000;
setDefaultTimeout(MF_TIMEOUT_MS);

let mf: Miniflare;
let d1: DrizzleD1;
let layer: Layer.Layer<Db>;
let rawDb: ReturnType<typeof createD1Db>;

const run = <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

const D1_WORKER = `
export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response("ok");
    try {
      const statements = await request.json();
      await env.DB.batch(statements.map((s) => env.DB.prepare(s.sql).bind(...s.params)));
      return Response.json({ ran: statements.length });
    } catch (error) {
      return new Response(String(error), { status: 500 });
    }
  },
};
`;

const seedInWorkerd = async (
  queries: ReadonlyArray<{ toSQL(): { sql: string; params: unknown[] } }>,
): Promise<void> => {
  if (queries.length === 0) return;
  const res = await mf.dispatchFetch("http://d1.test/", {
    method: "POST",
    body: JSON.stringify(queries.map((q) => q.toSQL())),
  });
  if (!res.ok) throw new Error(`seed batch failed: ${await res.text()}`);
};

function trackRowsRead(
  base: DrizzleD1,
  tableHint: string,
): { d1: DrizzleD1; total: () => Promise<number> } {
  let total = 0;
  const pending: Promise<void>[] = [];
  const tracked = new Proxy(base, {
    get(target, prop, receiver) {
      if (prop !== "prepare") return Reflect.get(target, prop, receiver);
      return (query: string) => {
        const stmt = target.prepare(query);
        if (!query.includes(tableHint)) return stmt;
        return new Proxy(stmt, {
          get(stmtTarget, stmtProp, stmtReceiver) {
            if (stmtProp !== "bind") return Reflect.get(stmtTarget, stmtProp, stmtReceiver);
            return (...values: unknown[]) => {
              pending.push(
                target
                  .prepare(query)
                  .bind(...values)
                  .all()
                  .then((res) => {
                    total += res.meta.rows_read ?? 0;
                    return undefined;
                  }),
              );
              return stmtTarget.bind(...values);
            };
          },
        });
      };
    },
  });
  return {
    d1: tracked,
    total: async () => {
      await Promise.all(pending);
      return total;
    },
  };
}

function raceInsertBeforeQuery(
  base: DrizzleD1,
  sqlHint: string,
  beforeQuery: () => Promise<void>,
  onFire: (query: string) => void = () => {},
): DrizzleD1 {
  let armed = true;
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop !== "prepare") return Reflect.get(target, prop, receiver);
      return (query: string) => {
        const stmt = target.prepare(query);
        if (!armed || !query.includes(sqlHint)) return stmt;
        return new Proxy(stmt, {
          get(stmtTarget, stmtProp, stmtReceiver) {
            if (stmtProp !== "bind") return Reflect.get(stmtTarget, stmtProp, stmtReceiver);
            return (...values: unknown[]) => {
              const bound = stmtTarget.bind(...values);
              return new Proxy(bound, {
                get(boundTarget, boundProp, boundReceiver) {
                  if (boundProp !== "raw" && boundProp !== "all" && boundProp !== "run") {
                    return Reflect.get(boundTarget, boundProp, boundReceiver);
                  }
                  const orig = (
                    Reflect.get(boundTarget, boundProp, boundReceiver) as (
                      ...args: unknown[]
                    ) => unknown
                  ).bind(boundTarget);
                  return async (...args: unknown[]) => {
                    armed = false;
                    onFire(query);
                    await beforeQuery();
                    return orig(...args);
                  };
                },
              });
            };
          },
        });
      };
    },
  });
}

const seedAccount = async (): Promise<void> => {
  const ts = toDbDate(clockNow());
  await rawDb.insert(accounts).values({
    id: ACCOUNT_ID,
    email: "d1@example.com",
    passkeyUserId: crypto.randomUUID(),
    createdAt: ts,
    updatedAt: ts,
  });
};

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: D1_WORKER,
    d1Databases: { DB: ":memory:" },
  });
  d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
  for (const stmt of createSchemaSql()) {
    await d1.prepare(stmt).run();
  }
  rawDb = createD1Db(d1);
  layer = Layer.succeed(Db, { db: rawDb });
});

afterAll(async () => {
  await mf?.dispose();
});

beforeEach(async () => {
  for (const table of [
    deletionJobs,
    handleHolds,
    securityEvents,
    sessions,
    passkeys,
    recoveryCodes,
    totpCredentials,
    appEnrollments,
    connections,
    organisationMembers,
    organisations,
    users,
    accounts,
  ]) {
    await rawDb.delete(table);
  }
  await seedAccount();
});

describe("osn/api account erasure over real D1 (Miniflare)", () => {
  it("requestErasure tombstones the account and schedules its job on D1", async () => {
    const out = await run(
      requestErasure({
        accountId: ACCOUNT_ID,
        cancel: { sessionId: "ses_keep", familyId: "fam_keep" },
        heldHandleDigest: makeHeldHandleDigest(undefined),
      }),
    );
    expect(out.newlyScheduled).toBe(true);

    const acct = await rawDb.select().from(accounts).where(eq(accounts.id, ACCOUNT_ID));
    expect(acct[0]!.deletedAt).not.toBeNull();

    const status = await run(getDeletionStatus(ACCOUNT_ID));
    expect(status.scheduled).toBe(true);
  });

  it("cancelErasure clears the job + un-tombstones via the async batch path", async () => {
    await run(
      requestErasure({
        accountId: ACCOUNT_ID,
        cancel: { sessionId: "ses_keep", familyId: "fam_keep" },
        heldHandleDigest: makeHeldHandleDigest(undefined),
      }),
    );
    const cancelled = await run(cancelErasure(ACCOUNT_ID));
    expect(cancelled.cancelled).toBe(true);

    const acct = await rawDb.select().from(accounts).where(eq(accounts.id, ACCOUNT_ID));
    expect(acct[0]!.deletedAt).toBeNull();
    expect((await run(getDeletionStatus(ACCOUNT_ID))).scheduled).toBe(false);
  });
});

describe("TOTP blob columns over real D1 (Miniflare)", () => {
  const STEP_SECONDS = 30;
  const currentStep = () => Math.floor(clockNow().epochMilliseconds / 1000 / STEP_SECONDS);

  let config: AuthConfig;
  beforeAll(async () => {
    config = await makeTestAuthConfig();
  });

  const serviceWith = (ring: TotpKeyRing) =>
    createAuthService({ ...config, totpEncryptionKeys: ring });

  const withEmail = <A, E>(eff: Effect.Effect<A, E, Db | EmailService>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(Layer.merge(layer, makeLogEmailLive().layer))));

  const enrolled = async (
    service: ReturnType<typeof createAuthService>,
    email: string,
    handle: string,
  ) => {
    const profile = await run(service.registerProfile(email, handle));
    const stepUpToken = await run(
      mintStepUpToken(service, profile.accountId, "passkey", "totp_enroll"),
    );
    const { totpSecret } = await run(service.beginTotpEnrollment(profile.accountId, stepUpToken));
    const secret = base32Decode(totpSecret);
    const step = currentStep();
    const code = await deriveTotpCode(secret, step);
    await withEmail(service.completeTotpEnrollment(profile.accountId, code, "D1 phone"));
    return { accountId: profile.accountId, secret, step };
  };

  const credentialRow = async (accountId: string) => {
    const rows = await rawDb
      .select()
      .from(totpCredentials)
      .where(eq(totpCredentials.accountId, accountId));
    expect(rows).toHaveLength(1);
    return rows[0]!;
  };

  it("round-trips a ciphertext and IV through a real D1 write and read", async () => {
    const ring = createTotpKeyRing(await generateEphemeralTotpEncryptionKey());
    const { accountId, secret, step } = await enrolled(
      serviceWith(ring),
      "d1-totp-enrol@example.com",
      "d1totpenrol",
    );

    const row = await credentialRow(accountId);
    const opened = await decryptTotpSecret(ring, accountId, row);
    expect(Buffer.from(opened.secret).equals(Buffer.from(secret))).toBe(true);
    expect(row.keyVersion).toBe(TOTP_KEY_VERSION);
    expect(row.lastUsedStep).toBe(step);
  });

  it("round-trips a re-encrypted ciphertext through a real D1 conditional UPDATE", async () => {
    const k1 = await generateEphemeralTotpEncryptionKey();
    const k2 = await generateEphemeralTotpEncryptionKey();
    const { accountId, secret, step } = await enrolled(
      serviceWith(createTotpKeyRing(k1)),
      "d1-totp-rekey@example.com",
      "d1totprekey",
    );

    await run(
      completeTotpStepUp(
        serviceWith(createTotpKeyRing(k2, k1)),
        accountId,
        await deriveTotpCode(secret, step + 1),
      ),
    );

    const row = await credentialRow(accountId);
    expect(row.keyVersion).toBe(TOTP_KEY_VERSION + 1);
    expect(row.lastUsedStep).toBe(step + 1);
    const opened = await decryptTotpSecret(createTotpKeyRing(k2), accountId, row);
    expect(Buffer.from(opened.secret).equals(Buffer.from(secret))).toBe(true);
  });

  it("writes no ciphertext when the single-use guard rejects", async () => {
    const k1 = await generateEphemeralTotpEncryptionKey();
    const k2 = await generateEphemeralTotpEncryptionKey();
    const { accountId, secret, step } = await enrolled(
      serviceWith(createTotpKeyRing(k1)),
      "d1-totp-guard@example.com",
      "d1totpguard",
    );
    const before = await credentialRow(accountId);
    expect(before.lastUsedStep).toBe(step);

    const spent = await deriveTotpCode(secret, step);
    const verified = spyOn(metrics, "metricTotpVerified");
    let verdicts: unknown[] = [];
    const outcome = await Effect.runPromise(
      Effect.result(
        completeTotpStepUp(serviceWith(createTotpKeyRing(k2, k1)), accountId, spent).pipe(
          Effect.provide(layer),
        ),
      ),
    ).finally(() => {
      verdicts = verified.mock.calls.map(([verdict]) => verdict);
      verified.mockRestore();
    });
    expect(outcome._tag).toBe("Failure");
    expect(outcome).toMatchObject({
      failure: { _tag: "AuthError", message: "Invalid or expired code" },
    });
    expect(verdicts).toEqual(["replayed"]);

    const row = await credentialRow(accountId);
    expect(Buffer.from(row.secretCiphertext).equals(Buffer.from(before.secretCiphertext))).toBe(
      true,
    );
    expect(Buffer.from(row.iv).equals(Buffer.from(before.iv))).toBe(true);
    expect(row.keyVersion).toBe(TOTP_KEY_VERSION);
    expect(row.lastUsedStep).toBe(step);
  });

  it("enforces one CONFIRMED credential per account through the partial unique index", async () => {
    const nowSec = toEpochSeconds(clockNow());
    const base = {
      accountId: ACCOUNT_ID,
      secretCiphertext: Buffer.from(new Uint8Array(36)),
      iv: Buffer.from(new Uint8Array(12)),
      keyVersion: 1,
      createdAt: nowSec,
    };

    await rawDb
      .insert(totpCredentials)
      .values({ ...base, id: "totp_d1uniq1", confirmedAt: nowSec });

    let threw = false;
    try {
      await rawDb
        .insert(totpCredentials)
        .values({ ...base, id: "totp_d1uniq2", confirmedAt: nowSec });
    } catch (e) {
      threw = true;
      expect(UNIQUE_CONSTRAINT_ERROR.test(driverErrorText(e))).toBe(true);
    }
    expect(threw).toBe(true);

    await rawDb.insert(totpCredentials).values({ ...base, id: "totp_d1uniq3", confirmedAt: null });
    const all = await rawDb
      .select()
      .from(totpCredentials)
      .where(eq(totpCredentials.accountId, ACCOUNT_ID));
    expect(all).toHaveLength(2);
  });

  it("cascades the credential away when the account row goes", async () => {
    const nowSec = toEpochSeconds(clockNow());
    await rawDb.insert(totpCredentials).values({
      id: "totp_d1cascade",
      accountId: ACCOUNT_ID,
      secretCiphertext: Buffer.from(new Uint8Array(36)),
      iv: Buffer.from(new Uint8Array(12)),
      keyVersion: 1,
      confirmedAt: nowSec,
      createdAt: nowSec,
    });

    await rawDb.delete(sessions).where(eq(sessions.accountId, ACCOUNT_ID));
    await rawDb.delete(users).where(eq(users.accountId, ACCOUNT_ID));
    await rawDb.delete(accounts).where(eq(accounts.id, ACCOUNT_ID));

    expect(await rawDb.select().from(totpCredentials)).toHaveLength(0);
  });
});

describe("UNIQUE_CONSTRAINT_ERROR over real D1 (Miniflare)", () => {
  it("matches a duplicate-email conflict raised through commitBatch", async () => {
    const ts = toDbDate(clockNow());
    let threw = false;
    try {
      await commitBatch(rawDb, [
        rawDb.insert(accounts).values({
          id: "acc_d1test_dup",
          email: "d1@example.com",
          passkeyUserId: crypto.randomUUID(),
          createdAt: ts,
          updatedAt: ts,
        }),
      ]);
    } catch (e) {
      threw = true;
      const msg = e instanceof Error ? e.message : String(e);
      expect(UNIQUE_CONSTRAINT_ERROR.test(msg)).toBe(true);
    }
    expect(threw).toBe(true);
  });

  it("does not match a foreign-key violation raised through commitBatch", async () => {
    const ts = toDbDate(clockNow());
    let threw = false;
    try {
      await commitBatch(rawDb, [
        rawDb.insert(users).values({
          id: "usr_d1test_orphan",
          accountId: "acc_does_not_exist",
          handle: "orphan",
          createdAt: ts,
          updatedAt: ts,
        }),
      ]);
    } catch (e) {
      threw = true;
      const msg = e instanceof Error ? e.message : String(e);
      expect(UNIQUE_CONSTRAINT_ERROR.test(msg)).toBe(false);
    }
    expect(threw).toBe(true);
  });
});

describe("osn/api recommendations co-member fan-out over real D1 (Miniflare)", () => {
  it("stays within the MAX_ORG_COMEMBER_ROWS budget even when one organisation has far more members than its share", async () => {
    const callerId = "usr_boundtest_caller";
    const callerAccountId = "acc_boundtest_caller";
    const ts = toDbDate(clockNow());
    const ORG_COUNT = 10;
    const OVERSIZED_ORG_ID = "org_boundtest_0";
    const MEMBER_COUNT = 500;
    const memberIndices = Array.from({ length: MEMBER_COUNT }, (_, n) => n);

    await seedInWorkerd([
      rawDb.insert(accounts).values({
        id: callerAccountId,
        email: "boundtest-caller@example.com",
        passkeyUserId: crypto.randomUUID(),
        createdAt: ts,
        updatedAt: ts,
      }),
      rawDb.insert(users).values({
        id: callerId,
        accountId: callerAccountId,
        handle: "boundtest_caller",
        createdAt: ts,
        updatedAt: ts,
      }),
      ...Array.from({ length: ORG_COUNT }, (_, i) => [
        rawDb.insert(organisations).values({
          id: `org_boundtest_${i}`,
          handle: `boundtest${i}`,
          name: `Bound Test Org ${i}`,
          ownerId: callerId,
          createdAt: ts,
          updatedAt: ts,
        }),
        rawDb.insert(organisationMembers).values({
          id: `orgm_boundtest_caller_${i}`,
          organisationId: `org_boundtest_${i}`,
          profileId: callerId,
          role: "admin",
          createdAt: ts,
        }),
      ]).flat(),
      ...memberIndices.map((n) =>
        rawDb.insert(accounts).values({
          id: `acc_boundtest_m${n}`,
          email: `boundtest-m${n}@example.com`,
          passkeyUserId: crypto.randomUUID(),
          createdAt: ts,
          updatedAt: ts,
        }),
      ),
      ...memberIndices.map((n) =>
        rawDb.insert(users).values({
          id: `usr_boundtest_m${n}`,
          accountId: `acc_boundtest_m${n}`,
          handle: `boundtestm${n}`,
          createdAt: ts,
          updatedAt: ts,
        }),
      ),
      ...memberIndices.map((n) =>
        rawDb.insert(organisationMembers).values({
          id: `orgm_boundtest_m${n}`,
          organisationId: OVERSIZED_ORG_ID,
          profileId: `usr_boundtest_m${n}`,
          role: "member" as const,
          createdAt: ts,
        }),
      ),
    ]);

    const [seeded] = await rawDb
      .select({ members: count() })
      .from(organisationMembers)
      .where(eq(organisationMembers.organisationId, OVERSIZED_ORG_ID));
    expect(seeded!.members).toBe(MEMBER_COUNT + 1);

    const { d1: trackedD1, total } = trackRowsRead(d1, "organisation_members");
    const trackedLayer = Layer.succeed(Db, { db: createD1Db(trackedD1) });
    const recs = createRecommendationService();

    const suggestions = await Effect.runPromise(
      recs.suggestConnections(callerId, 50).pipe(Effect.provide(trackedLayer)),
    );

    const rowsRead = await total();
    expect(suggestions.length).toBeGreaterThan(0);
    expect(rowsRead).toBeLessThanOrEqual(300);
    expect(rowsRead).toBeGreaterThanOrEqual(200);
  });

  it("does not throw for a caller in 6 organisations, one more than D1's compound SELECT allows", async () => {
    const callerId = "usr_sixorg_caller";
    const callerAccountId = "acc_sixorg_caller";
    const ts = toDbDate(clockNow());
    await rawDb.insert(accounts).values({
      id: callerAccountId,
      email: "sixorg-caller@example.com",
      passkeyUserId: crypto.randomUUID(),
      createdAt: ts,
      updatedAt: ts,
    });
    await rawDb.insert(users).values({
      id: callerId,
      accountId: callerAccountId,
      handle: "sixorg_caller",
      createdAt: ts,
      updatedAt: ts,
    });

    const ORG_COUNT = 6;
    for (let i = 0; i < ORG_COUNT; i++) {
      const organisationId = `org_sixorg_${i}`;
      const memberAccountId = `acc_sixorg_m${i}`;
      const memberId = `usr_sixorg_m${i}`;
      // eslint-disable-next-line no-await-in-loop -- sequential, FK-ordered seeding
      await rawDb.insert(organisations).values({
        id: organisationId,
        handle: `sixorg${i}`,
        name: `Six Org ${i}`,
        ownerId: callerId,
        createdAt: ts,
        updatedAt: ts,
      });
      // eslint-disable-next-line no-await-in-loop
      await rawDb.insert(organisationMembers).values({
        id: `orgm_sixorg_caller_${i}`,
        organisationId,
        profileId: callerId,
        role: "admin",
        createdAt: ts,
      });
      // eslint-disable-next-line no-await-in-loop
      await rawDb.insert(accounts).values({
        id: memberAccountId,
        email: `sixorg-m${i}@example.com`,
        passkeyUserId: crypto.randomUUID(),
        createdAt: ts,
        updatedAt: ts,
      });
      // eslint-disable-next-line no-await-in-loop
      await rawDb.insert(users).values({
        id: memberId,
        accountId: memberAccountId,
        handle: `sixorgm${i}`,
        createdAt: ts,
        updatedAt: ts,
      });
      // eslint-disable-next-line no-await-in-loop
      await rawDb.insert(organisationMembers).values({
        id: `orgm_sixorg_m${i}`,
        organisationId,
        profileId: memberId,
        role: "member" as const,
        createdAt: ts,
      });
    }

    const recs = createRecommendationService();
    const suggestions = await run(recs.suggestConnections(callerId, 50));

    expect(suggestions.length).toBe(ORG_COUNT);
  });
});

describe("osn/api recommendations FOF fan-out over real D1 (Miniflare)", () => {
  it("suggestConnections answers for a caller with 60 accepted connections, past D1's 100-bound-parameter cap at two binds per id", async () => {
    const callerId = "usr_bindtest_caller";
    const callerAccountId = "acc_bindtest_caller";
    const ts = toDbDate(clockNow());
    const FRIEND_COUNT = 60;
    const FOF_CANDIDATE_COUNT = 3;
    const person = (accountId: string, id: string, handle: string) => [
      rawDb.insert(accounts).values({
        id: accountId,
        email: `${handle}@example.com`,
        passkeyUserId: crypto.randomUUID(),
        createdAt: ts,
        updatedAt: ts,
      }),
      rawDb.insert(users).values({ id, accountId, handle, createdAt: ts, updatedAt: ts }),
    ];
    const accepted = (id: string, requesterId: string, addresseeId: string) =>
      rawDb.insert(connections).values({
        id,
        requesterId,
        addresseeId,
        status: "accepted",
        createdAt: ts,
        updatedAt: ts,
      });

    await seedInWorkerd([
      ...person(callerAccountId, callerId, "bindtest_caller"),
      ...Array.from({ length: FRIEND_COUNT }, (_, i) => [
        ...person(`acc_bindtest_f${i}`, `usr_bindtest_f${i}`, `bindtestf${i}`),
        accepted(`conn_bindtest_${i}`, callerId, `usr_bindtest_f${i}`),
      ]).flat(),
      ...Array.from({ length: FOF_CANDIDATE_COUNT }, (_, i) => [
        ...person(`acc_bindtest_fof${i}`, `usr_bindtest_fof${i}`, `bindtestfof${i}`),
        accepted(`conn_bindtest_fof_${i}`, `usr_bindtest_f${i}`, `usr_bindtest_fof${i}`),
      ]).flat(),
    ]);

    const recs = createRecommendationService();
    const suggestions = await run(recs.suggestConnections(callerId, 50));

    const suggestedHandles = suggestions.map((s) => s.handle);
    for (let i = 0; i < FOF_CANDIDATE_COUNT; i++) {
      expect(suggestedHandles).toContain(`bindtestfof${i}`);
    }
    for (const s of suggestions) {
      expect(s.handle.startsWith("bindtestf") && !s.handle.startsWith("bindtestfof")).toBe(false);
    }
  });

  it("does not suggest a connection the caller accepted, in a second in-flight request, between step 1 and the FOF fan-out", async () => {
    const callerId = "usr_racetest_caller";
    const callerAccountId = "acc_racetest_caller";
    const ts = toDbDate(clockNow());
    await rawDb.insert(accounts).values({
      id: callerAccountId,
      email: "racetest-caller@example.com",
      passkeyUserId: crypto.randomUUID(),
      createdAt: ts,
      updatedAt: ts,
    });
    await rawDb.insert(users).values({
      id: callerId,
      accountId: callerAccountId,
      handle: "racetest_caller",
      createdAt: ts,
      updatedAt: ts,
    });

    const friendId = "usr_racetest_friend";
    await rawDb.insert(accounts).values({
      id: "acc_racetest_friend",
      email: "racetest-friend@example.com",
      passkeyUserId: crypto.randomUUID(),
      createdAt: ts,
      updatedAt: ts,
    });
    await rawDb.insert(users).values({
      id: friendId,
      accountId: "acc_racetest_friend",
      handle: "racetest_friend",
      createdAt: ts,
      updatedAt: ts,
    });
    await rawDb.insert(connections).values({
      id: "conn_racetest_friend",
      requesterId: friendId,
      addresseeId: callerId,
      status: "accepted",
      createdAt: ts,
      updatedAt: ts,
    });

    const lateId = "usr_racetest_late";
    await rawDb.insert(accounts).values({
      id: "acc_racetest_late",
      email: "racetest-late@example.com",
      passkeyUserId: crypto.randomUUID(),
      createdAt: ts,
      updatedAt: ts,
    });
    await rawDb.insert(users).values({
      id: lateId,
      accountId: "acc_racetest_late",
      handle: "racetest_late",
      createdAt: ts,
      updatedAt: ts,
    });

    let firedOn = "";
    const racedD1 = raceInsertBeforeQuery(
      d1,
      '"requester_id", "addressee_id" from "connections"',
      async () => {
        await rawDb.insert(connections).values({
          id: "conn_racetest_late",
          requesterId: lateId,
          addresseeId: callerId,
          status: "accepted",
          createdAt: toDbDate(clockNow()),
          updatedAt: toDbDate(clockNow()),
        });
      },
      (query) => {
        firedOn = query;
      },
    );
    const racedLayer = Layer.succeed(Db, { db: createD1Db(racedD1) });

    const recs = createRecommendationService();
    const suggestions = await Effect.runPromise(
      recs.suggestConnections(callerId, 50).pipe(Effect.provide(racedLayer)),
    );

    expect(firedOn.startsWith('select "requester_id", "addressee_id" from "connections"')).toBe(
      true,
    );
    expect(firedOn).toContain("in (select");

    const lateEdge = await rawDb
      .select()
      .from(connections)
      .where(eq(connections.id, "conn_racetest_late"));
    expect(lateEdge).toHaveLength(1);

    const suggestedHandles = suggestions.map((s) => s.handle);
    expect(suggestedHandles).not.toContain("racetest_late");
  });
});

describe("recovery passkey reclaim over real D1 (Miniflare)", () => {
  let auth: ReturnType<typeof createAuthService>;
  beforeAll(async () => {
    auth = createAuthService(await makeTestAuthConfig());
    stubAttestation = true;
  });
  afterAll(() => {
    stubAttestation = false;
  });

  const withEmail = <A, E>(eff: Effect.Effect<A, E, Db | EmailService>) =>
    eff.pipe(Effect.provide(Layer.merge(layer, makeLogEmailLive().layer)));

  const recoveredAtSec = () => toEpochSeconds(clockNow()) - 60;

  const seedPasskey = (
    accountId: string,
    id: string,
    provenanceAmr: string | null,
    createdAt: Date,
  ) =>
    rawDb.insert(passkeys).values({
      id,
      accountId,
      credentialId: `d1-${id}`,
      publicKey: "AQIDBA==",
      counter: 0,
      transports: null,
      createdAt,
      label: null,
      provenanceAmr,
      lastUsedAt: null,
      aaguid: null,
      backupEligible: false,
      backupState: false,
      updatedAt: toEpochSeconds(clockNow()),
    });

  const onTheCeiling = async (handle: string) => {
    const user = await run(auth.registerProfile(`${handle}@example.com`, handle));
    const recoveredAt = recoveredAtSec();
    for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
      await seedPasskey(
        user.accountId,
        `pk_d1_own${i}`,
        "webauthn",
        toDbDate(clockNow().subtract({ hours: 1 })),
      );
    }
    await seedPasskey(
      user.accountId,
      "pk_d1_lent",
      "recovery",
      toDbDate(fromEpochSeconds(recoveredAt + 5)),
    );
    await rawDb
      .update(accounts)
      .set({ lastRecoveredAt: recoveredAt })
      .where(eq(accounts.id, user.accountId));
    const restricted = await run(
      auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      ),
    );
    return {
      accountId: user.accountId,
      sessionHash: auth.hashSessionToken(restricted.refreshToken),
    };
  };

  const enrol = (accountId: string, sessionHash: string) =>
    Effect.runPromise(
      Effect.result(
        withEmail(
          Effect.gen(function* () {
            yield* auth.beginPasskeyRegistration(accountId, undefined, {
              recoverySessionHash: sessionHash,
            });
            yield* auth.completePasskeyRegistration(
              accountId,
              {
                id: "x",
                rawId: "x",
                response: {},
                type: "public-key",
                clientExtensionResults: {},
              } as never,
              sessionHash,
            );
          }),
        ),
      ),
    );

  const passkeyIds = async (accountId: string) =>
    (await rawDb.select().from(passkeys).where(eq(passkeys.accountId, accountId))).map(
      (row) => row.id,
    );

  it("reclaims the credential this recovery lent: one out, one in, and one passkey_reclaimed event", async () => {
    const { accountId, sessionHash } = await onTheCeiling("d1reclaim");

    expect((await enrol(accountId, sessionHash))._tag).toBe("Success");

    const ids = await passkeyIds(accountId);
    expect(ids).not.toContain("pk_d1_lent");
    expect(ids).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING);
    for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) expect(ids).toContain(`pk_d1_own${i}`);

    const events = await rawDb
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.accountId, accountId));
    expect(events.filter((e) => e.kind === "passkey_reclaimed")).toHaveLength(1);
  });

  it("rolls the delete back when a statement beside it fails", async () => {
    const { accountId, sessionHash } = await onTheCeiling("d1rollback");

    await d1
      .prepare(
        "CREATE TRIGGER d1_refuse_security_events BEFORE INSERT ON security_events BEGIN SELECT RAISE(ABORT, 'refused by the test'); END",
      )
      .run();
    const outcome = await enrol(accountId, sessionHash).finally(() =>
      d1.prepare("DROP TRIGGER IF EXISTS d1_refuse_security_events").run(),
    );
    expect(outcome._tag).toBe("Failure");
    const failure = outcome._tag === "Failure" ? outcome.failure : null;
    expect(failure?._tag).toBe("DatabaseError");
    expect(driverErrorText(failure)).toContain("refused by the test");

    const ids = await passkeyIds(accountId);
    expect(ids).toContain("pk_d1_lent");
    expect(ids).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING);
  });
});

describe("a sign-up's first passkey and its session's lift over real D1 (Miniflare)", () => {
  let auth: ReturnType<typeof createAuthService>;
  beforeAll(async () => {
    auth = createAuthService(await makeTestAuthConfig());
    stubAttestation = true;
  });
  afterAll(() => {
    stubAttestation = false;
  });

  const signedUp = async (handle: string) => {
    const user = await run(auth.registerProfile(`${handle}@example.com`, handle));
    const restricted = await run(
      auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      ),
    );
    const sessionHash = auth.hashSessionToken(restricted.refreshToken);
    await rawDb
      .update(sessions)
      .set({ restrictedAmr: "signup" })
      .where(eq(sessions.id, sessionHash));
    return { accountId: user.accountId, sessionHash };
  };

  const enrol = (accountId: string, sessionHash: string) =>
    Effect.runPromise(
      Effect.result(
        Effect.gen(function* () {
          yield* auth.beginPasskeyRegistration(accountId, undefined, {
            recoverySessionHash: sessionHash,
          });
          yield* auth.completePasskeyRegistration(
            accountId,
            {
              id: "x",
              rawId: "x",
              response: {},
              type: "public-key",
              clientExtensionResults: {},
            } as never,
            sessionHash,
          );
        }).pipe(Effect.provide(Layer.merge(layer, makeLogEmailLive().layer))),
      ),
    );

  const sessionRow = async (sessionHash: string) =>
    (
      await rawDb
        .select({
          restrictedUntil: sessions.restrictedUntil,
          restrictedAmr: sessions.restrictedAmr,
          expiresAt: sessions.expiresAt,
        })
        .from(sessions)
        .where(eq(sessions.id, sessionHash))
    )[0];

  const passkeyCount = async (accountId: string) =>
    (await rawDb.select().from(passkeys).where(eq(passkeys.accountId, accountId))).length;

  it("lifts the session in the batch that adds the first passkey", async () => {
    const { accountId, sessionHash } = await signedUp("d1signuplift");

    expect((await enrol(accountId, sessionHash))._tag).toBe("Success");

    expect(await passkeyCount(accountId)).toBe(1);
    const row = await sessionRow(sessionHash);
    expect(row?.restrictedUntil).toBeNull();
    expect(row?.restrictedAmr).toBeNull();
    expect(row!.expiresAt - toEpochSeconds(clockNow())).toBeGreaterThan(15 * 60);
  });

  it("adds no passkey when the lift cannot commit, so no session stays restricted beside one", async () => {
    const { accountId, sessionHash } = await signedUp("d1signupatomic");

    await d1
      .prepare(
        "CREATE TRIGGER d1_refuse_session_updates BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'refused by the test'); END",
      )
      .run();
    const outcome = await enrol(accountId, sessionHash).finally(() =>
      d1.prepare("DROP TRIGGER IF EXISTS d1_refuse_session_updates").run(),
    );
    expect(outcome._tag).toBe("Failure");
    const failure = outcome._tag === "Failure" ? outcome.failure : null;
    expect(failure?._tag).toBe("DatabaseError");
    expect(driverErrorText(failure)).toContain("refused by the test");

    expect(await passkeyCount(accountId)).toBe(0);
    const row = await sessionRow(sessionHash);
    expect(row?.restrictedAmr).toBe("signup");
    expect(row?.restrictedUntil).not.toBeNull();
  });
});

const seedProfiles = async (prefix: string, total: number): Promise<string[]> => {
  const ts = toDbDate(clockNow());
  const ids = Array.from({ length: total }, (_, i) => `usr_${prefix}_${i}`);
  await seedInWorkerd(
    ids.map((id, i) =>
      rawDb.insert(users).values({
        id,
        accountId: ACCOUNT_ID,
        handle: `${prefix}${String(i).padStart(3, "0")}`,
        displayName: null,
        avatarUrl: null,
        isDefault: false,
        createdAt: ts,
        updatedAt: ts,
      }),
    ),
  );
  return ids;
};

describe("id lists past D1's 100-parameter cap, over real D1 (Miniflare)", () => {
  it("POST /graph/internal/profile-displays returns every profile for 150 ids", async () => {
    const ids = await seedProfiles("disp", 150);
    clearPublicKeyCache();
    const keyPair = await generateArcKeyPair();
    const keyId = crypto.randomUUID();
    const serviceId = `d1-displays-${keyId.slice(0, 8)}`;
    const now = toDbDate(clockNow());
    await rawDb
      .insert(serviceAccounts)
      .values({ serviceId, allowedScopes: "graph:read", createdAt: now, updatedAt: now });
    await rawDb.insert(serviceAccountKeys).values({
      keyId,
      serviceId,
      publicKeyJwk: await exportKeyToJwk(keyPair.publicKey),
      registeredAt: now,
      expiresAt: null,
      revokedAt: null,
    });
    const token = await createArcToken(keyPair.privateKey, {
      iss: serviceId,
      aud: "osn-api",
      scope: "graph:read",
      kid: keyId,
    });

    const res = await createInternalGraphRoutes(layer).handle(
      new Request("http://localhost/graph/internal/profile-displays", {
        method: "POST",
        headers: { Authorization: `ARC ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ profileIds: ids }),
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { profiles: { id: string }[] };
    expect(body.profiles.map((p) => p.id).toSorted()).toEqual(ids.toSorted());
  });

  it("searchProfiles answers at limit 20 when the handle prefix matches 60 profiles", async () => {
    const [caller] = await seedProfiles("caller", 1);
    await seedProfiles("pat", 61);

    const result = await run(createRecommendationService().searchProfiles(caller!, "pat", 20));

    expect(result).toHaveLength(20);
  });
});

describe("service scope renewal over real D1 (Miniflare)", () => {
  const SECRET = "d1-internal-secret";
  const OLD = toDbDate(Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000));

  const seed = async (serviceId: string, revokedAt: number | null): Promise<void> => {
    await rawDb
      .insert(serviceAccounts)
      .values({ serviceId, allowedScopes: "graph:read", createdAt: OLD, updatedAt: OLD });
    await rawDb.insert(serviceAccountKeys).values({
      keyId: crypto.randomUUID(),
      serviceId,
      publicKeyJwk: await exportKeyToJwk((await generateArcKeyPair()).publicKey),
      registeredAt: OLD,
      expiresAt: null,
      revokedAt,
    });
  };

  const renew = (serviceId: string) =>
    createInternalGraphRoutes(layer, undefined, SECRET).handle(
      new Request(`http://localhost/graph/internal/service-scopes/${serviceId}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
        body: JSON.stringify({ scopes: ["graph:read", "org:read"] }),
      }),
    );

  const stored = async (serviceId: string) => {
    const [row] = await rawDb
      .select()
      .from(serviceAccounts)
      .where(eq(serviceAccounts.serviceId, serviceId));
    return { scopes: row?.allowedScopes, updatedAt: row?.updatedAt.getTime() };
  };

  it("stores the scopes of a service with a live key", async () => {
    const serviceId = `d1-renew-${crypto.randomUUID().slice(0, 8)}`;
    await seed(serviceId, null);

    const res = await renew(serviceId);

    expect(res.status).toBe(200);
    expect((await stored(serviceId)).scopes).toBe("graph:read,org:read");
  });

  it("refuses a service whose only key is revoked, and writes nothing, beside another service's live key", async () => {
    const serviceId = `d1-dead-${crypto.randomUUID().slice(0, 8)}`;
    await seed(`d1-live-${crypto.randomUUID().slice(0, 8)}`, null);
    await seed(serviceId, 1_000);

    const res = await renew(serviceId);

    expect(res.status).toBe(409);
    expect(await stored(serviceId)).toEqual({ scopes: "graph:read", updatedAt: OLD.getTime() });
  });
});
