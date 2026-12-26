import { beforeEach, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, budgetItems, events, payments, tasks, vendors } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Cause, Effect, Exit, Option } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { BookingChanged, type BookingReceipt, bookingService } from "../../src/services/booking";
import { taskTemplatesService } from "../../src/services/task-templates";
import { vendorsService, VendorNotInWedding } from "../../src/services/vendors";
import { beforeStatement } from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const OTHER = "wed_other";
const FLORIST = "ven_florist";
const RIVAL = "ven_rival";
const HALL = "ven_hall";
const QUOTE = 480_000;
const PAST = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000);
const LATER = Temporal.Instant.fromEpochMilliseconds(4_000_000_000_000);

let db: ReturnType<typeof createDb>;

const vendor = (id: string, over: Partial<typeof vendors.$inferInsert> = {}) =>
  db
    .insert(vendors)
    .values({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      name: "Bower & Bloom",
      category: "florals",
      status: "quoted",
      quotedMinor: QUOTE,
      createdAt: PAST,
      updatedAt: PAST,
      ...over,
    })
    .run();
const item = (id: string, over: Partial<typeof budgetItems.$inferInsert> = {}) =>
  db
    .insert(budgetItems)
    .values({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      category: "florals",
      name: "Flowers",
      estimateMinor: 300_000,
      createdAt: PAST,
      updatedAt: PAST,
      ...over,
    })
    .run();
const pay = (budgetItemId: string) =>
  db
    .insert(payments)
    .values({ id: "pay_1", budgetItemId, label: "Deposit", amountMinor: 50_000, createdAt: PAST })
    .run();

beforeEach(async () => {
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
  await run(
    taskTemplatesService.apply({
      weddingId: BOOTSTRAP_WEDDING_ID,
      templateId: "starter",
      keys: ["book-venues", "book-key-suppliers", "book-other-suppliers"],
    }),
  );
});

const run = <A, E>(eff: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
const refusal = async <A, E>(eff: Effect.Effect<A, E, DbService>): Promise<unknown> => {
  const exit = await Effect.runPromiseExit(eff.pipe(Effect.provideService(DbService, db)));
  if (!Exit.isFailure(exit)) throw new Error("expected a refusal");
  return Option.getOrThrow(Cause.findErrorOption(exit.cause));
};
const book = (vendorId = FLORIST, quotedMinor: number | null = QUOTE) =>
  bookingService.book({ weddingId: BOOTSTRAP_WEDDING_ID, vendorId, quotedMinor });
const unbook = (receipt: BookingReceipt, vendorId = FLORIST) =>
  bookingService.unbook({ weddingId: BOOTSTRAP_WEDDING_ID, vendorId, receipt });
const setVendor = (set: Partial<typeof vendors.$inferInsert>, id = FLORIST) =>
  db.update(vendors).set(set).where(eq(vendors.id, id)).run();
const setItem = (id: string, set: Partial<typeof budgetItems.$inferInsert>) =>
  db.update(budgetItems).set(set).where(eq(budgetItems.id, id)).run();

const lines = () =>
  db
    .select()
    .from(budgetItems)
    .all()
    .map((l) => ({ name: l.name, vendorId: l.vendorId, quotedMinor: l.quotedMinor }));
const lineOf = (id: string) =>
  db.select().from(budgetItems).where(eq(budgetItems.id, id)).get() ?? null;
const statusOf = (id = FLORIST) =>
  db.select().from(vendors).where(eq(vendors.id, id)).get()?.status ?? null;
const task = (key: string) => db.select().from(tasks).where(eq(tasks.templateItem, key)).get()!;
const ticked = () =>
  db
    .select()
    .from(tasks)
    .all()
    .filter((t) => t.status === "done")
    .map((t) => t.templateItem ?? t.title);
const everything = () => ({
  vendors: db.select().from(vendors).all(),
  items: db.select().from(budgetItems).all(),
  tasks: db.select().from(tasks).all(),
});
const undoOf = (answer: { undo: BookingReceipt | null }) => {
  if (!answer.undo) throw new Error("expected a receipt");
  return answer.undo;
};

describe("booking: the budget", () => {
  it("makes one item, linked to them at their quote, when the service has none", async () => {
    item("bit_band", { category: "music_entertainment", name: "Band" });
    const answer = await run(book());
    expect(answer).toMatchObject({
      booked: true,
      vendor: { id: FLORIST, status: "booked" },
      line: { change: "made", item: { name: "Bower & Bloom", category: "florals" } },
    });
    expect(lines()).toEqual([
      { name: "Band", vendorId: null, quotedMinor: null },
      { name: "Bower & Bloom", vendorId: FLORIST, quotedMinor: QUOTE },
    ]);
    expect(statusOf()).toBe("booked");
  });

  it("takes the one free item in the service, at their quote, and makes no second", async () => {
    item("bit_f", { quotedMinor: 410_000, notes: "Arch and tables" });
    const answer = await run(book());
    expect(answer.line).toMatchObject({ change: "linked", item: { id: "bit_f", name: "Flowers" } });
    expect(lines()).toEqual([{ name: "Flowers", vendorId: FLORIST, quotedMinor: QUOTE }]);
    expect(lineOf("bit_f")).toMatchObject({ estimateMinor: 300_000, notes: "Arch and tables" });
  });

  it("links nothing in Other, whose items are not one service", async () => {
    setVendor({ category: "other", name: "Skyfire" });
    item("bit_licence", { category: "other", name: "Marriage licence" });
    await run(book());
    expect(lines()).toEqual([
      { name: "Marriage licence", vendorId: null, quotedMinor: null },
      { name: "Skyfire", vendorId: FLORIST, quotedMinor: QUOTE },
    ]);
  });

  it("puts a vendor whose category is not on the list under Other, and links nothing there", async () => {
    setVendor({ category: "florist" });
    item("bit_licence", { category: "other", name: "Marriage licence" });
    const answer = await run(book());
    expect(answer.line).toMatchObject({ change: "made", item: { category: "other" } });
    expect(lineOf("bit_licence")?.vendorId).toBeNull();
  });

  it("leaves an item that has a final price, and one that is another vendor's", async () => {
    vendor(RIVAL, { name: "Petal" });
    item("bit_paid", { name: "Bouquets", actualMinor: 90_000 });
    item("bit_theirs", { name: "Petal", vendorId: RIVAL });
    expect((await run(book())).line?.change).toBe("made");
    expect(lines()).toEqual([
      { name: "Bouquets", vendorId: null, quotedMinor: null },
      { name: "Petal", vendorId: RIVAL, quotedMinor: null },
      { name: "Bower & Bloom", vendorId: FLORIST, quotedMinor: QUOTE },
    ]);
  });

  it("does not choose between two free items", async () => {
    item("bit_a", { name: "Bouquets" });
    item("bit_b", { name: "Arch" });
    expect((await run(book())).line?.change).toBe("made");
    expect(lines().filter((l) => l.vendorId === null)).toHaveLength(2);
    expect(lines()).toHaveLength(3);
  });

  it("puts an item it makes after the others of its service", async () => {
    item("bit_a", { name: "Bouquets", sortOrder: 0 });
    item("bit_b", { name: "Arch", sortOrder: 1 });
    const { line } = await run(book());
    expect(lineOf(line!.item.id)?.sortOrder).toBe(2);
  });

  it.each([
    ["linked", {}],
    ["quoted", { vendorId: FLORIST, quotedMinor: 100 }],
  ])("stamps an item it %s, and gives that stamp in the receipt", async (change, over) => {
    item("bit_f", over);
    const { undo } = await run(book());
    const stamp = lineOf("bit_f")!.updatedAt.epochMilliseconds;
    expect(undo?.line).toMatchObject({ change, at: stamp });
    expect(stamp).toBeGreaterThan(PAST.epochMilliseconds);
  });

  it("gives their own item their quote, and says nothing changed when it has it", async () => {
    item("bit_f", { vendorId: FLORIST, quotedMinor: 410_000 });
    item("bit_free", { name: "Arch" });
    expect((await run(book())).line).toMatchObject({ change: "quoted", item: { id: "bit_f" } });
    expect(lineOf("bit_f")?.quotedMinor).toBe(QUOTE);
    expect(lineOf("bit_free")?.vendorId).toBeNull();

    setVendor({ status: "quoted" });
    const again = await run(book());
    expect([again.booked, again.line]).toEqual([true, null]);
  });

  it("leaves two items of theirs as they are", async () => {
    item("bit_a", { vendorId: FLORIST, quotedMinor: 100_000 });
    item("bit_b", { vendorId: FLORIST, quotedMinor: null });
    expect((await run(book())).line).toBeNull();
    expect(lines().map((l) => l.quotedMinor)).toEqual([100_000, null]);
  });

  it("with no quote, links a free item that has none either and keeps its figures", async () => {
    setVendor({ quotedMinor: null });
    item("bit_f");
    expect((await run(book(FLORIST, null))).line?.change).toBe("linked");
    expect(lineOf("bit_f")).toMatchObject({
      vendorId: FLORIST,
      quotedMinor: null,
      estimateMinor: 300_000,
    });
  });

  it("with no quote, leaves an item that holds somebody's quote, and makes none", async () => {
    setVendor({ quotedMinor: null });
    item("bit_f", { quotedMinor: 410_000 });
    const answer = await run(book(FLORIST, null));
    expect([answer.booked, answer.line]).toEqual([true, null]);
    expect(lines()).toEqual([{ name: "Flowers", vendorId: null, quotedMinor: 410_000 }]);
  });
});

describe("booking: the checklist", () => {
  beforeEach(() => vendor(HALL, { name: "Rosewood Hall", category: "venue" }));

  it("ticks the venue task for a venue, and no other", async () => {
    const answer = await run(book(HALL));
    expect(answer.task).toMatchObject({
      id: task("book-venues").id,
      title: "Visit and book your venues",
      status: "done",
    });
    expect(ticked()).toEqual(["book-venues"]);
    expect(answer.undo?.task).toEqual({
      id: task("book-venues").id,
      completedAt: task("book-venues").completedAt!.epochMilliseconds,
    });
  });

  it("ticks nothing for any other service", async () => {
    const answer = await run(book());
    expect([answer.task, answer.undo?.task]).toEqual([null, null]);
    expect(ticked()).toEqual([]);
  });

  it("matches the task by its item, never by its words, and only in this wedding", async () => {
    db.update(tasks)
      .set({ templateId: null, templateItem: null })
      .where(eq(tasks.id, task("book-venues").id))
      .run();
    await run(
      taskTemplatesService.apply({
        weddingId: OTHER,
        templateId: "starter",
        keys: ["book-venues"],
      }),
    );
    expect((await run(book(HALL))).task).toBeNull();
    expect(ticked()).toEqual([]);
  });

  it("ticks once: a venue booked again leaves the finished task as it was", async () => {
    await run(book(HALL));
    db.update(tasks).set({ completedAt: PAST }).where(eq(tasks.templateItem, "book-venues")).run();
    setVendor({ status: "quoted" }, HALL);
    const again = await run(book(HALL));
    expect([again.booked, again.task, again.undo?.task]).toEqual([true, null, null]);
    expect(task("book-venues").completedAt).toEqual(PAST);
  });
});

describe("booking: twice, and at once", () => {
  it("twice makes one item, and the second answers that they were booked", async () => {
    await run(book());
    const second = await run(book());
    expect(second).toMatchObject({
      booked: false,
      vendor: { status: "booked" },
      line: null,
      task: null,
      undo: null,
    });
    expect(lines()).toHaveLength(1);
  });

  it("gives one free item to one of two vendors, and the other their own", async () => {
    vendor(RIVAL, { name: "Petal", quotedMinor: 390_000 });
    item("bit_f");
    const both = await Promise.all([run(book()), run(book(RIVAL, 390_000))]);
    expect(both.map((answer) => answer.booked)).toEqual([true, true]);
    expect(both.map((answer) => answer.line?.change).toSorted()).toEqual(["linked", "made"]);
    expect(lines()).toHaveLength(2);
    expect(new Set(lines().map((l) => l.vendorId))).toEqual(new Set([FLORIST, RIVAL]));
  });
});

describe("booking: what it refuses", () => {
  it("a quote nobody saw: it writes nothing", async () => {
    item("bit_f");
    const before = everything();
    expect(await refusal(book(FLORIST, 450_000))).toBeInstanceOf(BookingChanged);
    expect(await refusal(book(FLORIST, null))).toBeInstanceOf(BookingChanged);
    expect(everything()).toEqual(before);
  });

  it("another wedding's vendor, exactly as one that does not exist", async () => {
    vendor("ven_theirs", { weddingId: OTHER });
    expect(await refusal(book("ven_theirs"))).toBeInstanceOf(VendorNotInWedding);
    expect(await refusal(book("ven_none"))).toBeInstanceOf(VendorNotInWedding);
    expect(statusOf("ven_theirs")).toBe("quoted");
  });

  it("takes no item, and ticks no task, of another wedding", async () => {
    item("bit_other", { weddingId: OTHER });
    expect((await run(book())).line?.change).toBe("made");
    expect(lineOf("bit_other")?.vendorId).toBeNull();
  });
});

const LINE_WRITE = /^(update|insert into) "budget_items"/i;

describe("booking: a write between its read and its own", () => {
  beforeEach(() => item("bit_f"));

  it("books on the facts as they now are", async () => {
    beforeStatement(db, LINE_WRITE, () => setVendor({ category: "cake", status: "declined" }));
    const answer = await run(book());
    expect(answer).toMatchObject({
      booked: true,
      line: { change: "made", item: { category: "cake" } },
      undo: { status: "declined" },
    });
    expect(lineOf("bit_f")?.vendorId).toBeNull();
  });

  it("makes the item in the service the vendor has just moved to", async () => {
    beforeStatement(db, LINE_WRITE, () => setVendor({ category: "cake" }));
    expect((await run(book())).line).toMatchObject({ change: "made", item: { category: "cake" } });
    expect(lineOf("bit_f")).toMatchObject({ vendorId: null, quotedMinor: null });
  });

  it.each([
    ["was given to somebody", { vendorId: RIVAL }],
    ["was given a final price", { actualMinor: 1 }],
    ["was moved to another service", { category: "cake" }],
  ])("leaves a free item that %s", async (_what, set) => {
    vendor(RIVAL, { name: "Petal" });
    beforeStatement(db, LINE_WRITE, () => setItem("bit_f", set));
    expect((await run(book())).line?.change).toBe("made");
    expect(lineOf("bit_f")).toMatchObject(set);
    expect(lineOf("bit_f")?.quotedMinor).toBeNull();
  });

  it.each([
    ["was given to somebody", { vendorId: RIVAL }],
    ["was given a final price", { actualMinor: 1 }],
    ["was moved to another service", { category: "cake" }],
  ])("takes the free item added as the other %s", async (_what, set) => {
    vendor(RIVAL, { name: "Petal" });
    beforeStatement(db, LINE_WRITE, () => {
      setItem("bit_f", set);
      item("bit_g", { name: "Arch" });
    });
    expect((await run(book())).line).toMatchObject({ change: "linked", item: { id: "bit_g" } });
    expect(lineOf("bit_f")).toMatchObject({ ...set, quotedMinor: null });
  });

  it("does not choose once a second free item has appeared", async () => {
    beforeStatement(db, LINE_WRITE, () => item("bit_g", { name: "Arch" }));
    expect((await run(book())).line?.change).toBe("made");
    expect(lineOf("bit_f")?.vendorId).toBeNull();
  });

  it("keeps the quote the item now has as the one to put back", async () => {
    beforeStatement(db, LINE_WRITE, () => setItem("bit_f", { quotedMinor: 222_000 }));
    expect((await run(book())).undo?.line).toMatchObject({ change: "linked", was: 222_000 });
  });

  it("refuses a quote that moved, and writes nothing", async () => {
    beforeStatement(db, LINE_WRITE, () => setVendor({ quotedMinor: 650_000 }));
    expect(await refusal(book())).toBeInstanceOf(BookingChanged);
    expect(statusOf()).toBe("quoted");
    expect(lines()).toEqual([{ name: "Flowers", vendorId: null, quotedMinor: null }]);
  });

  it("gives up after a second one, and writes nothing", async () => {
    beforeStatement(db, LINE_WRITE, () => {
      setVendor({ status: "contacted" });
      beforeStatement(db, LINE_WRITE, () => setVendor({ status: "declined" }));
    });
    expect(await refusal(book())).toBeInstanceOf(BookingChanged);
    expect(statusOf()).toBe("declined");
    expect(lines()).toEqual([{ name: "Flowers", vendorId: null, quotedMinor: null }]);
  });

  it("answers that a co-host has booked them, and adds nothing to what they did", async () => {
    beforeStatement(db, LINE_WRITE, () => {
      setItem("bit_f", { vendorId: FLORIST, quotedMinor: QUOTE });
      setVendor({ status: "booked" });
    });
    expect(await run(book())).toMatchObject({ booked: false, line: null, undo: null });
    expect(lines()).toEqual([{ name: "Flowers", vendorId: FLORIST, quotedMinor: QUOTE }]);
  });

  it("claims no link that somebody else made, so Undo leaves it", async () => {
    beforeStatement(db, LINE_WRITE, () =>
      setItem("bit_f", { vendorId: FLORIST, quotedMinor: QUOTE }),
    );
    const answer = await run(book());
    expect([answer.booked, answer.line, answer.undo?.line]).toEqual([true, null, null]);
    await run(unbook(undoOf(answer)));
    expect(lineOf("bit_f")?.vendorId).toBe(FLORIST);
  });

  it("says a vendor deleted meanwhile is gone, and leaves no item behind", async () => {
    beforeStatement(db, LINE_WRITE, () => db.delete(vendors).where(eq(vendors.id, FLORIST)).run());
    expect(await refusal(book())).toBeInstanceOf(VendorNotInWedding);
    expect(lines()).toEqual([{ name: "Flowers", vendorId: null, quotedMinor: null }]);
  });

  it("does not book a vendor whose items changed though it had none to write", async () => {
    setItem("bit_f", { vendorId: FLORIST, quotedMinor: QUOTE });
    beforeStatement(db, /^update "vendors"/i, () => setItem("bit_f", { quotedMinor: 1 }));
    const answer = await run(book());
    expect(answer.line).toMatchObject({ change: "quoted" });
    expect(answer.undo?.line?.was).toBe(1);
  });
});

describe("booking: a write between, with no free item to take", () => {
  it("finishes no task for a venue whose quote moved", async () => {
    vendor(HALL, { name: "Rosewood Hall", category: "venue" });
    beforeStatement(db, LINE_WRITE, () => setVendor({ quotedMinor: 650_000 }, HALL));
    expect(await refusal(book(HALL))).toBeInstanceOf(BookingChanged);
    expect([statusOf(HALL), ticked(), lines()]).toEqual(["quoted", [], []]);
  });

  it("finishes no task for a venue whose own item changed, until it books on that", async () => {
    vendor(HALL, { name: "Rosewood Hall", category: "venue" });
    item("bit_v", { category: "venue", vendorId: HALL, quotedMinor: QUOTE });
    beforeStatement(db, /^update "tasks"/i, () => {
      setItem("bit_v", { quotedMinor: 1 });
      beforeStatement(db, LINE_WRITE, () => setVendor({ quotedMinor: 650_000 }, HALL));
    });
    expect(await refusal(book(HALL))).toBeInstanceOf(BookingChanged);
    expect([statusOf(HALL), ticked(), lineOf("bit_v")?.quotedMinor]).toEqual(["quoted", [], 1]);
  });

  it("finishes no task for a venue whose item is at its quote when that quote moves", async () => {
    vendor(HALL, { name: "Rosewood Hall", category: "venue" });
    item("bit_v", { category: "venue", vendorId: HALL, quotedMinor: QUOTE });
    beforeStatement(db, /^update "tasks"/i, () => setVendor({ quotedMinor: 650_000 }, HALL));
    expect(await refusal(book(HALL))).toBeInstanceOf(BookingChanged);
    expect([statusOf(HALL), ticked()]).toEqual(["quoted", []]);
  });

  it("adds no item at a quote that moved", async () => {
    beforeStatement(db, LINE_WRITE, () => setVendor({ quotedMinor: 650_000 }));
    expect(await refusal(book())).toBeInstanceOf(BookingChanged);
    expect(lines()).toEqual([]);
  });

  it("names the item it makes as they are now called", async () => {
    beforeStatement(db, LINE_WRITE, () => setVendor({ name: "Bower" }));
    expect((await run(book())).line).toMatchObject({ change: "made", item: { name: "Bower" } });
    expect(lines()).toEqual([{ name: "Bower", vendorId: FLORIST, quotedMinor: QUOTE }]);
  });

  it("adds no second item beside one a co-host has just added for them", async () => {
    beforeStatement(db, LINE_WRITE, () =>
      item("bit_theirs", { vendorId: FLORIST, quotedMinor: QUOTE }),
    );
    expect(await run(book())).toMatchObject({ booked: true, line: null });
    expect(lines()).toEqual([{ name: "Flowers", vendorId: FLORIST, quotedMinor: QUOTE }]);
  });

  it("takes the one free item that has just appeared", async () => {
    beforeStatement(db, LINE_WRITE, () => item("bit_f"));
    expect((await run(book())).line?.change).toBe("linked");
    expect(lines()).toEqual([{ name: "Flowers", vendorId: FLORIST, quotedMinor: QUOTE }]);
  });

  it("books a vendor with no quote beside the item a co-host has just given them", async () => {
    setVendor({ quotedMinor: null });
    beforeStatement(db, /^update "vendors"/i, () =>
      item("bit_theirs", { vendorId: FLORIST, quotedMinor: 9 }),
    );
    expect(await run(book(FLORIST, null))).toMatchObject({ booked: true, line: null });
    expect(lines()).toEqual([{ name: "Flowers", vendorId: FLORIST, quotedMinor: 9 }]);
  });
});

describe("booking: a write between, for a vendor with an item", () => {
  it("puts their quote over the one the item now has, and can put that one back", async () => {
    item("bit_v", { vendorId: FLORIST, quotedMinor: 100 });
    beforeStatement(db, LINE_WRITE, () => setItem("bit_v", { quotedMinor: 222_000 }));
    const answer = await run(book());
    expect(answer.undo?.line).toMatchObject({ change: "quoted", was: 222_000 });
    await run(unbook(undoOf(answer)));
    expect(lineOf("bit_v")).toMatchObject({ vendorId: FLORIST, quotedMinor: 222_000 });
  });

  it("leaves the item's quote when theirs moved", async () => {
    item("bit_v", { vendorId: FLORIST, quotedMinor: 100 });
    beforeStatement(db, LINE_WRITE, () => setVendor({ quotedMinor: 650_000 }));
    expect(await refusal(book())).toBeInstanceOf(BookingChanged);
    expect(lineOf("bit_v")?.quotedMinor).toBe(100);
  });

  it("changes neither item once a co-host has given them a second", async () => {
    item("bit_v", { vendorId: FLORIST, quotedMinor: 100 });
    beforeStatement(db, LINE_WRITE, () => item("bit_w", { vendorId: FLORIST, quotedMinor: 7 }));
    expect(await run(book())).toMatchObject({ booked: true, line: null });
    expect([lineOf("bit_v")?.quotedMinor, lineOf("bit_w")?.quotedMinor]).toEqual([100, 7]);
  });

  describe("whose item a co-host has just swapped with a rival's", () => {
    const swap = () => {
      setItem("bit_v", { vendorId: RIVAL });
      setItem("bit_w", { vendorId: FLORIST });
    };

    it("leaves the rival's item its own quote", async () => {
      vendor(RIVAL, { name: "Petal" });
      item("bit_v", { vendorId: FLORIST, quotedMinor: 100 });
      item("bit_w", { vendorId: RIVAL, quotedMinor: 100 });
      beforeStatement(db, LINE_WRITE, swap);
      expect((await run(book())).line).toMatchObject({ change: "quoted", item: { id: "bit_w" } });
      expect([lineOf("bit_v")?.quotedMinor, lineOf("bit_w")?.quotedMinor]).toEqual([100, QUOTE]);
    });

    it("puts their quote on the item they now have", async () => {
      vendor(RIVAL, { name: "Petal" });
      item("bit_v", { vendorId: FLORIST, quotedMinor: QUOTE });
      item("bit_w", { vendorId: RIVAL, quotedMinor: 100 });
      beforeStatement(db, /^update "vendors"/i, swap);
      expect((await run(book())).line).toMatchObject({ change: "quoted", item: { id: "bit_w" } });
      expect(lineOf("bit_w")).toMatchObject({ vendorId: FLORIST, quotedMinor: QUOTE });
    });
  });

  it("takes no free item once a co-host has given them another", async () => {
    item("bit_f");
    beforeStatement(db, LINE_WRITE, () =>
      item("bit_theirs", { category: "other", vendorId: FLORIST, quotedMinor: QUOTE }),
    );
    expect(await run(book())).toMatchObject({ booked: true, line: null });
    expect(lineOf("bit_f")).toMatchObject({ vendorId: null, quotedMinor: null });
  });

  it("books on the one item left when a co-host has unlinked the other", async () => {
    item("bit_v", { vendorId: FLORIST, quotedMinor: 100 });
    item("bit_w", { vendorId: FLORIST, quotedMinor: 7 });
    beforeStatement(db, /^update "vendors"/i, () => setItem("bit_w", { vendorId: null }));
    expect((await run(book())).undo?.line).toMatchObject({ id: "bit_v", was: 100 });
  });
});

describe("booking: what it answers and counts", () => {
  it("keeps the quote on their item when they have none", async () => {
    setVendor({ quotedMinor: null });
    item("bit_v", { vendorId: FLORIST, quotedMinor: 100 });
    expect(await run(book(FLORIST, null))).toMatchObject({ booked: true, line: null });
    expect(lineOf("bit_v")?.quotedMinor).toBe(100);
  });

  it("answers an item it made whole, and one it linked without a headcount it did not read", async () => {
    const made = await run(book());
    expect(made.line?.item).toHaveProperty("headcount", null);
    vendor(RIVAL, { name: "Petal", category: "cake" });
    item("bit_c", { category: "cake" });
    const linked = await run(book(RIVAL));
    expect(linked.line?.change).toBe("linked");
    expect(linked.line?.item).not.toHaveProperty("headcount");
  });

  it("counts each booking by how it ended and what it did to the budget", async () => {
    const counted = async (act: () => Promise<unknown>, attrs: Record<string, string>) => {
      const of = { action: "book", line: "none", ...attrs };
      const before = await counterValue("cire.vendors.bookings", of);
      await act();
      return (await counterValue("cire.vendors.bookings", of)) - before;
    };
    vendor(RIVAL, { name: "Petal", category: "cake" });
    vendor(HALL, { name: "Rosewood Hall", category: "venue" });
    item("bit_c", { category: "cake" });
    expect([
      await counted(() => run(book()), { result: "ok", line: "made" }),
      await counted(() => run(book()), { result: "already" }),
      await counted(() => run(book(RIVAL)), { result: "ok", line: "linked" }),
      await counted(() => refusal(book(HALL, 1)), { result: "changed" }),
      await counted(() => refusal(book("ven_none")), { result: "not_found" }),
    ]).toEqual([1, 1, 1, 1, 1]);
    db.$client.run(
      `CREATE TRIGGER refuse_booking BEFORE UPDATE ON vendors BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    expect(
      await counted(
        () => Effect.runPromiseExit(book(HALL).pipe(Effect.provideService(DbService, db))),
        { result: "error" },
      ),
    ).toBe(1);
  });
});

it("a booking whose last write fails leaves the budget and the checklist alone", async () => {
  vendor(HALL, { name: "Rosewood Hall", category: "venue" });
  db.$client.run(
    `CREATE TRIGGER refuse_booking BEFORE UPDATE ON vendors BEGIN SELECT RAISE(ABORT, 'refused'); END`,
  );
  const before = everything();
  const exit = await Effect.runPromiseExit(book(HALL).pipe(Effect.provideService(DbService, db)));
  expect(Exit.isFailure(exit)).toBe(true);
  expect(everything()).toEqual(before);
});

describe("taking a booking back", () => {
  const withoutStamps = () => {
    const { vendors: v, items, tasks: t } = everything();
    const bare = <T extends { updatedAt: unknown }>(rows: T[]) =>
      rows.map((row) => ({ ...row, updatedAt: null }));
    return { vendors: bare(v), items: bare(items), tasks: t };
  };

  it.each([
    ["made", () => {}],
    ["linked", () => item("bit_v", { category: "venue", name: "Venue", quotedMinor: 7 })],
    [
      "quoted",
      () => item("bit_v", { category: "venue", name: "Venue", vendorId: HALL, quotedMinor: 7 }),
    ],
  ] as const)("puts back the status, the task and an item it had %s", async (change, arrange) => {
    vendor(HALL, { name: "Rosewood Hall", category: "venue", status: "contacted" });
    arrange();
    const before = withoutStamps();
    const answer = await run(book(HALL));
    expect(answer.line?.change).toBe(change);
    expect(withoutStamps()).not.toEqual(before);

    const undone = await run(unbook(undoOf(answer), HALL));
    expect(withoutStamps()).toEqual(before);
    expect(undone).toMatchObject({
      vendor: { id: HALL, status: "contacted" },
      line: change === "made" ? { removed: answer.line!.item.id } : { item: { id: "bit_v" } },
      task: { id: task("book-venues").id, status: "open", completedAt: null },
      kept: [],
    });
  });

  it("keeps an item changed since, and says so", async () => {
    const answer = await run(book());
    const id = answer.line!.item.id;
    setItem(id, { notes: "Peonies", updatedAt: LATER });
    expect(await run(unbook(undoOf(answer)))).toMatchObject({
      vendor: { status: "quoted" },
      line: null,
      kept: ["budget"],
    });
    expect(lineOf(id)).toMatchObject({ vendorId: FLORIST, quotedMinor: QUOTE, notes: "Peonies" });
  });

  it("keeps an item whose quote has changed within the second it was booked in", async () => {
    const answer = await run(book());
    const { id } = answer.line!.item;
    setItem(id, { quotedMinor: 123 });
    expect((await run(unbook(undoOf(answer)))).kept).toEqual(["budget"]);
    expect(lineOf(id)?.quotedMinor).toBe(123);
  });

  it("dates the venue task by the wedding again, which has moved since", async () => {
    vendor(HALL, { name: "Rosewood Hall", category: "venue" });
    db.update(tasks)
      .set({ dueOffsetDays: -30, dueSource: "template", dueAt: "2089-01-01" })
      .where(eq(tasks.templateItem, "book-venues"))
      .run();
    const receipt = undoOf(await run(book(HALL)));
    db.update(events)
      .set({ startAt: "2090-05-31T16:00:00+10:00" })
      .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
      .run();
    const { task: opened } = await run(unbook(receipt, HALL));
    expect(opened).toMatchObject({ status: "open", dueAt: "2090-05-01" });
    expect(task("book-venues").dueAt).toBe("2090-05-01");
  });

  it("keeps an item it made once a payment stands on it", async () => {
    const answer = await run(book());
    pay(answer.line!.item.id);
    expect((await run(unbook(undoOf(answer)))).kept).toEqual(["budget"]);
    expect(db.select().from(payments).all()).toHaveLength(1);
  });

  it("puts back an item it linked, with the payment that stands on it", async () => {
    item("bit_f", { quotedMinor: 410_000 });
    const answer = await run(book());
    pay("bit_f");
    expect((await run(unbook(undoOf(answer)))).kept).toEqual([]);
    expect(lineOf("bit_f")).toMatchObject({ vendorId: null, quotedMinor: 410_000 });
    expect(db.select().from(payments).all()).toHaveLength(1);
  });

  it("says nothing was kept of an item or a task deleted since", async () => {
    vendor(HALL, { name: "Rosewood Hall", category: "venue" });
    const answer = await run(book(HALL));
    db.delete(budgetItems).run();
    db.delete(tasks).where(eq(tasks.templateItem, "book-venues")).run();
    expect(await run(unbook(undoOf(answer), HALL))).toMatchObject({ task: null, kept: [] });
    expect(statusOf(HALL)).toBe("quoted");
  });

  it("keeps a task ticked again since, and says so", async () => {
    vendor(HALL, { name: "Rosewood Hall", category: "venue" });
    const answer = await run(book(HALL));
    db.update(tasks).set({ completedAt: LATER }).where(eq(tasks.templateItem, "book-venues")).run();
    expect(await run(unbook(undoOf(answer), HALL))).toMatchObject({
      task: null,
      kept: ["checklist"],
    });
    expect(task("book-venues")).toMatchObject({ status: "done", completedAt: LATER });
  });

  it.each([
    ["is no longer booked", { status: "declined" as const }],
    ["was booked again since", { status: "booked" as const, updatedAt: LATER }],
  ])("refuses, and writes nothing, when the vendor %s", async (_what, set) => {
    vendor(HALL, { name: "Rosewood Hall", category: "venue" });
    const answer = await run(book(HALL));
    setVendor(set, HALL);
    const before = everything();
    expect(await refusal(unbook(undoOf(answer), HALL))).toBeInstanceOf(BookingChanged);
    expect(everything()).toEqual(before);
  });

  describe("a venue, while another is booked", () => {
    const GARDEN = "ven_garden";
    const receipts = async () => {
      vendor(HALL, { name: "Rosewood Hall", category: "venue" });
      vendor(GARDEN, { name: "Fern Garden", category: "venue" });
      return [undoOf(await run(book(HALL))), undoOf(await run(book(GARDEN)))] as const;
    };

    it("leaves their task done from the first, and names who holds it", async () => {
      const [hall] = await receipts();
      const { completedAt } = task("book-venues");
      expect(await run(unbook(hall, HALL))).toMatchObject({
        vendor: { status: "quoted" },
        task: null,
        kept: ["checklist"],
        heldBy: "Fern Garden",
      });
      expect(task("book-venues")).toMatchObject({ status: "done", completedAt });
    });

    it("opens their task again once the other is not booked", async () => {
      const [hall, garden] = await receipts();
      await run(unbook(garden, GARDEN));
      expect(await run(unbook(hall, HALL))).toMatchObject({ kept: [], heldBy: null });
      expect(task("book-venues").status).toBe("open");
    });

    it("counts no vendor of another service or another wedding", async () => {
      vendor(HALL, { name: "Rosewood Hall", category: "venue" });
      vendor(RIVAL, { name: "Petal", status: "booked" });
      vendor("ven_theirs", { weddingId: OTHER, category: "venue", status: "booked" });
      const receipt = undoOf(await run(book(HALL)));
      expect(await run(unbook(receipt, HALL))).toMatchObject({ kept: [], heldBy: null });
      expect(task("book-venues").status).toBe("open");
    });

    it("names nobody for a task that was opened again by hand", async () => {
      const [hall] = await receipts();
      db.update(tasks).set({ status: "open", completedAt: null }).run();
      expect(await run(unbook(hall, HALL))).toMatchObject({ kept: [], heldBy: null });
    });
  });

  it("counts an item as taken back only when it was", async () => {
    const count = (line: "made" | "none") =>
      counterValue("cire.vendors.bookings", { action: "unbook", result: "ok", line });
    const before = [await count("made"), await count("none")];
    const answer = await run(book());
    pay(answer.line!.item.id);
    await run(unbook(undoOf(answer)));
    expect([await count("made"), await count("none")]).toEqual([before[0]!, before[1]! + 1]);
  });

  it("refuses a second time", async () => {
    const receipt = undoOf(await run(book()));
    await run(unbook(receipt));
    const before = everything();
    expect(await refusal(unbook(receipt))).toBeInstanceOf(BookingChanged);
    expect(everything()).toEqual(before);
  });

  it("says a vendor deleted since is gone", async () => {
    const receipt = undoOf(await run(book()));
    await run(vendorsService.remove(BOOTSTRAP_WEDDING_ID, FLORIST));
    expect(await refusal(unbook(receipt))).toBeInstanceOf(VendorNotInWedding);
  });

  it("touches no item or task but this vendor's and this wedding's, whatever it is handed", async () => {
    vendor("ven_theirs", { weddingId: OTHER, status: "booked" });
    vendor(RIVAL, { name: "Petal" });
    item("bit_theirs", { weddingId: OTHER, vendorId: "ven_theirs", quotedMinor: QUOTE });
    item("bit_rival", { vendorId: RIVAL, quotedMinor: QUOTE });
    await run(
      taskTemplatesService.apply({
        weddingId: OTHER,
        templateId: "starter",
        keys: ["agree-budget"],
      }),
    );
    db.update(tasks)
      .set({ status: "done", completedAt: PAST })
      .where(eq(tasks.templateItem, "agree-budget"))
      .run();
    const receipt = undoOf(await run(book()));
    for (const id of ["bit_theirs", "bit_rival"]) {
      const before = lineOf(id);
      await run(
        unbook({
          ...receipt,
          line: { id, change: "made", quotedMinor: QUOTE, was: null, at: PAST.epochMilliseconds },
          task: { id: task("agree-budget").id, completedAt: PAST.epochMilliseconds },
        }),
      );
      expect(lineOf(id)).toEqual(before);
      expect(task("agree-budget").status).toBe("done");
      setVendor({
        status: "booked",
        updatedAt: Temporal.Instant.fromEpochMilliseconds(receipt.bookedAt),
      });
    }
  });

  it("answers for another wedding's item or task as for one that does not exist", async () => {
    vendor("ven_theirs", { weddingId: OTHER });
    item("bit_theirs", { weddingId: OTHER, vendorId: "ven_theirs", quotedMinor: QUOTE });
    db.insert(tasks)
      .values({
        id: "tsk_theirs",
        weddingId: OTHER,
        title: "Theirs",
        timeframeBucket: "6m",
        status: "done",
        completedAt: PAST,
        createdAt: PAST,
      })
      .run();
    const receipt = undoOf(await run(book()));
    const at = PAST.epochMilliseconds;
    for (const [line, taskId] of [
      ["bit_theirs", "tsk_theirs"],
      ["bit_nobody", "tsk_nobody"],
    ] as const) {
      const answer = await run(
        unbook({
          ...receipt,
          line: { id: line, change: "made", quotedMinor: QUOTE, was: null, at },
          task: { id: taskId, completedAt: at },
        }),
      );
      expect(answer).toMatchObject({ line: null, task: null, kept: [], heldBy: null });
      setVendor({
        status: "booked",
        updatedAt: Temporal.Instant.fromEpochMilliseconds(receipt.bookedAt),
      });
    }
  });
});
