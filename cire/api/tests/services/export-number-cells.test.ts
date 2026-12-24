import { describe, expect, it } from "bun:test";

import {
  budgetItems,
  families,
  payments,
  registryClaims,
  registryContributions,
  registryItems,
  vendors,
  weddings,
} from "@cire/db";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { EffectDbService, effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { giftExportService } from "../../src/services/gift-export";
import { planningExportService } from "../../src/services/planning-export";
import { registryExportService } from "../../src/services/registry-export";
import { WEDDING_SETTINGS_COLUMNS, weddingCsvOf } from "../../src/services/settings-export";
import { vendorExportService } from "../../src/services/vendor-export";
import { instantOf } from "../test-helpers/instant";
import { insertWedding } from "../test-helpers/wedding";

const W = "w1";
const now = new Date("2026-10-01T00:00:00Z");
const stamps = { createdAt: now, updatedAt: now };
const instants = { createdAt: instantOf(now), updatedAt: instantOf(now) };

function build(): TestDb {
  const db = createDb(":memory:");
  insertWedding(db, { id: W, slug: "w1", displayName: "-1 Wedding", owners: ["usr_owner"] });
  return db;
}

const run = (
  db: TestDb,
  effect: Effect.Effect<string, never, DbService | EffectDbService>,
): Promise<string> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(DbService, db),
      Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
    ),
  );

function pick(csv: string, columns: string[]): Record<string, string>[] {
  const [header = "", ...rows] = csv.split("\r\n");
  const names = header.split(",");
  return rows.map((row) => {
    const cells = row.split(",");
    return Object.fromEntries(columns.map((name) => [name, cells[names.indexOf(name)] ?? "?"]));
  });
}

describe("a stored number below zero prints as a number, beside text that keeps its quote", () => {
  it("in the gifts file", async () => {
    const db = build();
    db.insert(families)
      .values({ id: "fam_1", weddingId: W, publicId: "AAAA-1", familyName: "-5", ...stamps })
      .run();
    db.insert(registryContributions)
      .values({
        id: "rcon_1",
        weddingId: W,
        familyId: "fam_1",
        status: "succeeded",
        displayName: "-12.50",
        amountMinor: -20_000,
        currency: "INR",
        primaryAmountMinor: -20_400,
        primaryCurrency: "AUD",
        fxRate: "-0.0102",
        message: "-1+1",
        ...instants,
      })
      .run();
    db.insert(registryItems)
      .values({ id: "ritem_1", weddingId: W, title: "=Pan", ...instants })
      .run();
    db.insert(registryClaims)
      .values({
        id: "rclaim_1",
        weddingId: W,
        itemId: "ritem_1",
        familyId: "fam_1",
        quantity: 2,
        status: "purchased",
        createdAt: instantOf(new Date("2026-10-02T00:00:00Z")),
        updatedAt: instantOf(now),
      })
      .run();

    const csv = await run(db, giftExportService.giftsCsv(W));
    const amounts = pick(csv, [
      "Quantity",
      "Amount",
      "Amount In Your Currency",
      "Exchange Rate",
      "Note",
    ]);
    expect(amounts).toContainEqual({
      Quantity: "",
      Amount: "-200.00",
      "Amount In Your Currency": "-204.00",
      "Exchange Rate": "-0.0102",
      Note: "'-1+1",
    });
    expect(amounts).toContainEqual({
      Quantity: "2",
      Amount: "",
      "Amount In Your Currency": "",
      "Exchange Rate": "",
      Note: "",
    });
    expect(csv).toContain(",'-5,'-12.50,");
    expect(csv).toContain("'=Pan");
  });

  it("keeps the quote on text that is itself a plain number, in every text column", async () => {
    const db = build();
    db.insert(families)
      .values({ id: "fam_1", weddingId: W, publicId: "AAAA-1", familyName: "Rowe", ...stamps })
      .run();
    db.insert(registryContributions)
      .values({
        id: "rcon_1",
        weddingId: W,
        familyId: "fam_1",
        status: "succeeded",
        amountMinor: 100,
        currency: "AUD",
        message: "-5",
        ...instants,
      })
      .run();
    db.insert(registryItems)
      .values({ id: "ritem_1", weddingId: W, title: "-6", description: "-7", ...instants })
      .run();
    db.insert(vendors)
      .values({
        id: "ven_1",
        weddingId: W,
        name: "-8",
        category: "florist",
        phone: "-9",
        notes: "-10.5",
        ...instants,
      })
      .run();
    db.insert(budgetItems)
      .values({ id: "bi_1", weddingId: W, category: "florist", name: "-11", ...instants })
      .run();
    db.insert(payments)
      .values({
        id: "pay_1",
        budgetItemId: "bi_1",
        label: "-12",
        amountMinor: 100,
        createdAt: instantOf(now),
      })
      .run();

    expect(pick(await run(db, giftExportService.giftsCsv(W)), ["Note"])).toEqual([{ Note: "'-5" }]);
    expect(pick(await run(db, registryExportService.itemsCsv(W)), ["Gift", "Description"])).toEqual(
      [{ Gift: "'-6", Description: "'-7" }],
    );
    expect(
      pick(await run(db, vendorExportService.vendorsCsv(W)), ["Vendor", "Phone", "Notes"]),
    ).toEqual([{ Vendor: "'-8", Phone: "'-9", Notes: "'-10.5" }]);
    expect(pick(await run(db, planningExportService.budgetCsv(W)), ["Item", "Payment"])).toEqual([
      { Item: "'-11", Payment: "" },
      { Item: "'-11", Payment: "'-12" },
    ]);
  });

  it("guards an exchange rate that is not a number", async () => {
    const db = build();
    db.insert(families)
      .values({ id: "fam_1", weddingId: W, publicId: "AAAA-1", familyName: "Rowe", ...stamps })
      .run();
    db.insert(registryContributions)
      .values({
        id: "rcon_1",
        weddingId: W,
        familyId: "fam_1",
        status: "succeeded",
        amountMinor: 100,
        currency: "AUD",
        fxRate: "=1+1",
        ...instants,
      })
      .run();
    expect(pick(await run(db, giftExportService.giftsCsv(W)), ["Exchange Rate"])).toEqual([
      { "Exchange Rate": "'=1+1" },
    ]);
  });

  it("in the budget file, for a line and its payment", async () => {
    const db = build();
    const line = { weddingId: W, category: "florist", ...instants };
    db.insert(budgetItems)
      .values([
        {
          ...line,
          id: "bi_1",
          name: "-Flowers",
          estimateMinor: -100,
          quotedMinor: -200,
          actualMinor: -300,
          notes: "-1",
          sortOrder: 0,
        },
        { ...line, id: "bi_2", name: "Buttonholes", unitPriceMinor: -400, sortOrder: 1 },
      ])
      .run();
    db.insert(payments)
      .values({
        id: "pay_1",
        budgetItemId: "bi_1",
        label: "-Refund",
        amountMinor: -5_000,
        createdAt: instantOf(now),
      })
      .run();
    const csv = await run(db, planningExportService.budgetCsv(W));
    const [flowers, payment, perHead] = csv.split("\r\n").slice(1);
    expect(flowers).toContain(",'-Flowers,,-1.00,-2.00,-3.00,,");
    expect(flowers!.endsWith(",'-1")).toBe(true);
    expect(payment).toContain(",'-Refund,-50.00,");
    expect(pick([csv.split("\r\n")[0], perHead].join("\r\n"), ["Price Per Guest"])).toEqual([
      { "Price Per Guest": "-4.00" },
    ]);
  });

  it("in the vendors, gift list and settings files", async () => {
    const db = build();
    db.insert(vendors)
      .values({
        id: "ven_1",
        weddingId: W,
        name: "-Bloom",
        category: "florist",
        quotedMinor: -1_250,
        phone: "+61400000000",
        ...instants,
      })
      .run();
    db.insert(registryItems)
      .values({
        id: "ritem_1",
        weddingId: W,
        title: "-Pan",
        priceMinor: -1_250,
        targetMinor: -500,
        ...instants,
      })
      .run();
    db.update(weddings)
      .set({ guestCountEstimate: -3, budgetTotalMinor: -100_000 })
      .where(eq(weddings.id, W))
      .run();

    const vendorsCsv = await run(db, vendorExportService.vendorsCsv(W));
    expect(pick(vendorsCsv, ["Quoted"])).toEqual([{ Quoted: "-12.50" }]);
    expect(vendorsCsv).toContain("'-Bloom");
    expect(vendorsCsv).toContain("'+61400000000");

    const registryCsv = await run(db, registryExportService.itemsCsv(W));
    expect(pick(registryCsv, ["Price", "Wanted", "Target"])).toEqual([
      { Price: "-12.50", Wanted: "1", Target: "-5.00" },
    ]);
    expect(registryCsv).toContain("'-Pan");

    const settings = weddingCsvOf(
      db.select(WEDDING_SETTINGS_COLUMNS).from(weddings).where(eq(weddings.id, W)).get(),
    ).split("\r\n");
    expect(settings).toContain("Guests expected,-3");
    expect(settings).toContain("Budget total,-1000.00");
    expect(settings).toContain("Name,'-1 Wedding");
  });
});

describe("an amount nobody entered", () => {
  it("prints an empty cell in the vendors, gift list and settings files", async () => {
    const db = build();
    db.insert(vendors)
      .values({ id: "ven_1", weddingId: W, name: "Bloom", category: "florist", ...instants })
      .run();
    db.insert(registryItems)
      .values({ id: "ritem_1", weddingId: W, title: "Pan", ...instants })
      .run();

    expect(pick(await run(db, vendorExportService.vendorsCsv(W)), ["Vendor", "Quoted"])).toEqual([
      { Vendor: "Bloom", Quoted: "" },
    ]);
    expect(
      pick(await run(db, registryExportService.itemsCsv(W)), ["Gift", "Price", "Target"]),
    ).toEqual([{ Gift: "Pan", Price: "", Target: "" }]);
    const settings = weddingCsvOf(
      db.select(WEDDING_SETTINGS_COLUMNS).from(weddings).where(eq(weddings.id, W)).get(),
    ).split("\r\n");
    expect(settings).toContain("Guests expected,");
    expect(settings).toContain("Budget total,");
  });
});
