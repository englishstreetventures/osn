import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import {
  events,
  families,
  guests,
  weddingHosts,
  weddingInviteCustomisations,
  weddingReplayHolds,
  weddings,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq, getTableColumns, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

import { bound, createD1Db, type Db } from "../../src/db";
import { createDb, DDL } from "../../src/db/setup";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { Miniflare } from "../test-helpers/miniflare";

const WEDDING = "wed_times";
const FAMILY = "fam_times";
const FIRST = Temporal.Instant.from("2030-06-01T00:00:00.999Z");
const NOT_MOMENTS: ReadonlySet<string> = new Set(["startAt", "endAt", "changeClaimedAt"]);
const EPOCH = Temporal.Instant.fromEpochMilliseconds(0);
const MF_TIMEOUT_MS = 60_000;

const ROWS = [
  [weddings, { id: "wed_1", slug: "one", displayName: "T", onboardingStep: "plan" }],
  [
    weddings,
    { id: "wed_2", slug: "two", displayName: "T", deletedAt: null, onboardingCompletedAt: null },
  ],
  [
    weddingHosts,
    {
      id: "whost_1",
      weddingId: WEDDING,
      osnProfileId: "usr_1",
      addedByOsnProfileId: "usr_1",
      role: "owner",
    },
  ],
  [families, { id: "fam_1", weddingId: WEDDING, publicId: "TIMES-0002", familyName: "T" }],
  [
    families,
    {
      id: "fam_2",
      weddingId: WEDDING,
      publicId: "TIMES-0003",
      familyName: "T",
      codeSharedAt: null,
      codeChangedAt: null,
      firstOpenedAt: null,
      deactivatedAt: null,
    },
  ],
  [
    guests,
    {
      id: "gst_1",
      familyId: FAMILY,
      firstName: "T",
      email: "t@t.test",
      emailHash: "h",
      emailSource: "guest",
      emailConsentVersion: "v",
    },
  ],
  [guests, { id: "gst_2", familyId: FAMILY, firstName: "T", emailConsentAt: null }],
  [
    events,
    {
      id: "evt_1",
      weddingId: WEDDING,
      slug: "e",
      name: "E",
      startAt: "2030-06-01T10:00:00Z",
      endAt: "",
      timezone: "UTC",
    },
  ],
  [weddingInviteCustomisations, { weddingId: WEDDING }],
  [weddingReplayHolds, { weddingId: WEDDING, since: 1, key: "k" }],
  [weddingReplayHolds, { weddingId: WEDDING, since: 2, key: "k2", releasedAt: null }],
] as const;

const timeColumns = (table: (typeof ROWS)[number][0]) =>
  Object.entries(getTableColumns(table)).filter(
    ([key, column]) => column.name.endsWith("_at") && !NOT_MOMENTS.has(key),
  );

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
    const columns = new Set<string>();
    for (const [table, rest] of ROWS) {
      const tableName = getTableConfig(table).name;
      const given = Object.fromEntries(
        timeColumns(table)
          .filter(([key]) => !(key in rest))
          .map(([key]) => {
            at = at.add({ seconds: 1 });
            return [key, at];
          }),
      );
      await db
        .insert(table)
        .values({ ...rest, ...given } as unknown as typeof table.$inferInsert)
        .run();
      const [key, keyColumn] = Object.entries(getTableColumns(table)).find(
        ([name]) =>
          name === (table === weddingReplayHolds ? "since" : "id" in rest ? "id" : "weddingId"),
      )!;
      const id = Reflect.get(rest, key) as string | number;
      const [read] = await db.select().from(table).where(eq(keyColumn, id)).all();
      for (const [name, column] of timeColumns(table)) {
        const where = `${tableName}.${column.name}`;
        const [stored] = await db.all<{ type: string; value: number | null }>(
          sql`SELECT typeof(${sql.identifier(column.name)}) AS type, ${sql.identifier(column.name)} AS value FROM ${sql.identifier(tableName)} WHERE ${sql.identifier(keyColumn.name)} = ${id}`,
        );
        const written = given[name];
        if (written === undefined) {
          expect([where, stored, Reflect.get(read!, name)]).toEqual([
            where,
            { type: "null", value: null },
            null,
          ]);
          continue;
        }
        const second = Math.floor(written.epochMilliseconds / 1000);
        expect([where, stored]).toEqual([where, { type: "integer", value: second }]);
        expect([where, Reflect.get(read!, name)]).toEqual([
          where,
          Temporal.Instant.fromEpochMilliseconds(second * 1000),
        ]);
        columns.add(where);
      }
    }
    expect(columns.size).toBe(21);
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
    await db.run(sql.raw(`UPDATE weddings SET deleted_at = ${stored} WHERE id = '${WEDDING}'`));
    const [row] = await db
      .select({ at: weddings.deletedAt })
      .from(weddings)
      .where(eq(weddings.id, WEDDING))
      .all();
    expect(row).toEqual({ at: expected });
  });
}

describe("time columns of the wedding, host, household, guest, event, invite and replay hold tables, on bun:sqlite", () => {
  contract(async () => createDb(":memory:"));
});

describe.skipIf(process.env.CIRE_D1_TIER !== "1")(
  "time columns of the wedding, host, household, guest, event, invite and replay hold tables, on a local D1",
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
    const refused = (date: Date) => bound(date, guests.createdAt);
    expect(refused).toBeFunction();
    expect(bound(EPOCH, guests.createdAt).fieldAlias).toBe("created_at");
    expect(bound(null, weddingReplayHolds.releasedAt).fieldAlias).toBe("released_at");
  });
});
