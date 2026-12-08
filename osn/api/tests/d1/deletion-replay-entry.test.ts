import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";

import type { D1Database, ExecutionContext, R2Bucket } from "@cloudflare/workers-types";
import { makeDbD1Live } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { generateArcKeyPair } from "@shared/crypto/jwk";
import { r2DeletionRecordStore } from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  readReplayWindow,
  SWEEP_STOP_KEY,
} from "@shared/db-utils/deletion-replay";
import { makeLogEmailLive } from "@shared/email";
import { Effect, Layer } from "effect";
import { exportJWK } from "jose";
import { Miniflare } from "miniflare";

import { handler, type Env } from "../../src/index";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import { requestErasure } from "../../src/services/account-erasure";
import { createAuthService } from "../../src/services/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createFakeNamespace } from "../helpers/coordination-namespace";

/**
 * The replay of deletion records through the Worker's own `fetch`, on D1 and
 * R2 as Miniflare runs them: the route reads the bucket bound as
 * `DELETION_RECORDS` and its secret from `env`, R2's own listing pages the
 * window, and D1 gives each held job its own random key. Every other replay
 * test runs on bun:sqlite and a bucket in memory.
 */

setDefaultTimeout(30_000);

const SECRET = "replay-secret-for-d1-tests-0123456789abcdef";
const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64");

let mf: Miniflare;
let env: Env;
let d1: D1Database;
let bucket: R2Bucket;

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
    r2Buckets: ["DELETION_RECORDS"],
  });
  d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const stmt of createSchemaSql()) {
    // eslint-disable-next-line no-await-in-loop -- DDL in foreign-key order
    await d1.prepare(stmt).run();
  }
  bucket = (await mf.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket;
  const { privateKey, publicKey } = await generateArcKeyPair();
  env = {
    DB: d1,
    COORDINATION: createFakeNamespace().ns,
    DELETION_RECORDS: bucket,
    OSN_JWT_PRIVATE_KEY: b64(await exportJWK(privateKey)),
    OSN_JWT_PUBLIC_KEY: b64(await exportJWK(publicKey)),
    TRUSTED_PROXY_COUNT: "1",
    OSN_CORS_ORIGIN: "http://localhost:5173",
    // Read from `env` when the Worker builds its app, once an isolate; the
    // route's refusals with it unset or short are in tests/routes.
    OSN_DELETION_REPLAY_SECRET: SECRET,
  } as Env;
});

afterAll(async () => {
  await mf?.dispose();
});

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

const replay = (body: unknown, workerEnv: Env): Promise<Response> =>
  handler.fetch(
    new Request("http://localhost/internal/deletion-records/replay", {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    workerEnv,
    ctx,
  );

describe("the Worker entry's deletion replay", () => {
  it("holds the restored jobs, each under its own key, and schedules a recorded request again", async () => {
    const layer = Layer.merge(makeDbD1Live(d1), makeLogEmailLive().layer);
    const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(effect);
    const auth = createAuthService(await makeTestAuthConfig());
    const register = (name: string) =>
      run(auth.registerProfile(`${name}@example.com`, name).pipe(Effect.provide(layer)));
    // Two jobs the restored database holds, and an account whose request the
    // restore undid.
    const restored = [await register("restoredone"), await register("restoredtwo")];
    for (const profile of restored) {
      // eslint-disable-next-line no-await-in-loop -- one job each
      await run(
        requestErasure({
          accountId: profile.accountId,
          cancel: null,
          heldHandleDigest: makeHeldHandleDigest(undefined),
        }).pipe(Effect.provide(layer)),
      );
    }
    const asker = await register("asker");
    // The restore point a few seconds ago, and the restore finished since.
    const since = Date.now() - 5_000;
    const at = since + 1;
    await run(
      r2DeletionRecordStore(bucket).write({
        v: 1,
        kind: "account_deletion_requested",
        at,
        accountId: asker.accountId,
        jobId: `djob_${"a".repeat(32)}`,
        hardDeleteAt: Math.floor(at / 1000) + 7 * 86_400,
        deleteEverything: true,
        choices: [],
      }),
    );
    await bucket.put(SWEEP_STOP_KEY, "restore");

    const started = Date.now();
    const res = await replay(
      // The restore finished after the two jobs were written: they stood at it.
      { since, restoredAt: Date.now(), run: since + 2_000, dryRun: false },
      env,
    );
    const took = Date.now() - started;
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      done: true,
      records: 1,
      holdsPlaced: 2,
      held: 2,
      counts: { account_deletion_requested: { applied: 1 } },
    });
    expect(took).toBeLessThan(10_000);

    const jobs = await d1
      .prepare("SELECT account_id, job_id, replay_hold FROM deletion_jobs ORDER BY account_id")
      .all<{ account_id: string; job_id: string; replay_hold: string | null }>();
    const byAccount = new Map(jobs.results.map((row) => [row.account_id, row]));
    const keys = restored.map((p) => byAccount.get(p.accountId)?.replay_hold);
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(keys).size).toBe(2);
    expect(byAccount.get(asker.accountId)).toMatchObject({
      job_id: `djob_${"a".repeat(32)}`,
      replay_hold: null,
    });
    expect(await bucket.get("operator/holds.json")).not.toBeNull();
  });

  it("reads a window across R2's own pages", async () => {
    const store = r2DeletionRecordStore(bucket);
    const since = Date.now() + 86_400_000;
    for (let i = 0; i < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop -- in order
      await Effect.runPromise(
        store.write({
          v: 1,
          kind: "account_erased",
          at: since + i,
          accountId: `acc_page${i}`,
          profileIds: [`usr_page${i}`],
        }),
      );
    }
    const window = await Effect.runPromise(
      readReplayWindow(
        bucket as unknown as DeletionRecordBucket,
        { sinceMs: since, untilMs: since + 4 },
        { pageSize: 2 },
      ),
    );
    expect(window.map((entry) => entry.at - since)).toEqual([0, 1, 2, 3]);
  });
});
