import { r2DeletionRecordStore } from "@shared/db-utils/deletion-records";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app";
import { buildAppDeps, type BuildParts, type EnvVars } from "../src/build-deps";
import { now } from "../src/lib/clock";
import { createInMemoryCoordination } from "../src/lib/coordination/memory";
import { createAuthService } from "../src/services/auth";
import { createProfileService } from "../src/services/profile";
import { capturedLogs } from "./helpers/captured-logs";
import { createTestLayerWithSqlite } from "./helpers/db";
import { mintStepUpToken } from "./helpers/step-up-session";

const SECRET = "replay-secret-for-tests-0123456789abcdef";

async function appWith(env: Partial<EnvVars>, support?: unknown) {
  const { layer, sqlite } = createTestLayerWithSqlite();
  const bucket = memoryDeletionRecordBucket();
  await bucket.put(SWEEP_STOP_KEY, "restore");
  const { deps } = await buildAppDeps(
    {
      OSN_ENV: "local",
      TRUSTED_PROXY_COUNT: "1",
      OSN_DELETION_REPLAY_SECRET: SECRET,
      ...env,
    },
    {
      coordination: () => createInMemoryCoordination(),
      dbAndEmailLayer: layer,
      observabilityLayer: capturedLogs().layer,
      includeObservabilityPlugin: false,
      deletionRecordBucket: bucket,
      support: support as BuildParts["support"],
    },
  );
  const auth = createAuthService(deps.authConfig);
  const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(effect);
  const main = await run(
    auth.registerProfile("ana@example.com", "ana", "Ana").pipe(Effect.provide(layer)),
  );
  const second = await run(
    createProfileService(auth, { aiExpected: false, supportExpected: false })
      .createProfile(main.accountId, "ana_two")
      .pipe(Effect.provide(layer)),
  );
  const app = createApp(deps);
  return { app, auth, bucket, layer, main, second, sqlite, run };
}

type App = Awaited<ReturnType<typeof appWith>>;

const exportedSupport = async ({ app, auth, layer, main, run }: App) => {
  const { accessToken } = await run(
    auth
      .issueTokens(main.id, main.accountId, main.email, main.handle, main.displayName)
      .pipe(Effect.provide(layer)),
  );
  const stepUp = await run(
    mintStepUpToken(auth, main.accountId, "otp", "account_export").pipe(Effect.provide(layer)),
  );
  const res = await app.handle(
    new Request("http://localhost/account/export", {
      headers: {
        "x-forwarded-for": "203.0.113.7",
        authorization: `Bearer ${accessToken}`,
        "x-step-up-token": stepUp,
      },
    }),
  );
  expect(res.status).toBe(200);
  return (await res.text())
    .split("\n")
    .slice(1)
    .filter((line) => line.includes("musubi_support"));
};

const queuedByReplay = async ({ app, bucket, main, second, sqlite, run }: App) => {
  const at = now().epochMilliseconds - 60_000;
  await run(
    r2DeletionRecordStore(bucket).write({
      v: 1,
      kind: "profile_deleted",
      at,
      accountId: main.accountId,
      profileId: second.id,
    }),
  );
  const res = await app.handle(
    new Request("http://localhost/internal/deletion-records/replay", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({
        since: at - 1,
        restoredAt: at + 1_000,
        run: at,
        dryRun: false,
      }),
    }),
  );
  expect(res.status).toBe(200);
  expect(sqlite.query("SELECT 1 FROM users WHERE id = ?").get(second.id)).toBeNull();
  return sqlite
    .query("SELECT profile_id AS id FROM support_forgets")
    .all()
    .map((row) => (row as { readonly id: string }).id === second.id);
};

describe("the app beside the Musubi support Worker", () => {
  it("exports from the Worker it is bound to, and queues a replayed profile for it", async () => {
    const world = await appWith(
      {},
      { exportRows: async () => ({ ok: true, tickets: [], next: "more" }) },
    );
    expect(await exportedSupport(world)).toEqual([
      '{"degraded":"musubi_support","reason":"truncated"}',
    ]);
    expect(await queuedByReplay(world)).toEqual([true]);
  });

  it("says in the export that the Worker it expects is not bound, and queues for it all the same", async () => {
    const world = await appWith({ SUPPORT_EXPECTED: "true" });
    expect(await exportedSupport(world)).toEqual([
      '{"degraded":"musubi_support","reason":"not_bound"}',
    ]);
    expect(await queuedByReplay(world)).toEqual([true]);
  });

  it("does neither where only the Musubi AI Worker is expected", async () => {
    const world = await appWith({ AI_EXPECTED: "true" });
    expect(await exportedSupport(world)).toEqual([]);
    expect(await queuedByReplay(world)).toEqual([]);
  });
});
