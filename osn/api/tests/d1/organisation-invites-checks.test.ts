import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";
import { Miniflare } from "miniflare";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

const MF_TIMEOUT_MS = 30_000;
setDefaultTimeout(MF_TIMEOUT_MS);

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "drizzle");

let mf: Miniflare;
let d1: D1Database;

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of listMigrations(MIGRATIONS_DIR)) {
    for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
      await d1.prepare(statement).run();
    }
  }
  await d1
    .prepare(
      "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES ('acc_inv', 'inv@example.com', 'pku_inv', 1, 1)",
    )
    .run();
  for (let n = 1; n <= 4; n++) {
    await d1
      .prepare(
        "INSERT INTO users (id, account_id, handle, created_at, updated_at) VALUES (?, 'acc_inv', ?, 1, 1)",
      )
      .bind(`usr_${n}`, `invuser${n}`)
      .run();
  }
  await d1
    .prepare(
      "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES ('org_inv', 'invorg', 'Invite Org', 'usr_1', 1, 1)",
    )
    .run();
});

afterAll(async () => {
  await mf?.dispose();
});

let next = 0;
const invite = (profileId: string, kind: string, role: string) =>
  d1
    .prepare(
      "INSERT INTO organisation_invites (id, organisation_id, profile_id, invited_by, kind, role, created_at, expires_at) VALUES (?, 'org_inv', ?, 'usr_1', ?, ?, 1, 2)",
    )
    .bind(`orgi_${++next}`, profileId, kind, role)
    .run();

const refused = async (write: Promise<unknown>) => {
  try {
    await write;
    return "written";
  } catch {
    return "refused";
  }
};

describe("the organisation_invites table, as the migrations leave it on D1", () => {
  it("refuses a role or a kind it does not know, and an offer of any role but admin", async () => {
    expect(await refused(invite("usr_2", "member", "owner"))).toBe("refused");
    expect(await refused(invite("usr_2", "boss", "member"))).toBe("refused");
    expect(await refused(invite("usr_2", "ownership", "member"))).toBe("refused");
    expect(await refused(invite("usr_missing", "member", "member"))).toBe("refused");
  });

  it("holds one invite a profile and one offer an organisation", async () => {
    expect(await refused(invite("usr_2", "member", "admin"))).toBe("written");
    expect(await refused(invite("usr_2", "member", "member"))).toBe("refused");
    expect(await refused(invite("usr_3", "ownership", "admin"))).toBe("written");
    expect(await refused(invite("usr_4", "ownership", "admin"))).toBe("refused");
    expect(await refused(invite("usr_4", "member", "member"))).toBe("written");
    const { n } = (await d1
      .prepare("SELECT count(*) AS n FROM organisation_invites")
      .first<{ n: number }>())!;
    expect(n).toBe(3);
  });
});
