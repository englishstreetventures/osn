import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import {
  directoryVendors,
  emailConfirmationAsks,
  emailSuppressions,
  families,
  guestAccountLinks,
  guestCommsLog,
  guestMailWaiting,
  guests,
  organiserSessions,
  sessions,
  vendorClaims,
  vendorEnquiries,
  vendors,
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
const GUEST = "gst_times";
const ENQUIRY = {
  id: "enq_1",
  weddingId: WEDDING,
  directoryVendorId: "dv_1",
  vendorId: "ven_1",
  createdBy: "usr_1",
};
const FIRST = Temporal.Instant.from("2030-06-01T00:00:00.999Z");
const EPOCH = Temporal.Instant.fromEpochMilliseconds(0);
const MF_TIMEOUT_MS = 60_000;

const ROWS = [
  [emailSuppressions, { id: "sup_1", weddingId: WEDDING, emailHash: "h", reason: "unsubscribed" }],
  [
    guestCommsLog,
    { id: "gcl_1", weddingId: WEDDING, guestId: GUEST, kind: "invite_live", result: "sent" },
  ],
  [guestMailWaiting, { guestId: GUEST, kind: "address_saved", sendId: "s" }],
  [emailConfirmationAsks, { weddingId: WEDDING, mailboxHash: "m" }],
  [directoryVendors, { id: "dv_1", name: "V" }],
  [vendors, { id: "ven_1", weddingId: WEDDING, name: "V", category: "florist" }],
  [vendorEnquiries, { ...ENQUIRY, routing: "email", emailFailedAt: null }],
  [vendorEnquiries, { ...ENQUIRY, id: "enq_2", emailDueAt: null, emailedAt: null }],
  [vendorClaims, { id: "vcl_1", directoryVendorId: "dv_1", tokenHash: "t", email: "v@v.test" }],
  [sessions, { id: "ses_1", familyId: FAMILY, token: "t" }],
  [organiserSessions, { id: "oss_1", token: "t", osnProfileId: "usr_1", osnSub: "s" }],
  [
    guestAccountLinks,
    {
      id: "gal_1",
      guestId: GUEST,
      familyId: FAMILY,
      weddingId: WEDDING,
      osnAccountId: "acc_1",
      osnProfileId: "usr_1",
    },
  ],
] as const;

const timeColumns = (table: (typeof ROWS)[number][0]) =>
  Object.entries(getTableColumns(table)).filter(([, column]) => /_(at|until)$/.test(column.name));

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
  await db
    .insert(guests)
    .values({ id: GUEST, familyId: FAMILY, firstName: "T", createdAt: now, updatedAt: now })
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
      await db.run(sql.raw(`DELETE FROM "${tableName}"`));
      await db
        .insert(table)
        .values({ ...rest, ...given } as unknown as typeof table.$inferInsert)
        .run();
      const [read] = await db.select().from(table).all();
      for (const [key, column] of timeColumns(table)) {
        const where = `${tableName}.${column.name}`;
        const [stored] = await db.all<{ type: string; value: number | null }>(
          sql.raw(
            `SELECT typeof("${column.name}") AS type, "${column.name}" AS value FROM "${tableName}"`,
          ),
        );
        const written = given[key];
        if (written === undefined) {
          expect([where, stored, Reflect.get(read!, key)]).toEqual([
            where,
            { type: "null", value: null },
            null,
          ]);
          continue;
        }
        const second = Math.floor(written.epochMilliseconds / 1000);
        expect([where, stored]).toEqual([where, { type: "integer", value: second }]);
        expect([where, Reflect.get(read!, key)]).toEqual([
          where,
          Temporal.Instant.fromEpochMilliseconds(second * 1000),
        ]);
        columns.add(where);
      }
    }
    expect(columns.size).toBe(30);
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
    await db.run(sql.raw(`DELETE FROM organiser_sessions`));
    await db.run(
      sql.raw(
        `INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, profile_checked_at, expires_at, created_at)
         VALUES ('oss_raw', 'raw', 'usr_1', 's', ${stored}, 1700000000, 1700000000)`,
      ),
    );
    const [row] = await db
      .select({ at: organiserSessions.profileCheckedAt })
      .from(organiserSessions)
      .all();
    expect(row).toEqual({ at: expected });
  });
}

describe("time columns of the vendor, session, account link and guest email tables, on bun:sqlite", () => {
  contract(async () => createDb(":memory:"));
});

describe.skipIf(process.env.CIRE_D1_TIER !== "1")(
  "time columns of the vendor, session, account link and guest email tables, on a local D1",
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
    const refused = () => bound(realDate(), sessions.expiresAt);
    expect(refused).toBeFunction();
    expect(bound(EPOCH, sessions.expiresAt).fieldAlias).toBe("expires_at");
    expect(bound(null, vendorClaims.consumedAt).fieldAlias).toBe("consumed_at");
  });
});
