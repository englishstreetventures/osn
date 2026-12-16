import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Miniflare } from "miniflare";

import { listMigrations } from "../../../../scripts/migration-files";
import { readConfig, REPO_ROOT } from "../../src/config";
import { BILLING_D1_ID, d1PersistDir, MigrationFailed, startLocalBilling } from "../../src/runner";
import { pollUntil, removeStateDirs, testEnv } from "./support/boot";

setDefaultTimeout(60_000);

const FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));

async function inspect<T>(stateDir: string, read: (db: D1Like) => Promise<T>): Promise<T> {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response(null); } };",
    compatibilityDate: "2025-03-01",
    d1Databases: { DB: BILLING_D1_ID },
    d1Persist: d1PersistDir(stateDir),
  });
  try {
    return await read(await mf.getD1Database("DB"));
  } finally {
    await mf.dispose();
  }
}

type D1Like = Awaited<ReturnType<Miniflare["getD1Database"]>>;

afterAll(removeStateDirs);

const names = async (db: D1Like, sql: string) =>
  ((await db.prepare(sql).all<{ name: string }>()).results ?? []).map((row) => row.name);

describe("the billing D1's migrations", () => {
  test("a first boot applies every file, and a second boot on the same state dir applies none", async () => {
    const env = await testEnv();
    const first = await startLocalBilling(readConfig(env));
    await first.stop();
    const files = listMigrations(join(REPO_ROOT, "shared/billing-worker/migrations"));
    expect(files.length).toBeGreaterThan(0);
    expect(first.applied).toEqual(files);
    const second = await startLocalBilling(readConfig(env));
    await second.stop();
    expect(second.applied).toEqual([]);
    const state = env.BILLING_LOCAL_STATE ?? "";
    expect(
      await inspect(state, (db) => names(db, "SELECT name FROM d1_migrations ORDER BY id")),
    ).toEqual([...first.applied]);
  });

  test("the admin routes answer 503 while a file is being applied, and 200 after the boot", async () => {
    const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const port = probe.port;
    await probe.stop(true);
    const env = await testEnv({
      BILLING_LOCAL_PORT: String(port),
      BILLING_LOCAL_MIGRATIONS: join(FIXTURES, "migrations-slow"),
    });
    const boot = startLocalBilling(readConfig(env));
    const first = await pollUntil(
      () =>
        fetch(`http://127.0.0.1:${port}/__local/calls`).then(
          (answer) => answer.status,
          () => null,
        ),
      (status) => status !== null,
      { stepMs: 10 },
    );
    const billing = await boot;
    const after = await fetch(`${billing.url}/__local/calls`);
    await billing.stop();
    expect(first).toBe(503);
    expect(after.status).toBe(200);
  });

  test("a file that fails stops the boot, leaves no ledger row for it and none of its tables", async () => {
    const env = await testEnv({ BILLING_LOCAL_MIGRATIONS: join(FIXTURES, "migrations-broken") });
    const boot = startLocalBilling(readConfig(env));
    const failure = await boot.then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(MigrationFailed);
    expect((failure as MigrationFailed).file).toBe("0002_broken.sql");
    const state = env.BILLING_LOCAL_STATE ?? "";
    expect(
      await inspect(state, (db) => names(db, "SELECT name FROM d1_migrations ORDER BY id")),
    ).toEqual(["0001_first.sql"]);
    expect(
      await inspect(state, (db) =>
        names(
          db,
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'fixture_%' ORDER BY name",
        ),
      ),
    ).toEqual(["fixture_first"]);
  });
});
