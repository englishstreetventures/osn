import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import {
  families,
  platformRefunds,
  platformSales,
  registryClaims,
  registryContributions,
  registryItems,
  registryRetiredAccounts,
  registrySettings,
  registryStripeOAuthStates,
  unlockCodeRedemptions,
  unlockCodes,
  weddingEntitlements,
  weddingUpgradePurchases,
  weddings,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { getTableColumns, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

import { bound, createD1Db, type Db } from "../../src/db";
import { createDb, DDL } from "../../src/db/setup";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { realDate } from "../test-helpers/library-dates";
import { Miniflare } from "../test-helpers/miniflare";

const WEDDING = "wed_times";
const FAMILY = "fam_times";
const FIRST = Temporal.Instant.from("2030-06-01T00:00:00.999Z");
const EPOCH = Temporal.Instant.fromEpochMilliseconds(0);
const MF_TIMEOUT_MS = 60_000;

const ROWS = [
  [registrySettings, { weddingId: WEDDING }],
  [
    registryStripeOAuthStates,
    { weddingId: WEDDING, osnProfileId: "usr_1", stateHash: "a".repeat(64) },
  ],
  [
    registryRetiredAccounts,
    { id: "rra_1", weddingId: WEDDING, stripeAccountId: "acct_1", reason: "replaced" },
  ],
  [registryItems, { id: "reg_1", weddingId: WEDDING, title: "Pan" }],
  [registryClaims, { id: "rcl_1", weddingId: WEDDING, itemId: "reg_1", familyId: FAMILY }],
  [
    registryContributions,
    { id: "rct_1", weddingId: WEDDING, familyId: FAMILY, amountMinor: 1, currency: "AUD" },
  ],
  [
    weddingUpgradePurchases,
    { id: "upg_1", weddingId: WEDDING, entitlement: "gold", createdByOsnProfileId: "usr_1" },
  ],
  [
    platformSales,
    { id: "sal_1", purchaseId: "upg_1", entitlement: "gold", amountMinor: 1, currency: "AUD" },
  ],
  [
    platformRefunds,
    {
      id: "rfd_1",
      purchaseId: "upg_1",
      entitlement: "gold",
      reason: "already_held",
      status: "refunding",
    },
  ],
  [
    weddingEntitlements,
    { weddingId: WEDDING, entitlement: "premium_templates", source: "comp", grantedBy: "ops" },
  ],
  [
    unlockCodes,
    { id: "ulc_1", codeHash: "h", tier: "gold", maxRedemptions: 1, createdBy: "script:ops" },
  ],
  [unlockCodeRedemptions, { id: "ulr_1", codeId: "ulc_1", weddingId: WEDDING }],
] as const;

const timeColumns = (table: (typeof ROWS)[number][0]) =>
  Object.entries(getTableColumns(table)).filter(([, column]) => column.name.endsWith("_at"));

async function seedParents(db: Db) {
  const now = sql`1700000000`;
  await db
    .insert(weddings)
    .values({ id: WEDDING, slug: WEDDING, displayName: "T", createdAt: now, updatedAt: now })
    .run();
  await db
    .insert(families)
    .values({
      id: FAMILY,
      weddingId: WEDDING,
      publicId: "TIMES-0001",
      familyName: "T",
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function contract(open: () => Promise<Db>) {
  let db: Db;
  beforeAll(async () => {
    db = await open();
    await seedParents(db);
  }, MF_TIMEOUT_MS);

  it("each store an instant as its whole epoch seconds, an integer, and read back that second", async () => {
    let at = FIRST;
    let columns = 0;
    for (const [table, rest] of ROWS) {
      const given = Object.fromEntries(
        timeColumns(table).map(([key]) => {
          at = at.add({ seconds: 1 });
          return [key, at];
        }),
      );
      await db
        .insert(table)
        .values({ ...rest, ...given } as unknown as typeof table.$inferInsert)
        .run();
      const [read] = await db.select().from(table).all();
      const tableName = getTableConfig(table).name;
      for (const [key, column] of timeColumns(table)) {
        const where = `${tableName}.${column.name}`;
        const second = Math.floor(given[key]!.epochMilliseconds / 1000);
        const [stored] = await db.all<{ type: string; value: number }>(
          sql.raw(
            `SELECT typeof("${column.name}") AS type, "${column.name}" AS value FROM "${tableName}"`,
          ),
        );
        expect([where, stored]).toEqual([where, { type: "integer", value: second }]);
        expect([where, Reflect.get(read!, key)]).toEqual([
          where,
          Temporal.Instant.fromEpochMilliseconds(second * 1000),
        ]);
        columns += 1;
      }
    }
    expect(columns).toBe(34);
  });

  it.each([
    ["'2026-12-23 10:00:00'", Temporal.Instant.from("2026-12-23T10:00:00Z")],
    ["'2026-12-23T10:00:00.250Z'", Temporal.Instant.from("2026-12-23T10:00:00.250Z")],
    ["1.5", Temporal.Instant.from("1970-01-01T00:00:01.500Z")],
    ["-1", Temporal.Instant.from("1969-12-31T23:59:59Z")],
    ["'not a time'", EPOCH],
    ["1e300", EPOCH],
    ["NULL", null],
  ])("read a stored %s", async (stored, expected) => {
    await db.run(sql.raw(`DELETE FROM unlock_codes WHERE id = 'ulc_raw'`));
    await db.run(
      sql.raw(
        `INSERT INTO unlock_codes (id, code_hash, tier, max_redemptions, expires_at, created_by, created_at)
         VALUES ('ulc_raw', 'raw', 'gold', 1, ${stored}, 'script:ops', 1700000000)`,
      ),
    );
    const [row] = await db
      .select({ at: unlockCodes.expiresAt })
      .from(unlockCodes)
      .where(sql`${unlockCodes.id} = 'ulc_raw'`)
      .all();
    expect(row).toEqual({ at: expected });
  });
}

describe("time columns of the registry, payout and upgrade tables, on bun:sqlite", () => {
  contract(async () => createDb(":memory:"));
});

describe.skipIf(process.env.CIRE_D1_TIER !== "1")(
  "time columns of the registry, payout and upgrade tables, on a local D1",
  () => {
    let mf: Miniflare | undefined;
    afterAll(async () => {
      await mf?.dispose();
    }, MF_TIMEOUT_MS);

    contract(async () => {
      mf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } };",
        d1Databases: { DB: ":memory:" },
      });
      const d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
      for (const statement of ddlStatements(DDL)) await d1.prepare(statement).run();
      return createD1Db(d1);
    });
  },
);

describe("bound", () => {
  it("takes what its column holds, and the type check refuses a Date for an instant column", () => {
    // @ts-expect-error -- a Date for a column that holds an instant
    const refused = () => bound(realDate(), registryItems.createdAt);
    expect(refused).toBeFunction();
    expect(bound(EPOCH, registryItems.createdAt).fieldAlias).toBe("created_at");
    expect(bound(null, registryClaims.thankedAt).fieldAlias).toBe("thanked_at");
  });
});
