import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";
import { Miniflare } from "miniflare";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

/**
 * The triggers `20261201141159_deletion_job_replay_hold.sql` adds, on D1 as
 * the migration chain builds it: a held deletion job has a 32-hex hold key,
 * the restore point beside it, and no purge begun, so no write leaves a hold
 * no release can name or a held job a sweep has begun purging. Every other
 * test builds its database from the schema and `@osn/db`'s copy of the
 * triggers, which `ddl-lockstep` holds to the migrations without case.
 */

setDefaultTimeout(30_000);

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "drizzle");
const REFUSAL = "a held deletion job needs a 32-hex hold key";
/** A hold key of the right shape: 32 hex characters. */
const KEY = "a".repeat(32);

let mf: Miniflare;
let d1: D1Database;

/** The error a write fails with, or "accepted" when D1 takes it. */
async function refusal(write: Promise<unknown>): Promise<string> {
  try {
    await write;
    return "accepted";
  } catch (error) {
    return String(error);
  }
}

const addJob = (
  accountId: string,
  hold: string | null,
  since: number | null,
  purge: number | null,
) =>
  d1
    .prepare(
      "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, replay_hold, replay_since, purge_started_at) VALUES (?, 1, 2, ?, ?, ?)",
    )
    .bind(accountId, hold, since, purge)
    .run();

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: "replay-hold" },
  });
  d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of listMigrations(MIGRATIONS_DIR)) {
    for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
      await d1.prepare(statement).run();
    }
  }
  for (const id of ["acc_bad", "acc_good", "acc_claim"]) {
    await d1
      .prepare(
        "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES (?, ?, ?, 1, 1)",
      )
      .bind(id, `${id}@example.com`, `pku_${id}`)
      .run();
  }
});

afterAll(async () => {
  await mf?.dispose();
});

describe("a held deletion job, on D1, after every migration", () => {
  it("refuses an insert whose hold is not 32 hex, has no restore point, or sits on a purge begun", async () => {
    for (const [hold, since, purge] of [
      ["ABCDEF0123456789ABCDEF0123456789", 1, null],
      ["short", 1, null],
      [KEY, null, null],
      [KEY, 1, 5],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop -- one at a time
      expect(await refusal(addJob("acc_bad", hold, since, purge))).toContain(REFUSAL);
    }
    await addJob("acc_good", KEY, 1, null);
    await addJob("acc_bad", null, null, 5);
  });

  it("refuses a purge claim on a held job, and takes one once the hold is released", async () => {
    await addJob("acc_claim", KEY, 1, null);
    const claim = () =>
      d1
        .prepare("UPDATE deletion_jobs SET purge_started_at = 9 WHERE account_id = ?")
        .bind("acc_claim")
        .run();
    expect(await refusal(claim())).toContain(REFUSAL);
    await d1
      .prepare("UPDATE deletion_jobs SET replay_hold = NULL WHERE account_id = ?")
      .bind("acc_claim")
      .run();
    expect(await refusal(claim())).toBe("accepted");
  });
});
