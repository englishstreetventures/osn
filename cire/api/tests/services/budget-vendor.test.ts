import { beforeEach, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, budgetItems, payments, vendors } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Cause, Effect, Exit, Option } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import {
  BudgetItemNotInWedding,
  budgetService,
  LineHasAnotherVendor,
} from "../../src/services/budget";
import { vendorsService, VendorNotInWedding } from "../../src/services/vendors";
import { beforeStatement } from "../test-helpers";
import { insertWedding } from "../test-helpers/wedding";

const OTHER = "wed_other";
const FLORIST = "ven_florist";
const BAND = "ven_band";
const THEIRS = "ven_theirs";

let db: ReturnType<typeof createDb>;

const vendor = (id: string, over: Partial<typeof vendors.$inferInsert> = {}) => {
  const now = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000);
  db.insert(vendors)
    .values({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      name: "Bower & Bloom",
      category: "florals",
      quotedMinor: 480_000,
      createdAt: now,
      updatedAt: now,
      ...over,
    })
    .run();
};

beforeEach(() => {
  db = createDb(":memory:");
  seedDb(db);
  insertWedding(db, {
    id: OTHER,
    slug: "other",
    displayName: "Other",
    createdAt: Temporal.Now.instant(),
    updatedAt: Temporal.Now.instant(),
    owners: ["usr_bob"],
  });
  vendor(FLORIST);
  vendor(BAND, { name: "The Band", category: "music_entertainment", quotedMinor: null });
  vendor(THEIRS, { weddingId: OTHER });
});

const run = <A, E>(eff: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
const refusal = async <A, E>(eff: Effect.Effect<A, E, DbService>): Promise<unknown> => {
  const exit = await Effect.runPromiseExit(eff.pipe(Effect.provideService(DbService, db)));
  if (!Exit.isFailure(exit)) throw new Error("expected a refusal");
  return Option.getOrThrow(Cause.findErrorOption(exit.cause));
};
const lines = () => db.select().from(budgetItems).all();
const line = (id: string) => db.select().from(budgetItems).where(eq(budgetItems.id, id)).get()!;
const add = (over: { vendorId?: string; name?: string; quotedMinor?: number | null } = {}) =>
  budgetService.addVendorLine({
    weddingId: BOOTSTRAP_WEDDING_ID,
    vendorId: FLORIST,
    ...over,
  });
const link = (itemId: string, vendorId: string | null, from: string | null) =>
  budgetService.linkVendor({ weddingId: BOOTSTRAP_WEDDING_ID, itemId, vendorId, from });
const plainLine = (weddingId = BOOTSTRAP_WEDDING_ID) =>
  run(
    budgetService.createItem({
      weddingId,
      category: "florals",
      name: "Flowers",
      estimateMinor: 300_000,
      quotedMinor: 420_000,
      actualMinor: null,
      notes: "Arch and tables",
    }),
  );

describe("budgetService.addVendorLine", () => {
  it("makes the vendor's first line: its name, category and quote, linked", async () => {
    const { item, created } = await run(add());
    expect(created).toBe(true);
    expect(line(item.id)).toMatchObject({
      weddingId: BOOTSTRAP_WEDDING_ID,
      vendorId: FLORIST,
      name: "Bower & Bloom",
      category: "florals",
      estimateMinor: null,
      quotedMinor: 480_000,
      actualMinor: null,
    });
    expect(item.vendorId).toBe(FLORIST);
  });

  it("goes after the category's lines", async () => {
    await plainLine();
    expect((await run(add())).item.sortOrder).toBe(1);
  });

  it("takes the quote it is given over the vendor's own", async () => {
    expect((await run(add({ quotedMinor: 500_000 }))).item.quotedMinor).toBe(500_000);
  });

  it("answers the line that is there when asked again, and changes nothing on it", async () => {
    const first = await run(add());
    await run(
      budgetService.updateItem({
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: first.item.id,
        patch: { quotedMinor: 410_000, name: "Flowers" },
      }),
    );
    const again = await run(add());
    expect(again.created).toBe(false);
    expect(again.item).toMatchObject({ id: first.item.id, name: "Flowers", quotedMinor: 410_000 });
    expect(lines()).toHaveLength(1);
  });

  it("answers the oldest of several lines", async () => {
    const first = await run(add());
    await run(add({ name: "Extra garlands" }));
    db.update(budgetItems)
      .set({ createdAt: Temporal.Instant.fromEpochMilliseconds(1_600_000_000_000) })
      .where(eq(budgetItems.id, first.item.id))
      .run();
    expect((await run(add())).item.id).toBe(first.item.id);
  });

  it("makes one line of two presses at once", async () => {
    const both = await Promise.all([run(add()), run(add())]);
    expect(lines()).toHaveLength(1);
    expect(both.map((answer) => answer.item.id)).toEqual([lines()[0]!.id, lines()[0]!.id]);
    expect(both.filter((answer) => answer.created)).toHaveLength(1);
  });

  it("makes a further line when it is given a name, with no quote to count twice", async () => {
    await run(add());
    const extra = await run(add({ name: "Extra garlands" }));
    expect(extra.created).toBe(true);
    expect(line(extra.item.id)).toMatchObject({
      vendorId: FLORIST,
      name: "Extra garlands",
      quotedMinor: null,
    });
    expect(lines()).toHaveLength(2);
  });

  it("puts a vendor whose category is not on the list under Other", async () => {
    vendor("ven_odd", { category: "florist" });
    expect((await run(add({ vendorId: "ven_odd" }))).item.category).toBe("other");
  });

  it("refuses another wedding's vendor exactly as one that does not exist", async () => {
    expect(await refusal(add({ vendorId: THEIRS }))).toBeInstanceOf(VendorNotInWedding);
    expect(await refusal(add({ vendorId: "ven_none" }))).toBeInstanceOf(VendorNotInWedding);
    expect(await refusal(add({ vendorId: THEIRS, name: "Extra" }))).toBeInstanceOf(
      VendorNotInWedding,
    );
    expect(lines()).toHaveLength(0);
  });

  it.each([undefined, "Extra garlands"])(
    "refuses a vendor deleted between the read and the write, for the name %p",
    async (name) => {
      beforeStatement(db, /insert into "budget_items"/i, () =>
        db.delete(vendors).where(eq(vendors.id, FLORIST)).run(),
      );
      expect(await refusal(add({ name }))).toBeInstanceOf(VendorNotInWedding);
      expect(lines()).toHaveLength(0);
    },
  );

  it("keeps no quote when the caller says there is none", async () => {
    expect((await run(add({ quotedMinor: null }))).item.quotedMinor).toBeNull();
  });

  it("counts only its own category and wedding when it takes its place", async () => {
    await plainLine();
    await plainLine();
    await plainLine(OTHER);
    expect((await run(add({ vendorId: BAND }))).item.sortOrder).toBe(0);
    expect((await run(add())).item.sortOrder).toBe(2);
  });
});

describe("budgetService.linkVendor", () => {
  it("links a line and leaves its figures alone", async () => {
    const { id } = await plainLine();
    const item = await run(link(id, FLORIST, null));
    expect(item).toMatchObject({ id, vendorId: FLORIST, quotedMinor: 420_000, name: "Flowers" });
    expect(line(id)).toMatchObject({ vendorId: FLORIST, estimateMinor: 300_000 });
  });

  it("unlinks a line and keeps its figures and payments", async () => {
    const { id } = await plainLine();
    await run(link(id, FLORIST, null));
    await run(
      budgetService.addPayment({
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: id,
        label: "Deposit",
        amountMinor: 100_000,
        dueAt: null,
      }),
    );
    expect((await run(link(id, null, FLORIST))).vendorId).toBeNull();
    expect(line(id)).toMatchObject({ vendorId: null, quotedMinor: 420_000 });
    expect(db.select().from(payments).all()).toHaveLength(1);
  });

  it("does the same thing twice when it is asked twice", async () => {
    const { id } = await plainLine();
    await run(link(id, FLORIST, null));
    expect((await run(link(id, FLORIST, null))).vendorId).toBe(FLORIST);
    await run(link(id, null, FLORIST));
    expect((await run(link(id, null, FLORIST))).vendorId).toBeNull();
  });

  it("moves a line from the vendor it names to another", async () => {
    const { id } = await plainLine();
    await run(link(id, FLORIST, null));
    expect((await run(link(id, BAND, FLORIST))).vendorId).toBe(BAND);
  });

  it("leaves alone a line somebody has given to a third vendor", async () => {
    const { id } = await plainLine();
    await run(link(id, BAND, null));
    expect(await refusal(link(id, FLORIST, null))).toBeInstanceOf(LineHasAnotherVendor);
    expect(await refusal(link(id, null, FLORIST))).toBeInstanceOf(LineHasAnotherVendor);
    expect(line(id).vendorId).toBe(BAND);
  });

  it("takes a line whose old vendor has gone", async () => {
    const { id } = await plainLine();
    await run(link(id, BAND, null));
    await run(vendorsService.remove(BOOTSTRAP_WEDDING_ID, BAND));
    expect((await run(link(id, FLORIST, BAND))).vendorId).toBe(FLORIST);
  });

  it("refuses another wedding's vendor, and another wedding's line, as missing", async () => {
    const mine = await plainLine();
    const theirs = await plainLine(OTHER);
    expect(await refusal(link(mine.id, THEIRS, null))).toBeInstanceOf(VendorNotInWedding);
    expect(await refusal(link(mine.id, "ven_none", null))).toBeInstanceOf(VendorNotInWedding);
    expect(await refusal(link(theirs.id, FLORIST, null))).toBeInstanceOf(BudgetItemNotInWedding);
    expect(await refusal(link(theirs.id, null, null))).toBeInstanceOf(BudgetItemNotInWedding);
    expect(lines().map((row) => row.vendorId)).toEqual([null, null]);
  });
});

describe("a linked line", () => {
  it("outlives its vendor, with its figures and payments, linked to nobody", async () => {
    const { item } = await run(add());
    await run(
      budgetService.addPayment({
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: item.id,
        label: "Deposit",
        amountMinor: 100_000,
        dueAt: null,
      }),
    );
    await run(vendorsService.remove(BOOTSTRAP_WEDDING_ID, FLORIST));
    expect(line(item.id)).toMatchObject({ vendorId: null, quotedMinor: 480_000 });
    expect(db.select().from(payments).all()).toHaveLength(1);
  });

  it("leaves its vendor when it is deleted", async () => {
    const { item } = await run(add());
    await run(budgetService.removeItem(BOOTSTRAP_WEDDING_ID, item.id));
    expect(db.select().from(vendors).where(eq(vendors.id, FLORIST)).all()).toHaveLength(1);
  });

  it("and its vendor keep a quote each", async () => {
    const { item } = await run(add());
    await run(vendorsService.update(BOOTSTRAP_WEDDING_ID, FLORIST, { quotedMinor: 550_000 }));
    expect(line(item.id).quotedMinor).toBe(480_000);
    await run(
      budgetService.updateItem({
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: item.id,
        patch: { quotedMinor: 470_000 },
      }),
    );
    const [held] = db.select().from(vendors).where(eq(vendors.id, FLORIST)).all();
    expect(held!.quotedMinor).toBe(550_000);
  });

  it("stays linked when it is made per head, and is read back linked", async () => {
    const { item } = await run(add());
    const patched = await run(
      budgetService.updateItem({
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: item.id,
        patch: { perHead: { unitPriceMinor: 1_000 } },
      }),
    );
    expect(patched.vendorId).toBe(FLORIST);
    const snapshot = await run(budgetService.get(BOOTSTRAP_WEDDING_ID));
    expect(snapshot.items.map((row) => row.vendorId)).toEqual([FLORIST]);
    expect(snapshot.vendorLinks).toBe(true);
  });
});
