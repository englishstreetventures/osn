import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import {
  budgetExtraDismissals,
  budgetItems,
  events,
  families,
  guestEvents,
  guests,
  hostRsvpNotices,
  payments,
  rsvpAnswers,
  rsvpChanges,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  seatingAssignments,
  seatingFeatures,
  seatingPlans,
  seatingTables,
  taskAssignees,
  tasks,
  taskTemplateDismissals,
  weddingFaqs,
  weddingHosts,
  weddings,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq, getTableColumns, sql } from "drizzle-orm";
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

const EVENT = "evt_times";
const GUEST = "gst_times";
const HOST = "whost_times";

const ROWS = [
  [seatingPlans, { id: "spl_1", weddingId: WEDDING, eventId: EVENT, name: "Plan 1" }],
  [
    seatingTables,
    {
      id: "stb_1",
      weddingId: WEDDING,
      eventId: EVENT,
      planId: "spl_1",
      name: "Table 1",
      capacity: 4,
    },
  ],
  [seatingAssignments, { tableId: "stb_1", planId: "spl_1", eventId: EVENT, guestId: GUEST }],
  [
    seatingFeatures,
    {
      id: "sft_1",
      weddingId: WEDDING,
      planId: "spl_1",
      kind: "bar",
      name: "Bar",
      xCm: 100,
      yCm: 100,
      widthCm: 100,
      lengthCm: 100,
    },
  ],
  [rsvps, { id: "rsvp_1", guestId: GUEST, eventId: EVENT, status: "attending" }],
  [rsvpChanges, { weddingId: WEDDING, familyId: FAMILY, guestId: GUEST, kind: "reply_new" }],
  [hostRsvpNotices, { weddingId: WEDDING, osnProfileId: "usr_1" }],
  [
    rsvpQuestions,
    {
      id: "rq_1",
      weddingId: WEDDING,
      eventId: EVENT,
      kind: "text",
      scope: "person",
      prompt: "Song?",
    },
  ],
  [rsvpQuestionOptions, { id: "rqo_1", questionId: "rq_1", label: "Fish" }],
  [
    rsvpAnswers,
    { questionId: "rq_1", eventId: EVENT, guestId: GUEST, textValue: "x", answeredBy: "guest" },
  ],
  [
    rsvpHouseholdAnswers,
    {
      questionId: "rq_1",
      eventId: EVENT,
      familyId: FAMILY,
      textValue: "x",
      answeredBy: "household",
    },
  ],
  [weddingFaqs, { id: "faq_1", weddingId: WEDDING, question: "Q", answer: "A" }],
  [tasks, { id: "tsk_1", weddingId: WEDDING, title: "Task", timeframeBucket: "day_of" }],
  [taskAssignees, { taskId: "tsk_1", hostId: HOST, weddingId: WEDDING }],
  [taskTemplateDismissals, { weddingId: WEDDING, templateId: "classic", templateItem: "x" }],
  [budgetItems, { id: "bit_1", weddingId: WEDDING, category: "venue", name: "Hall" }],
  [budgetExtraDismissals, { weddingId: WEDDING, extraKey: "corkage" }],
  [payments, { id: "pay_1", budgetItemId: "bit_1", label: "Deposit", amountMinor: 1 }],
] as const;

const TEXT_TIMES = new Set(["due_at", "run_at"]);

const timeColumns = (table: (typeof ROWS)[number][0]) =>
  Object.entries(getTableColumns(table)).filter(
    ([, column]) => column.name.endsWith("_at") && !TEXT_TIMES.has(column.name),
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
  await db
    .insert(guests)
    .values({
      id: GUEST,
      familyId: FAMILY,
      firstName: "Ada",
      lastName: "T",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  await db
    .insert(events)
    .values({
      id: EVENT,
      weddingId: WEDDING,
      slug: "reception",
      name: "Reception",
      startAt: "2030-06-01T18:00:00+00:00",
      endAt: "",
      timezone: "UTC",
    })
    .run();
  await db.insert(guestEvents).values({ guestId: GUEST, eventId: EVENT }).run();
  await db
    .insert(weddingHosts)
    .values({
      id: HOST,
      weddingId: WEDDING,
      osnProfileId: "usr_1",
      addedByOsnProfileId: "usr_1",
      role: "owner",
      createdAt: now,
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
    expect(columns).toBe(31);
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
    await db.run(sql.raw(`DELETE FROM payments WHERE id = 'pay_raw'`));
    await db.run(
      sql.raw(
        `INSERT OR IGNORE INTO budget_items (id, wedding_id, category, name, created_at, updated_at)
         VALUES ('bit_raw', '${WEDDING}', 'venue', 'Raw', 1700000000, 1700000000)`,
      ),
    );
    await db.run(
      sql.raw(
        `INSERT INTO payments (id, budget_item_id, label, amount_minor, paid_at, created_at)
         VALUES ('pay_raw', 'bit_raw', 'Raw', 1, ${stored}, 1700000000)`,
      ),
    );
    const [row] = await db
      .select({ at: payments.paidAt })
      .from(payments)
      .where(eq(payments.id, "pay_raw"))
      .all();
    expect(row).toEqual({ at: expected });
  });
}

describe("time columns of the planning tables, on bun:sqlite", () => {
  contract(async () => createDb(":memory:"));
});

describe.skipIf(process.env.CIRE_D1_TIER !== "1")(
  "time columns of the planning tables, on a local D1",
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

describe("the time columns of the planning tables, in a write", () => {
  it("refuse a Date in the type check, through bound and through values", () => {
    // @ts-expect-error -- a Date for a column that holds an instant
    const refused = () => bound(realDate(), tasks.createdAt);
    expect(refused).toBeFunction();
    // @ts-expect-error -- a Date for a column that holds an instant
    const refusedRow: Pick<typeof tasks.$inferInsert, "createdAt"> = { createdAt: realDate() };
    expect(refusedRow.createdAt).toBeInstanceOf(Date);
    expect(bound(EPOCH, rsvps.dietaryConsentAt).fieldAlias).toBe("dietary_consent_at");
  });

  it("throw for a Date handed to their encoder, which takes any type", () => {
    expect(() => rsvpChanges.createdAt.mapToDriverValue(realDate())).toThrow(TypeError);
    expect(rsvpChanges.createdAt.mapToDriverValue(FIRST)).toBe(
      Math.floor(FIRST.epochMilliseconds / 1000),
    );
  });
});
