import { describe, it, expect } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  registryClaims,
  registryContributions,
  registryItems,
} from "@cire/db";
import { eq } from "drizzle-orm";
import { Cause, Effect, Exit, Logger, References } from "effect";

import type { Db } from "../../src/db";
import { DbService } from "../../src/db";
import { EffectDbService, effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedDb } from "../../src/db/setup";
import { minorToDecimal } from "../../src/lib/money";
import { MAX_GIFT_EXPORT_ROWS, giftExportService } from "../../src/services/gift-export";
import { planningExportService } from "../../src/services/planning-export";
import { registryService } from "../../src/services/registry";
import type { GiftLogEntryDto } from "../../src/services/registry";
import { recordStatements } from "../test-helpers";
import { failingReadOf } from "../test-helpers/d1-bindings";
import { instantOf } from "../test-helpers/instant";
import { insertWedding } from "../test-helpers/wedding";

const withDb =
  <A>(effect: Effect.Effect<A, unknown, DbService | EffectDbService>) =>
  () => {
    const testDb = createDb(":memory:");
    seedDb(testDb);
    const effectDb = effectDbFor(localD1Binding(testDb.$client), "fetch");
    return Effect.runPromise(
      effect.pipe(
        Effect.provideService(DbService, testDb),
        Effect.provideService(EffectDbService, effectDb),
      ),
    );
  };

const lines = (csv: string) => csv.split("\r\n");

const at = (minutes: number) => new Date(Date.UTC(2026, 7, 20, 10, minutes, 0));

function seedHousehold(db: Db) {
  db.insert(families)
    .values({
      id: "fam_gifts",
      weddingId: BOOTSTRAP_WEDDING_ID,
      publicId: "GIFT-AAA-0001",
      familyName: "Marchetti",
      createdAt: at(0),
      updatedAt: at(0),
    })
    .run();
  db.insert(registryItems)
    .values({
      id: "ritem_pan",
      weddingId: BOOTSTRAP_WEDDING_ID,
      title: "Copper Pan",
      createdAt: instantOf(at(0)),
      updatedAt: instantOf(at(0)),
    })
    .run();
}

const silent = Logger.layer([]);

const CHUNK = 100;
const TIE_ORDER = ["Gift list", "Cash gift"];

function seedOverflow(db: Db, total: number) {
  const indices = Array.from({ length: total }, (_, i) => i);
  const odd = indices.filter((i) => i % 2 === 1);
  const even = indices.filter((i) => i % 2 === 0);
  for (let start = 0; start < odd.length; start += CHUNK) {
    const slice = odd.slice(start, start + CHUNK);
    db.insert(registryItems)
      .values(
        slice.map((i) => ({
          id: `ritem_bulk_${i}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: `Item ${i}`,
          createdAt: instantOf(at(0)),
          updatedAt: instantOf(at(0)),
        })),
      )
      .run();
    db.insert(registryClaims)
      .values(
        slice.map((i) => ({
          id: `rclaim_bulk_${i}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          itemId: `ritem_bulk_${i}`,
          familyId: "fam_gifts",
          quantity: 1,
          status: "purchased" as const,
          note: `row-${i}`,
          createdAt: instantOf(at(i)),
          updatedAt: instantOf(at(i)),
        })),
      )
      .run();
  }
  for (let start = 0; start < even.length; start += CHUNK) {
    db.insert(registryContributions)
      .values(
        even.slice(start, start + CHUNK).map((i) => ({
          id: `rcon_bulk_${i}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: "fam_gifts",
          status: "succeeded" as const,
          amountMinor: 100,
          currency: "AUD",
          message: `row-${i}`,
          createdAt: instantOf(at(i)),
          updatedAt: instantOf(at(i)),
        })),
      )
      .run();
  }
}

function seedParity(db: Db) {
  seedHousehold(db);
  db.insert(families)
    .values({
      id: "fam_host",
      weddingId: BOOTSTRAP_WEDDING_ID,
      publicId: "HOST-BBB-0002",
      familyName: "Okonkwo",
      kind: "host",
      createdAt: at(0),
      updatedAt: at(0),
    })
    .run();
  db.insert(registryItems)
    .values(
      ["vase", "rug", "gone"].map((name) => ({
        id: `ritem_${name}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: name === "gone" ? "Deleted Lamp" : `The ${name}`,
        createdAt: instantOf(at(0)),
        updatedAt: instantOf(at(0)),
      })),
    )
    .run();
  db.insert(registryClaims)
    .values([
      {
        id: "rclaim_purchased",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: "ritem_pan",
        familyId: "fam_gifts",
        quantity: 2,
        status: "purchased",
        note: "Bought the pair",
        displayName: "Auntie Ros",
        thankedAt: instantOf(at(30)),
        createdAt: instantOf(at(1)),
        updatedAt: instantOf(at(30)),
      },
      {
        id: "rclaim_reserved",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: "ritem_vase",
        familyId: "fam_gifts",
        quantity: 1,
        status: "reserved",
        createdAt: instantOf(at(2)),
        updatedAt: instantOf(at(2)),
      },
      {
        id: "rclaim_released",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: "ritem_rug",
        familyId: "fam_gifts",
        quantity: 1,
        status: "released",
        note: "Changed my mind",
        noteHiddenAt: instantOf(at(20)),
        noteHiddenByOsnProfileId: "usr_editor",
        createdAt: instantOf(at(3)),
        updatedAt: instantOf(at(3)),
      },
    ])
    .run();
  const cash = (
    id: string,
    minutes: number,
    fields: Partial<typeof registryContributions.$inferInsert>,
  ) => ({
    id,
    weddingId: BOOTSTRAP_WEDDING_ID,
    familyId: "fam_gifts",
    status: "succeeded" as const,
    amountMinor: 5_000,
    currency: "AUD",
    createdAt: instantOf(at(minutes)),
    updatedAt: instantOf(at(minutes)),
    ...fields,
  });
  db.insert(registryContributions)
    .values([
      cash("rcon_general", 4, {
        message: "For the honeymoon",
        displayName: "The Marchettis",
        noteHiddenAt: instantOf(at(21)),
        noteHiddenByOsnProfileId: "usr_editor",
      }),
      cash("rcon_pending", 5, { status: "pending", itemId: "ritem_vase", itemTitle: "The vase" }),
      cash("rcon_disputed", 6, { status: "disputed", message: "Held by the bank" }),
      cash("rcon_refunded", 7, { status: "refunded", message: "Sent back later" }),
      cash("rcon_failed", 8, { status: "failed", message: "Card declined here" }),
      cash("rcon_host", 9, { familyId: "fam_host", message: "From us two" }),
      cash("rcon_gone", 10, {
        itemId: "ritem_gone",
        itemTitle: "Deleted Lamp",
        message: "Towards the lamp",
      }),
      cash("rcon_yen", 11, {
        amountMinor: 20_000,
        currency: "JPY",
        primaryAmountMinor: 20_400,
        primaryCurrency: "AUD",
        fxRate: "0.0102",
        thankedAt: instantOf(at(40)),
      }),
    ])
    .run();
  db.delete(registryItems).where(eq(registryItems.id, "ritem_gone")).run();

  insertWedding(db, {
    id: "wed_parity_other",
    slug: "parity-other",
    displayName: "Another Wedding",
    createdAt: at(0),
    updatedAt: at(0),
    owners: ["usr_parity_other"],
  });
  db.insert(families)
    .values({
      id: "fam_parity_other",
      weddingId: "wed_parity_other",
      publicId: "OTHR-CCC-0003",
      familyName: "Someone Else",
      createdAt: at(0),
      updatedAt: at(0),
    })
    .run();
  db.insert(registryItems)
    .values({
      id: "ritem_parity_other",
      weddingId: "wed_parity_other",
      title: "Someone Elses Kettle",
      createdAt: instantOf(at(0)),
      updatedAt: instantOf(at(0)),
    })
    .run();
  db.insert(registryClaims)
    .values({
      id: "rclaim_parity_other",
      weddingId: "wed_parity_other",
      itemId: "ritem_parity_other",
      familyId: "fam_parity_other",
      quantity: 1,
      status: "purchased",
      createdAt: instantOf(at(12)),
      updatedAt: instantOf(at(12)),
    })
    .run();
  db.insert(registryContributions)
    .values({
      ...cash("rcon_parity_other", 13, { message: "Not your gift" }),
      weddingId: "wed_parity_other",
      familyId: "fam_parity_other",
    })
    .run();
}

function asExportLine(e: GiftLogEntryDto): string {
  return [
    e.kind === "claim" ? "Gift list" : "Cash gift",
    e.itemTitle ?? "",
    e.familyName,
    e.displayName ?? "",
    e.quantity === null ? "" : String(e.quantity),
    e.status,
    e.noteHidden ? "Note hidden" : (e.note ?? ""),
    e.amountMinor === null || e.currency === null ? "" : minorToDecimal(e.amountMinor, e.currency),
    e.currency ?? "",
    e.primaryAmountMinor === null || e.primaryCurrency === null
      ? ""
      : minorToDecimal(e.primaryAmountMinor, e.primaryCurrency),
    e.primaryCurrency ?? "",
    e.fxRate ?? "",
    e.thankedAt === null ? "" : new Date(e.thankedAt).toISOString(),
    new Date(e.createdAt).toISOString(),
  ].join(",");
}

describe("giftExportService.giftsCsv", () => {
  it(
    "orders a claim and a cash gift with the same created_at in a fixed order",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        seedHousehold(db);
        db.insert(registryClaims)
          .values({
            id: "rclaim_tie",
            weddingId: BOOTSTRAP_WEDDING_ID,
            itemId: "ritem_pan",
            familyId: "fam_gifts",
            quantity: 1,
            status: "purchased",
            note: "Tie claim",
            displayName: "Auntie Ros",
            createdAt: instantOf(at(5)),
            updatedAt: instantOf(at(5)),
          })
          .run();
        db.insert(registryContributions)
          .values({
            id: "rcon_tie",
            weddingId: BOOTSTRAP_WEDDING_ID,
            familyId: "fam_gifts",
            status: "succeeded",
            amountMinor: 1_000,
            currency: "AUD",
            message: "Tie cash",
            createdAt: instantOf(at(5)),
            updatedAt: instantOf(at(5)),
          })
          .run();
        const rows = lines(yield* giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID));
        expect(rows.slice(1).map((row) => row.split(",")[0])).toEqual(TIE_ORDER);
      }),
    ),
  );

  it(
    "writes the header alone when the wedding has no gifts",
    withDb(
      Effect.gen(function* () {
        const csv = yield* giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID);
        expect(lines(csv)).toEqual([
          "Kind,Item,Household,Given As,Quantity,Status,Note,Amount,Currency,Amount In Your Currency,Your Currency,Exchange Rate,Thanked At,Received At",
        ]);
      }),
    ),
  );

  it(
    "drops failed contributions but keeps refunded ones",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        seedHousehold(db);
        db.insert(registryContributions)
          .values([
            {
              id: "rcon_failed",
              weddingId: BOOTSTRAP_WEDDING_ID,
              familyId: "fam_gifts",
              status: "failed",
              amountMinor: 5000,
              currency: "AUD",
              message: "Card declined here",
              createdAt: instantOf(at(1)),
              updatedAt: instantOf(at(1)),
            },
            {
              id: "rcon_refunded",
              weddingId: BOOTSTRAP_WEDDING_ID,
              familyId: "fam_gifts",
              status: "refunded",
              amountMinor: 5000,
              currency: "AUD",
              message: "Sent back later",
              createdAt: instantOf(at(2)),
              updatedAt: instantOf(at(2)),
            },
          ])
          .run();

        const csv = yield* giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID);
        expect(csv).toContain("Sent back later");
        expect(csv).not.toContain("Card declined here");
      }),
    ),
  );

  it(
    "reads the minor-unit exponent per currency and fills the FX columns",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        seedHousehold(db);
        db.insert(registryContributions)
          .values({
            id: "rcon_yen",
            weddingId: BOOTSTRAP_WEDDING_ID,
            itemId: "ritem_pan",
            itemTitle: "Copper Pan",
            familyId: "fam_gifts",
            status: "succeeded",
            amountMinor: 20_000,
            currency: "JPY",
            primaryAmountMinor: 20_400,
            primaryCurrency: "AUD",
            fxRate: "0.0102",
            createdAt: instantOf(at(1)),
            updatedAt: instantOf(at(1)),
          })
          .run();

        const row = lines(yield* giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID))[1]!;
        const cells = row.split(",");
        expect(cells[1]).toBe("Copper Pan");
        expect(cells[7]).toBe("20000");
        expect(cells[8]).toBe("JPY");
        expect(cells[9]).toBe("204.00");
        expect(cells[10]).toBe("AUD");
        expect(cells[11]).toBe("0.0102");
      }),
    ),
  );

  it(
    "scopes the export to one wedding",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        seedHousehold(db);
        db.insert(registryContributions)
          .values({
            id: "rcon_mine",
            weddingId: BOOTSTRAP_WEDDING_ID,
            familyId: "fam_gifts",
            status: "succeeded",
            amountMinor: 1000,
            currency: "AUD",
            message: "Ours",
            createdAt: instantOf(at(1)),
            updatedAt: instantOf(at(1)),
          })
          .run();

        const csv = yield* giftExportService.giftsCsv("wed_someone_else");
        expect(lines(csv)).toHaveLength(1);
      }),
    ),
  );

  it(
    "escapes cells that a spreadsheet would otherwise run as a formula",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        seedHousehold(db);
        db.insert(registryClaims)
          .values({
            id: "rclaim_inject",
            weddingId: BOOTSTRAP_WEDDING_ID,
            itemId: "ritem_pan",
            familyId: "fam_gifts",
            quantity: 1,
            status: "purchased",
            note: "-1+1",
            displayName: "@evil",
            createdAt: instantOf(at(1)),
            updatedAt: instantOf(at(1)),
          })
          .run();
        db.insert(registryContributions)
          .values({
            id: "rcon_inject",
            weddingId: BOOTSTRAP_WEDDING_ID,
            familyId: "fam_gifts",
            status: "succeeded",
            amountMinor: 1000,
            currency: "AUD",
            message: "=cmd|' /C calc'!A0",
            createdAt: instantOf(at(2)),
            updatedAt: instantOf(at(2)),
          })
          .run();

        const csv = yield* giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID);
        expect(csv).toContain("'=cmd|' /C calc'!A0");
        expect(csv).toContain("'@evil");
        expect(csv).toContain("'-1+1");
      }),
    ),
  );

  it(
    "escapes a formula marker that starts a ; or line-break segment of a guest's note",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        seedHousehold(db);
        db.insert(registryContributions)
          .values({
            id: "rcon_segment",
            weddingId: BOOTSTRAP_WEDDING_ID,
            familyId: "fam_gifts",
            status: "succeeded",
            amountMinor: 1000,
            currency: "AUD",
            message: 'Congrats;=HYPERLINK("http://evil.invalid")\n@SUM(1)',
            createdAt: instantOf(at(2)),
            updatedAt: instantOf(at(2)),
          })
          .run();

        const csv = yield* giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID);
        expect(csv).toContain(`"Congrats;'=HYPERLINK(""http://evil.invalid"")\n'@SUM(1)"`);
      }),
    ),
  );

  it(
    "prints Note hidden in place of a hidden note on both gift kinds, and never the words",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        seedHousehold(db);
        db.insert(registryClaims)
          .values({
            id: "rclaim_hidden",
            weddingId: BOOTSTRAP_WEDDING_ID,
            itemId: "ritem_pan",
            familyId: "fam_gifts",
            quantity: 1,
            status: "purchased",
            note: "Rude claim note",
            noteHiddenAt: instantOf(at(9)),
            noteHiddenByOsnProfileId: "usr_editor",
            createdAt: instantOf(at(1)),
            updatedAt: instantOf(at(9)),
          })
          .run();
        const cash = (
          id: string,
          minutes: number,
          fields: Partial<typeof registryContributions.$inferInsert>,
        ) => ({
          id,
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: "fam_gifts",
          status: "succeeded" as const,
          amountMinor: 1_000,
          currency: "AUD",
          createdAt: instantOf(at(minutes)),
          updatedAt: instantOf(at(minutes)),
          ...fields,
        });
        db.insert(registryContributions)
          .values([
            cash("rcon_hidden", 2, { message: "Rude cash note", noteHiddenAt: instantOf(at(9)) }),
            cash("rcon_hidden_blank", 3, { message: null, noteHiddenAt: instantOf(at(9)) }),
            cash("rcon_shown", 4, { message: "Kind words" }),
          ])
          .run();

        const csv = yield* giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID);
        const notes = lines(csv)
          .slice(1)
          .map((line) => line.split(",")[6]);
        expect(notes).toEqual(["Kind words", "", "Note hidden", "Note hidden"]);
        expect(csv).not.toContain("Rude");
      }),
    ),
  );

  it("keeps the newest rows across both tables at the ceiling and warns that it cut", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    seedHousehold(db);
    seedOverflow(db, MAX_GIFT_EXPORT_ROWS + 1);

    const warnings: Array<{ message: string; annotations: Record<string, unknown> }> = [];
    const capture = Logger.layer([
      Logger.make(({ logLevel, message, fiber }) => {
        if (logLevel === "Warn") {
          warnings.push({
            message: Array.isArray(message) ? message.join(" ") : String(message),
            annotations: { ...fiber.getRef(References.CurrentLogAnnotations) },
          });
        }
      }),
    ]);
    const csv = await Effect.runPromise(
      giftExportService
        .giftsCsv(BOOTSTRAP_WEDDING_ID)
        .pipe(
          Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
          Effect.provide(capture),
        ),
    );

    const data = lines(csv).slice(1);
    expect(data).toHaveLength(MAX_GIFT_EXPORT_ROWS);
    const notes = data.map((line) => line.split(",")[6]);
    expect(notes).toEqual(
      Array.from({ length: MAX_GIFT_EXPORT_ROWS }, (_, i) => `row-${MAX_GIFT_EXPORT_ROWS - i}`),
    );
    expect(data[0]!.startsWith("Cash gift,")).toBe(true);
    expect(data.at(-1)!.startsWith("Gift list,")).toBe(true);
    expect(csv).not.toContain(",row-0,");

    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.message).toContain("exceeds the export ceiling");
    expect(warnings[0]!.annotations).toEqual({
      weddingId: BOOTSTRAP_WEDDING_ID,
      exportCap: MAX_GIFT_EXPORT_ROWS,
      truncated: true,
    });
  }, 30_000);

  it("prints a log exactly at the ceiling whole, and does not warn", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    seedHousehold(db);
    seedOverflow(db, MAX_GIFT_EXPORT_ROWS);

    const warnings: string[] = [];
    const capture = Logger.layer([
      Logger.make(({ logLevel, message }) => {
        if (logLevel === "Warn") warnings.push(String(message));
      }),
    ]);
    const csv = await Effect.runPromise(
      giftExportService
        .giftsCsv(BOOTSTRAP_WEDDING_ID)
        .pipe(
          Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
          Effect.provide(capture),
        ),
    );

    const notes = lines(csv)
      .slice(1)
      .map((line) => line.split(",")[6]);
    expect(notes).toEqual(
      Array.from({ length: MAX_GIFT_EXPORT_ROWS }, (_, i) => `row-${MAX_GIFT_EXPORT_ROWS - 1 - i}`),
    );
    expect(warnings).toEqual([]);
  }, 30_000);

  it("reads the whole log in one statement that stops one row past the ceiling", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    seedHousehold(db);
    seedOverflow(db, 2 * (MAX_GIFT_EXPORT_ROWS + 1));

    const statements = recordStatements(db);
    await Effect.runPromise(
      giftExportService
        .giftsCsv(BOOTSTRAP_WEDDING_ID)
        .pipe(
          Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
          Effect.provide(silent),
        ),
    );

    expect(statements).toHaveLength(1);
    expect(statements[0]!.rowCounts).toEqual([MAX_GIFT_EXPORT_ROWS + 1]);
  }, 30_000);

  it("prints exactly the rows the portal's gift log shows", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    seedParity(db);
    const provide = <A>(eff: Effect.Effect<A, never, DbService | EffectDbService>) =>
      Effect.runPromise(
        eff.pipe(
          Effect.provideService(DbService, db),
          Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
        ),
      );

    const portal: GiftLogEntryDto[] = [];
    for (let offset = 0; ;) {
      const page = await provide(registryService.giftLog(BOOTSTRAP_WEDDING_ID, { offset }));
      portal.push(...page.entries);
      if (!page.hasMore) break;
      offset += page.entries.length;
    }
    const exported = lines(await provide(giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID))).slice(
      1,
    );

    const portalRows = portal.map(asExportLine).toSorted();
    expect(exported.toSorted()).toEqual(portalRows);
    expect(portalRows).toHaveLength(10);
    expect(exported.join("\n")).not.toContain("Someone Else");
    expect(portal.filter((e) => e.noteHidden)).toHaveLength(2);
    expect(exported.filter((line) => line.includes(",Note hidden,"))).toHaveLength(2);
    expect(exported.join("\n")).not.toContain("For the honeymoon");
    expect(exported.join("\n")).not.toContain("Changed my mind");
    expect(portal.find((e) => e.id === "rcon_gone")?.itemTitle).toBe("Deleted Lamp");
    expect(exported.filter((line) => line.startsWith("Cash gift,Deleted Lamp,"))).toHaveLength(1);
  }, 30_000);
});

describe("giftCountSql", () => {
  it("counts exactly the rows giftsCsv prints", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    seedParity(db);
    const provide = <A>(eff: Effect.Effect<A, never, DbService | EffectDbService>) =>
      Effect.runPromise(
        eff.pipe(
          Effect.provideService(DbService, db),
          Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
        ),
      );

    const printed = lines(await provide(giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID))).slice(1);
    const counts = await provide(planningExportService.moduleRows(BOOTSTRAP_WEDDING_ID));
    expect(counts.gifts).toBe(printed.length);
    expect(printed).toHaveLength(10);
  });

  it("is zero for a wedding that has had no gifts", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const counts = await Effect.runPromise(
      planningExportService
        .moduleRows(BOOTSTRAP_WEDDING_ID)
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(counts.gifts).toBe(0);
  });
});

describe("giftExportService.giftsCsv — a failed read", () => {
  it("dies with the injected error rather than failing typed", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const failing = failingReadOf(
      localD1Binding(db.$client),
      (query) =>
        query.includes('from "registry_contributions"') || query.includes('from "registry_claims"'),
    );
    const exit = await Effect.runPromiseExit(
      giftExportService
        .giftsCsv(BOOTSTRAP_WEDDING_ID)
        .pipe(Effect.provideService(EffectDbService, effectDbFor(failing, "fetch"))),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      expect(Cause.hasDies(exit.cause)).toBe(true);
      expect(Cause.hasFails(exit.cause)).toBe(false);
      expect(Cause.pretty(exit.cause)).toContain("injected read failure");
    }
  });
});
