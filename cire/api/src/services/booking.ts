import { budgetItems, payments, tasks, vendors, type VendorStatus } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { type AnyColumn, and, eq, exists, isNull, ne, notExists, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { commitBatchResults, type Db, DbService, dbQuery } from "../db";
import type { ChecklistTemplateId } from "../lib/checklist-templates";
import { isServiceCategory, type ServiceCategory } from "../lib/service-categories";
import { metricVendorBooking } from "../metrics";
import {
  type BudgetItemDto,
  type ItemRow,
  type LinkedLineDto,
  linesWith,
  newVendorLine,
  toFixedLineDto,
  toLinkedLineDto,
} from "./budget";
import { reopenedTask } from "./tasks";
import { toVendorDto, type VendorDto, VendorNotInWedding, type VendorRow } from "./vendors";

/** What the page showed is no longer so, and nothing was written. 409-class. */
export class BookingChanged extends Data.TaggedError("BookingChanged") {}

export type LineChange = "made" | "linked" | "quoted";

/**
 * What a booking changed, for taking it back: the vendor's status before it,
 * the budget line with its quote after and before, and the task it finished.
 * `bookedAt` and `at` are the vendor's and the line's `updatedAt` as the booking
 * left them, by which a later change is told.
 */
export interface BookingReceipt {
  status: Exclude<VendorStatus, "booked">;
  bookedAt: number;
  line: {
    id: string;
    change: LineChange;
    quotedMinor: number | null;
    was: number | null;
    at: number;
  } | null;
  task: { id: string; completedAt: number } | null;
}

/** A checklist task a booking changed. */
export interface BookedTask {
  id: string;
  title: string;
  status: "open" | "done";
  completedAt: number | null;
  dueAt: string | null;
}

export interface Booking {
  /** False when they were booked already, and nothing was written. */
  booked: boolean;
  vendor: VendorDto;
  line:
    | { change: "made"; item: BudgetItemDto }
    | { change: "linked" | "quoted"; item: LinkedLineDto }
    | null;
  task: BookedTask | null;
  undo: BookingReceipt | null;
}

export interface BookingUndone {
  vendor: VendorDto;
  line: { item: LinkedLineDto } | { removed: string } | null;
  task: BookedTask | null;
  /** What was left as it is: it has changed since the booking, or `heldBy` needs it. */
  kept: ("budget" | "checklist")[];
  /** Another booked vendor of the service, for whom the task stays done. */
  heldBy: string | null;
}

type TaskRow = typeof tasks.$inferSelect;

const STARTER: ChecklistTemplateId = "starter";
const taskAbout = (category: string) => (category === "venue" ? "book-venues" : undefined);

const holds = (column: AnyColumn, value: number | null): SQL => sql`${column} IS ${value}`;

const toBookedTask = (row: TaskRow): BookedTask => ({
  id: row.id,
  title: row.title,
  status: row.status as BookedTask["status"],
  completedAt: row.completedAt?.epochMilliseconds ?? null,
  dueAt: row.dueAt,
});

const instantOf = (stamp: number) => Temporal.Instant.fromEpochMilliseconds(stamp);

const linkableService = (category: string): ServiceCategory | null =>
  isServiceCategory(category) && category !== "other" ? category : null;

const freeItems = (db: Db, weddingId: string, category: string | SQL) =>
  db
    .select()
    .from(budgetItems)
    .where(
      and(
        eq(budgetItems.weddingId, weddingId),
        eq(budgetItems.category, category),
        isNull(budgetItems.vendorId),
        isNull(budgetItems.actualMinor),
        isNull(budgetItems.extraKey),
      ),
    );

const countOf = (rows: ReturnType<typeof freeItems> | ReturnType<typeof linesWith>) =>
  sql`(SELECT count(*) FROM ${rows})`;

interface LineWrite {
  write: BatchItem<"sqlite">;
  change: LineChange;
  was: number | null;
}

type LineStep = (LineWrite | { write?: undefined; change?: undefined; was?: undefined }) & {
  stands: SQL | undefined;
};

function lineStep(
  db: Db,
  vendor: VendorRow,
  lines: readonly ItemRow[],
  free: readonly ItemRow[],
  asRead: SQL,
  now: Temporal.Instant,
): LineStep {
  const { id: vendorId, weddingId, quotedMinor } = vendor;
  const theirs = linesWith(db, weddingId, vendorId);
  const heldAt = (id: string, quote: number | null) =>
    exists(
      db
        .select({ one: sql`1` })
        .from(budgetItems)
        .where(
          and(
            eq(budgetItems.id, id),
            eq(budgetItems.weddingId, weddingId),
            eq(budgetItems.vendorId, vendorId),
            holds(budgetItems.quotedMinor, quote),
          ),
        ),
    );
  const [line] = lines;
  if (line) {
    const only = sql`${countOf(theirs)} = 1`;
    if (lines.length > 1) return { stands: sql`${countOf(theirs)} > 1` };
    if (quotedMinor === null || quotedMinor === line.quotedMinor) {
      return { stands: and(only, heldAt(line.id, line.quotedMinor)) };
    }
    return {
      change: "quoted",
      was: line.quotedMinor,
      write: db
        .update(budgetItems)
        .set({ quotedMinor, updatedAt: now })
        .where(
          and(
            eq(budgetItems.id, line.id),
            eq(budgetItems.weddingId, weddingId),
            eq(budgetItems.vendorId, vendorId),
            holds(budgetItems.quotedMinor, line.quotedMinor),
            only,
            asRead,
          ),
        )
        .returning(),
      stands: and(only, heldAt(line.id, quotedMinor)),
    };
  }

  const service = linkableService(vendor.category);
  const [item] = free;
  if (service && item && free.length === 1 && (quotedMinor !== null || item.quotedMinor === null)) {
    return {
      change: "linked",
      was: item.quotedMinor,
      write: db
        .update(budgetItems)
        .set({ vendorId, quotedMinor, updatedAt: now })
        .where(
          and(
            eq(budgetItems.id, item.id),
            eq(budgetItems.weddingId, weddingId),
            eq(budgetItems.category, service),
            isNull(budgetItems.vendorId),
            isNull(budgetItems.actualMinor),
            holds(budgetItems.quotedMinor, item.quotedMinor),
            notExists(theirs),
            sql`${countOf(freeItems(db, weddingId, service))} = 1`,
            asRead,
          ),
        )
        .returning(),
      stands: heldAt(item.id, quotedMinor),
    };
  }
  if (quotedMinor === null) return { stands: undefined };
  const id = `bit_${crypto.randomUUID()}`;
  return {
    change: "made",
    was: null,
    write: newVendorLine(
      db,
      {
        id,
        weddingId,
        vendorId,
        category: isServiceCategory(vendor.category) ? vendor.category : "other",
        name: vendor.name,
        quotedMinor,
        now,
      },
      and(
        asRead,
        notExists(theirs),
        service ? sql`${countOf(freeItems(db, weddingId, service))} <> 1` : undefined,
      ),
    ),
    stands: heldAt(id, quotedMinor),
  };
}

const commitEach = (db: Db, all: readonly (BatchItem<"sqlite"> | undefined)[]) => {
  const statements = all.filter((statement) => statement !== undefined);
  return dbQuery(() => commitBatchResults(db, statements)).pipe(
    Effect.map((results) => <T>(statement: BatchItem<"sqlite"> | undefined): T | undefined => {
      const rows = statement && (results[statements.indexOf(statement)] as readonly T[]);
      return rows?.[0];
    }),
  );
};

const alreadyBooked = (vendor: VendorRow): Booking => ({
  booked: false,
  vendor: toVendorDto(vendor),
  line: null,
  task: null,
  undo: null,
});

const tryBooking = (
  weddingId: string,
  vendorId: string,
  seenMinor: number | null,
): Effect.Effect<Booking | null, VendorNotInWedding | BookingChanged, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const ours = and(eq(vendors.id, vendorId), eq(vendors.weddingId, weddingId));
    const service = db.select({ category: vendors.category }).from(vendors).where(ours);
    const [found, lines, free] = (yield* dbQuery(() =>
      commitBatchResults(db, [
        db.select().from(vendors).where(ours),
        linesWith(db, weddingId, vendorId).limit(2),
        freeItems(db, weddingId, sql`${service}`).limit(2),
      ]),
    )) as [VendorRow[], ItemRow[], ItemRow[]];
    const [vendor] = found;
    if (!vendor) return yield* Effect.fail(new VendorNotInWedding());
    const before = vendor.status;
    if (before === "booked") return alreadyBooked(vendor);
    if (vendor.quotedMinor !== seenMinor) return yield* Effect.fail(new BookingChanged());

    const now = Temporal.Now.instant();
    const unchanged = and(
      ours,
      eq(vendors.status, before),
      eq(vendors.name, vendor.name),
      eq(vendors.category, vendor.category),
      holds(vendors.quotedMinor, vendor.quotedMinor),
    );
    const asRead = exists(
      db
        .select({ one: sql`1` })
        .from(vendors)
        .where(unchanged),
    );
    const line = lineStep(db, vendor, lines, free, asRead, now);
    const taskItem = taskAbout(vendor.category);
    const tick = taskItem
      ? db
          .update(tasks)
          .set({ status: "done", completedAt: now })
          .where(
            and(
              eq(tasks.weddingId, weddingId),
              eq(tasks.templateId, STARTER),
              eq(tasks.templateItem, taskItem),
              eq(tasks.status, "open"),
              asRead,
              line.stands,
            ),
          )
          .returning()
      : undefined;
    const status = db
      .update(vendors)
      .set({ status: "booked", updatedAt: now })
      .where(and(unchanged, line.stands))
      .returning();

    const firstRow = yield* commitEach(db, [line.write, tick, status]);
    const booked = firstRow<VendorRow>(status);
    if (!booked) return null;
    const written = firstRow<ItemRow>(line.write);
    const done = firstRow<TaskRow>(tick);
    return {
      booked: true,
      vendor: toVendorDto(booked),
      line:
        written && line.write
          ? line.change === "made"
            ? { change: line.change, item: toFixedLineDto(written) }
            : { change: line.change, item: toLinkedLineDto(written) }
          : null,
      task: done ? toBookedTask(done) : null,
      undo: {
        status: before,
        bookedAt: booked.updatedAt.epochMilliseconds,
        line:
          written && line.write
            ? {
                id: written.id,
                change: line.change,
                quotedMinor: written.quotedMinor,
                was: line.was,
                at: written.updatedAt.epochMilliseconds,
              }
            : null,
        task: done?.completedAt
          ? { id: done.id, completedAt: done.completedAt.epochMilliseconds }
          : null,
      },
    };
  });

const counted =
  (action: "book" | "unbook", weddingId: string) =>
  <A extends { line: unknown }>(
    write: Effect.Effect<A, VendorNotInWedding | BookingChanged, DbService>,
    ended: (answer: A) => Parameters<typeof metricVendorBooking>[0],
  ): Effect.Effect<A, VendorNotInWedding | BookingChanged, DbService> =>
    write.pipe(
      Effect.tap((answer) => Effect.sync(() => metricVendorBooking(ended(answer)))),
      Effect.tapError((e) =>
        Effect.sync(() =>
          metricVendorBooking({
            action,
            result: e._tag === "BookingChanged" ? "changed" : "not_found",
            line: "none",
          }),
        ),
      ),
      Effect.tapDefect(() =>
        Effect.sync(() => metricVendorBooking({ action, result: "error", line: "none" })).pipe(
          Effect.andThen(Effect.logError("booking write failed")),
          Effect.annotateLogs({ weddingId, action }),
        ),
      ),
      Effect.withSpan(`cire.booking.${action}`),
    );

export const bookingService = {
  /**
   * Book a vendor, and with it their budget line and the checklist task that is
   * about their service. One batch: all of it is written, or none.
   *
   * `quotedMinor` is the quote the caller showed. A vendor can send a new one
   * from their own portal, so any other is `BookingChanged`: booking makes the
   * quote an agreed price.
   *
   * A vendor with one line has it take their quote. One with none takes the
   * only free item of their service, unless that service is Other, and else gets
   * a line of their own at their quote. One with several keeps them as they are.
   * An item added from the often-missed costs is never the free one: it is a
   * cost on top of the vendor's price.
   *
   * Every statement repeats what was read, so a write that lands in between
   * leaves all of them undone; the booking is then tried once more on what is
   * there now. A vendor who is booked already is answered as they are.
   */
  book(input: {
    weddingId: string;
    vendorId: string;
    quotedMinor: number | null;
  }): Effect.Effect<Booking, VendorNotInWedding | BookingChanged, DbService> {
    const { weddingId, vendorId, quotedMinor } = input;
    const attempt = tryBooking(weddingId, vendorId, quotedMinor);
    return counted("book", weddingId)(
      Effect.gen(function* () {
        const booking = (yield* attempt) ?? (yield* attempt);
        return booking ?? (yield* Effect.fail(new BookingChanged()));
      }),
      ({ booked, line }) => ({
        action: "book",
        result: booked ? "ok" : "already",
        line: line?.change ?? "none",
      }),
    );
  },

  /**
   * Take a booking back by its receipt, in one batch. `BookingChanged`, with
   * nothing written, when the vendor is not booked by that booking any more.
   * The line and the task go back only as the booking left them, and one that
   * has changed since stays and is named in `kept`. So does the task while
   * another vendor of the service is booked, whom `heldBy` names. A payment on
   * a line that was linked or re-quoted stays on it; a line the booking made
   * stays with its payment. Times are stored in whole seconds, so a change in
   * the same second as the booking is not told apart from it.
   */
  unbook(input: {
    weddingId: string;
    vendorId: string;
    receipt: BookingReceipt;
  }): Effect.Effect<BookingUndone, VendorNotInWedding | BookingChanged, DbService> {
    const { weddingId, vendorId, receipt } = input;
    const { line, task } = receipt;
    return counted("unbook", weddingId)(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        const ours = and(eq(vendors.id, vendorId), eq(vendors.weddingId, weddingId));
        const thatBooking = and(
          ours,
          eq(vendors.status, "booked"),
          eq(vendors.updatedAt, instantOf(receipt.bookedAt)),
        );
        const stands = exists(
          db
            .select({ one: sql`1` })
            .from(vendors)
            .where(thatBooking),
        );
        const thatLine =
          line &&
          and(
            eq(budgetItems.id, line.id),
            eq(budgetItems.weddingId, weddingId),
            eq(budgetItems.vendorId, vendorId),
            eq(budgetItems.updatedAt, instantOf(line.at)),
            holds(budgetItems.quotedMinor, line.quotedMinor),
            stands,
          );
        const lineBack =
          line && thatLine
            ? line.change === "made"
              ? db
                  .delete(budgetItems)
                  .where(
                    and(
                      thatLine,
                      notExists(
                        db
                          .select({ one: sql`1` })
                          .from(payments)
                          .where(eq(payments.budgetItemId, line.id)),
                      ),
                    ),
                  )
                  .returning()
              : db
                  .update(budgetItems)
                  .set({
                    quotedMinor: line.was,
                    updatedAt: now,
                    ...(line.change === "linked" && { vendorId: null }),
                  })
                  .where(thatLine)
                  .returning()
            : undefined;
        const lineLeft =
          line &&
          db
            .select({ id: budgetItems.id })
            .from(budgetItems)
            .where(and(eq(budgetItems.id, line.id), eq(budgetItems.weddingId, weddingId)));

        const service = db.select({ category: vendors.category }).from(vendors).where(ours);
        const others = db
          .select({ name: vendors.name })
          .from(vendors)
          .where(
            and(
              eq(vendors.weddingId, weddingId),
              eq(vendors.category, sql`${service}`),
              eq(vendors.status, "booked"),
              ne(vendors.id, vendorId),
            ),
          );
        const done =
          task &&
          and(eq(tasks.id, task.id), eq(tasks.weddingId, weddingId), eq(tasks.status, "done"));
        const taskBack =
          task && done
            ? db
                .update(tasks)
                .set(reopenedTask(weddingId))
                .where(
                  and(
                    done,
                    eq(tasks.completedAt, instantOf(task.completedAt)),
                    notExists(others),
                    stands,
                  ),
                )
                .returning()
            : undefined;
        const taskLeft = done ? db.select({ id: tasks.id }).from(tasks).where(done) : undefined;
        const holder = task ? others.limit(1) : undefined;

        const statusBack = db
          .update(vendors)
          .set({ status: receipt.status, updatedAt: now })
          .where(thatBooking)
          .returning();
        const vendorLeft = db.select({ id: vendors.id }).from(vendors).where(ours);

        const firstRow = yield* commitEach(db, [
          lineBack,
          taskBack,
          statusBack,
          lineLeft ?? undefined,
          taskLeft,
          holder,
          vendorLeft,
        ]);
        const vendor = firstRow<VendorRow>(statusBack);
        if (!vendor) {
          return yield* Effect.fail(
            firstRow(vendorLeft) ? new BookingChanged() : new VendorNotInWedding(),
          );
        }
        const putBack = firstRow<ItemRow>(lineBack);
        const reopened = firstRow<TaskRow>(taskBack);
        const kept: BookingUndone["kept"] = [];
        if (!putBack && firstRow(lineLeft ?? undefined)) kept.push("budget");
        const stillDone = !reopened && firstRow(taskLeft) !== undefined;
        if (stillDone) kept.push("checklist");
        return {
          vendor: toVendorDto(vendor),
          line: !putBack
            ? null
            : line?.change === "made"
              ? { removed: putBack.id }
              : { item: toLinkedLineDto(putBack) },
          task: reopened ? toBookedTask(reopened) : null,
          kept,
          heldBy: (stillDone && firstRow<{ name: string }>(holder)?.name) || null,
        };
      }),
      ({ line: back }) => ({
        action: "unbook",
        result: "ok",
        line: (back && line?.change) ?? "none",
      }),
    );
  },
};
