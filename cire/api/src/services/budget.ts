import {
  budgetExtraDismissals,
  budgetItems,
  events,
  families,
  guestEvents,
  guests,
  payments,
  rsvps,
  vendors,
  weddings,
} from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { SQLiteUpdateSetSource } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { type Db, DbService, bound, commitBatchResults, dbQuery } from "../db";
import { BUDGET_EXTRAS, type BudgetExtraKey } from "../lib/budget-extras";
import { displayRank } from "../lib/display-rank";
import { startOrder } from "../lib/event-order";
import { isRsvpClosed } from "../lib/rsvp-deadline";
import { isServiceCategory, SERVICE_CATEGORY_KEYS } from "../lib/service-categories";
import type { ServiceCategory } from "../lib/service-categories";
import { metricBudgetExtrasChanged } from "../metrics";
import { VendorNotInWedding } from "./vendors";

/** No item with this id under this wedding (missing or another wedding's). 404-class. */
export class BudgetItemNotInWedding extends Data.TaggedError("BudgetItemNotInWedding") {}
/** No payment with this id under this item (missing or another item's). 404-class. */
export class PaymentNotInItem extends Data.TaggedError("PaymentNotInItem") {}
/** A per-head line names an event that is not one of this wedding's. 400-class. */
export class EventNotInWedding extends Data.TaggedError("EventNotInWedding") {}
/** The line is linked to a vendor the caller did not know of. 409-class. */
export class LineHasAnotherVendor extends Data.TaggedError("LineHasAnotherVendor") {}
/** The extra to dismiss has an item on the budget. 409-class. */
export class ExtraOnBudget extends Data.TaggedError("ExtraOnBudget") {}

/** Guests at a per-head line's events. */
interface Headcount {
  /** Invited and not declined: attending, maybe, or no reply yet. */
  expected: number;
  /** Replied "attending". */
  confirmed: number;
}

export interface BudgetItemDto {
  id: string;
  weddingId: string;
  category: string;
  name: string;
  estimateMinor: number | null;
  quotedMinor: number | null;
  actualMinor: number | null;
  notes: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  /** Price per guest. Non-null marks a per-head line. */
  unitPriceMinor: number | null;
  /**
   * The events a per-head line counts. `null` means every event, and is always
   * `null` on a fixed line. A list holds the picked events that still exist, so
   * it is empty once every one of them has been deleted, and the line then
   * counts nobody.
   */
  eventIds: string[] | null;
  /** Guests at the line's events. `null` on a fixed line. */
  headcount: Headcount | null;
  /** The wedding's vendor the line is with, or `null`. */
  vendorId: string | null;
  /** The often-missed cost the line was added from, or `null`. It stays when
   *  the line is renamed or moved to another service. */
  extraKey: string | null;
}

/**
 * What a write to a line's link answers with: the line's own columns. The
 * events and headcount of a per-head line are read from elsewhere, and a link
 * changes neither.
 */
export type LinkedLineDto = Omit<BudgetItemDto, "eventIds" | "headcount">;

/** One of the wedding's events, as the per-head event picker lists it. */
interface BudgetEventDto {
  id: string;
  name: string;
}

export interface PaymentDto {
  id: string;
  budgetItemId: string;
  label: string;
  amountMinor: number;
  dueAt: string | null;
  paidAt: number | null;
  createdAt: number;
}

interface BudgetRollup {
  byCategory: {
    category: string;
    estimateMinor: number;
    quotedMinor: number;
    actualMinor: number;
    itemCount: number;
  }[];
  totals: { estimateMinor: number; quotedMinor: number; actualMinor: number };
  spentSoFarMinor: number;
}

/** `new`: not on the budget. `added`: an item on it came from this one.
 *  `dismissed`: the couple said they do not need it, or deleted its item. */
type BudgetExtraState = "new" | "added" | "dismissed";

/** A cost couples often miss, as the wedding stands on it. It has no price. */
interface BudgetExtraDto {
  key: BudgetExtraKey;
  category: ServiceCategory;
  name: string;
  ask: string;
  state: BudgetExtraState;
}

/** The budget as the CSV export prints it. */
interface BudgetExportSnapshot {
  /** Lines in the portal's order: category, then `sortOrder`. */
  items: BudgetItemDto[];
  /** The name of each linked line's vendor, by line id. */
  vendorNames: ReadonlyMap<string, string>;
  /** Payments in the order of their lines, then oldest first. */
  payments: PaymentDto[];
  currency: string;
  rsvpsClosed: boolean;
}

export interface BudgetSnapshot {
  items: BudgetItemDto[];
  payments: PaymentDto[];
  rollup: BudgetRollup;
  budgetTotalMinor: number | null;
  currency: string;
  /** The wedding's events in date order. */
  events: BudgetEventDto[];
  /** The RSVP deadline has passed, so a per-head line prices confirmed guests. */
  rsvpsClosed: boolean;
  /** Always `true`: this API links lines to vendors. The portal can be served
   *  before the API it was built with, and offers no link without this. */
  vendorLinks: true;
  /** Every cost on the often-missed list, in its order. */
  extras: BudgetExtraDto[];
}

/** A per-head line's settings on a write. `eventIds` absent keeps the line's
 *  current events; `null` counts every event; a list counts only those. */
interface PerHeadInput {
  unitPriceMinor: number;
  eventIds?: readonly string[] | null;
}

interface CreateBudgetItemInput {
  weddingId: string;
  category: ServiceCategory;
  name: string;
  estimateMinor: number | null;
  quotedMinor: number | null;
  actualMinor: number | null;
  notes: string | null;
  /** Absent or `null`: a fixed line. */
  perHead?: PerHeadInput | null;
}

interface UpdateBudgetItemPatch {
  category?: ServiceCategory;
  name?: string;
  estimateMinor?: number | null;
  quotedMinor?: number | null;
  actualMinor?: number | null;
  notes?: string | null;
  /** `null` makes the line fixed; an object makes it, or keeps it, per head. */
  perHead?: PerHeadInput | null;
}

/** One invitation of a guest to an event, with their reply to it if any. */
export interface Invitation {
  guestId: string;
  eventId: string;
  status: "attending" | "declined" | "maybe" | null;
}

export interface ItemRow {
  id: string;
  weddingId: string;
  category: string;
  name: string;
  estimateMinor: number | null;
  quotedMinor: number | null;
  actualMinor: number | null;
  unitPriceMinor: number | null;
  perHeadEventIds: string | null;
  notes: string | null;
  sortOrder: number;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
  vendorId: string | null;
  extraKey: string | null;
}

interface AddVendorLineInput {
  weddingId: string;
  vendorId: string;
  /** A further line, under a name of its own. Absent: the vendor's first line. */
  name?: string;
  /** The first line's quote, `null` for none. Absent: the vendor's own. */
  quotedMinor?: number | null;
}

/** A line for a vendor, and whether this call made it. */
export interface VendorLine {
  item: BudgetItemDto;
  created: boolean;
}

interface PerHeadFields {
  eventIds: string[] | null;
  headcount: Headcount | null;
}

const FIXED_LINE: PerHeadFields = { eventIds: null, headcount: null };

interface PaymentRow {
  id: string;
  budgetItemId: string;
  label: string;
  amountMinor: number;
  dueAt: string | null;
  paidAt: Temporal.Instant | null;
  createdAt: Temporal.Instant;
}

export const toLinkedLineDto = (r: ItemRow): LinkedLineDto => ({
  id: r.id,
  weddingId: r.weddingId,
  category: r.category,
  name: r.name,
  estimateMinor: r.estimateMinor,
  quotedMinor: r.quotedMinor,
  actualMinor: r.actualMinor,
  notes: r.notes,
  sortOrder: r.sortOrder,
  createdAt: r.createdAt.epochMilliseconds,
  updatedAt: r.updatedAt.epochMilliseconds,
  unitPriceMinor: r.unitPriceMinor,
  vendorId: r.vendorId,
  extraKey: r.extraKey,
});

const toItemDto = (r: ItemRow, perHead: PerHeadFields): BudgetItemDto => ({
  ...toLinkedLineDto(r),
  eventIds: perHead.eventIds,
  headcount: perHead.headcount,
});

/** A line at a fixed price, which no event or headcount goes with. */
export const toFixedLineDto = (r: ItemRow): BudgetItemDto => toItemDto(r, FIXED_LINE);

const toPaymentDto = (r: PaymentRow): PaymentDto => ({
  id: r.id,
  budgetItemId: r.budgetItemId,
  label: r.label,
  amountMinor: r.amountMinor,
  dueAt: r.dueAt,
  paidAt: r.paidAt ? r.paidAt.epochMilliseconds : null,
  createdAt: r.createdAt.epochMilliseconds,
});

/**
 * Guests at a per-head line's events (`eventIds`, or every event when `null`).
 * A guest invited to several of them counts once. Confirmed: replied
 * "attending" to at least one. Expected: has not declined every one, so a
 * "maybe" and a guest who has not replied yet both count.
 *
 * Counted here rather than in SQL because each line scopes its own set of
 * events and a guest counts once across them, so one read of the wedding's
 * invitations serves every line. A SQL port must keep unanswered invitations:
 * `status != 'declined'` is unknown, not true, for their NULL.
 */
export function countHeads(
  invitations: readonly Invitation[],
  eventIds: readonly string[] | null,
): Headcount {
  const scope = eventIds === null ? null : new Set(eventIds);
  const expected = new Set<string>();
  const confirmed = new Set<string>();
  for (const invitation of invitations) {
    if (scope !== null && !scope.has(invitation.eventId)) continue;
    if (invitation.status !== "declined") expected.add(invitation.guestId);
    if (invitation.status === "attending") confirmed.add(invitation.guestId);
  }
  return { expected: expected.size, confirmed: confirmed.size };
}

/** A per-head line's amount: the expected guests while RSVPs are open, the
 *  confirmed ones after. */
export function perHeadMinor(
  unitPriceMinor: number,
  headcount: Headcount,
  rsvpsClosed: boolean,
): number {
  return unitPriceMinor * (rsvpsClosed ? headcount.confirmed : headcount.expected);
}

/** What stands in a line's estimate column: the computed amount on a per-head
 *  line, the stored figure on a fixed one. */
export function lineEstimate(
  item: Pick<BudgetItemDto, "estimateMinor" | "unitPriceMinor" | "headcount">,
  rsvpsClosed: boolean,
): number | null {
  if (item.unitPriceMinor === null || item.headcount === null) return item.estimateMinor;
  return perHeadMinor(item.unitPriceMinor, item.headcount, rsvpsClosed);
}

function parseEventIds(stored: string | null): string[] | null {
  if (stored === null) return null;
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

const uniqueIds = (ids: readonly string[]): string[] => [...new Set(ids)];

function perHeadFields(
  row: ItemRow,
  weddingEventIds: ReadonlySet<string>,
  invitations: readonly Invitation[],
): PerHeadFields {
  if (row.unitPriceMinor === null) return FIXED_LINE;
  const picked = parseEventIds(row.perHeadEventIds);
  const eventIds = picked === null ? null : picked.filter((id) => weddingEventIds.has(id));
  return { eventIds, headcount: countHeads(invitations, eventIds) };
}

function loadInvitations(weddingId: string): Effect.Effect<Invitation[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    return yield* dbQuery(() =>
      db
        .select({
          guestId: guestEvents.guestId,
          eventId: guestEvents.eventId,
          status: rsvps.status,
        })
        .from(guestEvents)
        .innerJoin(guests, eq(guestEvents.guestId, guests.id))
        .innerJoin(families, eq(guests.familyId, families.id))
        .leftJoin(
          rsvps,
          and(eq(rsvps.guestId, guestEvents.guestId), eq(rsvps.eventId, guestEvents.eventId)),
        )
        .where(
          and(
            eq(families.weddingId, weddingId),
            ne(families.kind, "host"),
            isNull(families.deactivatedAt),
          ),
        )
        .all(),
    );
  }).pipe(Effect.withSpan("cire.budget.headcount"));
}

/** How many of the wedding's per-head lines count one of `eventIds` by name. A
 *  line that counts every event names none. */
export function perHeadLinesNaming(
  weddingId: string,
  eventIds: readonly string[],
): Effect.Effect<number, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const lines = yield* dbQuery(() =>
      db
        .select({ picked: budgetItems.perHeadEventIds })
        .from(budgetItems)
        .where(
          and(
            eq(budgetItems.weddingId, weddingId),
            isNotNull(budgetItems.unitPriceMinor),
            isNotNull(budgetItems.perHeadEventIds),
          ),
        )
        .all(),
    );
    const named = new Set(eventIds);
    return lines.filter(({ picked }) => parseEventIds(picked)?.some((id) => named.has(id))).length;
  });
}

function loadEvents(weddingId: string): Effect.Effect<BudgetEventDto[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    return yield* dbQuery(() =>
      db
        .select({ id: events.id, name: events.name })
        .from(events)
        .where(eq(events.weddingId, weddingId))
        .orderBy(...startOrder)
        .all(),
    );
  });
}

function loadBudgetWedding(weddingId: string) {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [wedding] = yield* dbQuery(() =>
      db
        .select({
          budgetTotalMinor: weddings.budgetTotalMinor,
          currency: weddings.currency,
          rsvpDeadline: weddings.rsvpDeadline,
          rsvpDeadlineTimezone: weddings.rsvpDeadlineTimezone,
        })
        .from(weddings)
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    return wedding;
  });
}

function requirePickedEvents(
  weddingEvents: readonly BudgetEventDto[],
  eventIds: readonly string[],
): Effect.Effect<void, EventNotInWedding> {
  const known = new Set(weddingEvents.map((e) => e.id));
  return eventIds.every((id) => known.has(id)) ? Effect.void : Effect.fail(new EventNotInWedding());
}

const describePerHead = (
  row: ItemRow,
  weddingEvents: readonly BudgetEventDto[],
  invitations: readonly Invitation[],
): BudgetItemDto =>
  toItemDto(row, perHeadFields(row, new Set(weddingEvents.map((e) => e.id)), invitations));

function describeItem(
  weddingId: string,
  row: ItemRow,
): Effect.Effect<BudgetItemDto, never, DbService> {
  return Effect.gen(function* () {
    if (row.unitPriceMinor === null) return toItemDto(row, FIXED_LINE);
    const [weddingEvents, invitations] = yield* Effect.all(
      [loadEvents(weddingId), loadInvitations(weddingId)],
      { concurrency: 2 },
    );
    return describePerHead(row, weddingEvents, invitations);
  });
}

/** The spend rule + subtotals, pure so the client mirror and the test agree. */
export function computeRollup(
  items: Pick<BudgetItemDto, "category" | "estimateMinor" | "quotedMinor" | "actualMinor">[],
): BudgetRollup {
  const byKey = new Map<string, BudgetRollup["byCategory"][number]>();
  let spentSoFarMinor = 0;
  const totals = { estimateMinor: 0, quotedMinor: 0, actualMinor: 0 };
  for (const it of items) {
    let bucket = byKey.get(it.category);
    if (!bucket) {
      bucket = {
        category: it.category,
        estimateMinor: 0,
        quotedMinor: 0,
        actualMinor: 0,
        itemCount: 0,
      };
      byKey.set(it.category, bucket);
    }
    bucket.itemCount += 1;
    bucket.estimateMinor += it.estimateMinor ?? 0;
    bucket.quotedMinor += it.quotedMinor ?? 0;
    bucket.actualMinor += it.actualMinor ?? 0;
    totals.estimateMinor += it.estimateMinor ?? 0;
    totals.quotedMinor += it.quotedMinor ?? 0;
    totals.actualMinor += it.actualMinor ?? 0;
    spentSoFarMinor += it.actualMinor ?? it.quotedMinor ?? it.estimateMinor ?? 0;
  }
  return { byCategory: [...byKey.values()], totals, spentSoFarMinor };
}

const itemInWedding = (db: Db, weddingId: string, itemId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(budgetItems)
      .where(and(eq(budgetItems.id, itemId), eq(budgetItems.weddingId, weddingId))),
  );

const vendorInWedding = (db: Db, weddingId: string, vendorId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(vendors)
      .where(and(eq(vendors.id, vendorId), eq(vendors.weddingId, weddingId))),
  );

/** The lines linked to a vendor. */
export const linesWith = (db: Db, weddingId: string, vendorId: string) =>
  db
    .select()
    .from(budgetItems)
    .where(and(eq(budgetItems.vendorId, vendorId), eq(budgetItems.weddingId, weddingId)));

const endOfCategory = (db: Db, weddingId: string, category: ServiceCategory) =>
  sql<number>`${db
    .select({ next: sql`coalesce(max(${budgetItems.sortOrder}), -1) + 1` })
    .from(budgetItems)
    .where(and(eq(budgetItems.weddingId, weddingId), eq(budgetItems.category, category)))}`.as(
    "next_sort_order",
  );

/**
 * An INSERT of a line for a vendor at a fixed quote, after the category's other
 * lines, that writes nothing unless `where` holds. Unrun, and returning the row.
 */
export const newVendorLine = (
  db: Db,
  line: {
    id: string;
    weddingId: string;
    vendorId: string;
    category: ServiceCategory;
    name: string;
    quotedMinor: number | null;
    now: Temporal.Instant;
  },
  where: SQL | undefined,
) =>
  db
    .insert(budgetItems)
    .select(
      db
        .select({
          id: bound(line.id, budgetItems.id),
          weddingId: bound(line.weddingId, budgetItems.weddingId),
          category: bound(line.category, budgetItems.category),
          name: bound(line.name, budgetItems.name),
          estimateMinor: bound(null, budgetItems.estimateMinor),
          quotedMinor: bound(line.quotedMinor, budgetItems.quotedMinor),
          actualMinor: bound(null, budgetItems.actualMinor),
          unitPriceMinor: bound(null, budgetItems.unitPriceMinor),
          perHeadEventIds: bound(null, budgetItems.perHeadEventIds),
          notes: bound(null, budgetItems.notes),
          sortOrder: endOfCategory(db, line.weddingId, line.category),
          createdAt: bound(line.now, budgetItems.createdAt),
          updatedAt: bound(line.now, budgetItems.updatedAt),
          vendorId: bound(line.vendorId, budgetItems.vendorId),
          extraKey: bound(null, budgetItems.extraKey),
        })
        .from(sql`(select 1)`)
        .where(where),
    )
    .returning();

const pickedExtra = (field: "id" | "key" | "category" | "name" | "rank"): SQL =>
  sql`json_extract(picked.value, ${`$.${field}`})`;

function pickedExtras(keys: readonly BudgetExtraKey[]) {
  const wanted = new Set(keys);
  return BUDGET_EXTRAS.filter((extra) => wanted.has(extra.key)).map((extra, rank) => ({
    id: `bit_${crypto.randomUUID()}`,
    key: extra.key,
    category: extra.category,
    name: extra.name,
    rank,
  }));
}

function nextSortOrder(
  weddingId: string,
  category: ServiceCategory,
): Effect.Effect<number, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [top] = yield* dbQuery(() =>
      db
        .select({ sortOrder: budgetItems.sortOrder })
        .from(budgetItems)
        .where(and(eq(budgetItems.weddingId, weddingId), eq(budgetItems.category, category)))
        .orderBy(desc(budgetItems.sortOrder))
        .limit(1)
        .all(),
    );
    return (top?.sortOrder ?? -1) + 1;
  });
}

function requireItem(
  weddingId: string,
  itemId: string,
): Effect.Effect<ItemRow, BudgetItemNotInWedding, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      db
        .select()
        .from(budgetItems)
        .where(and(eq(budgetItems.id, itemId), eq(budgetItems.weddingId, weddingId)))
        .all(),
    );
    if (!row) return yield* Effect.fail(new BudgetItemNotInWedding());
    return row as ItemRow;
  });
}

export const budgetService = {
  get(weddingId: string): Effect.Effect<BudgetSnapshot, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [itemRows, paymentRows, wedding, weddingEvents, dismissedRows] = yield* Effect.all(
        [
          dbQuery(() =>
            db
              .select()
              .from(budgetItems)
              .where(eq(budgetItems.weddingId, weddingId))
              .orderBy(asc(budgetItems.category), asc(budgetItems.sortOrder))
              .all(),
          ),
          dbQuery(() =>
            db
              .select({
                id: payments.id,
                budgetItemId: payments.budgetItemId,
                label: payments.label,
                amountMinor: payments.amountMinor,
                dueAt: payments.dueAt,
                paidAt: payments.paidAt,
                createdAt: payments.createdAt,
              })
              .from(payments)
              .innerJoin(budgetItems, eq(payments.budgetItemId, budgetItems.id))
              .where(eq(budgetItems.weddingId, weddingId))
              .all(),
          ),
          loadBudgetWedding(weddingId),
          loadEvents(weddingId),
          dbQuery(() =>
            db
              .select({ key: budgetExtraDismissals.extraKey })
              .from(budgetExtraDismissals)
              .where(eq(budgetExtraDismissals.weddingId, weddingId))
              .all(),
          ),
        ],
        { concurrency: 5 },
      );
      const rows = itemRows as ItemRow[];
      const added = new Set(rows.map((r) => r.extraKey));
      const dismissed = new Set(dismissedRows.map((r) => r.key));
      const invitations = rows.some((r) => r.unitPriceMinor !== null)
        ? yield* loadInvitations(weddingId)
        : [];
      const weddingEventIds = new Set(weddingEvents.map((e) => e.id));
      const items = rows.map((r) => toItemDto(r, perHeadFields(r, weddingEventIds, invitations)));
      const rsvpsClosed = isRsvpClosed(
        wedding?.rsvpDeadline,
        wedding?.rsvpDeadlineTimezone,
        Temporal.Now.instant(),
      );
      return {
        items,
        payments: (paymentRows as PaymentRow[]).map(toPaymentDto),
        rollup: computeRollup(
          items.map((it) => ({
            category: it.category,
            estimateMinor: lineEstimate(it, rsvpsClosed),
            quotedMinor: it.quotedMinor,
            actualMinor: it.actualMinor,
          })),
        ),
        budgetTotalMinor: wedding?.budgetTotalMinor ?? null,
        currency: wedding?.currency ?? "AUD",
        events: weddingEvents,
        rsvpsClosed,
        vendorLinks: true as const,
        extras: BUDGET_EXTRAS.map((extra): BudgetExtraDto => ({
          key: extra.key,
          category: extra.category,
          name: extra.name,
          ask: extra.ask,
          state: added.has(extra.key) ? "added" : dismissed.has(extra.key) ? "dismissed" : "new",
        })),
      };
    }).pipe(Effect.withSpan("cire.budget.get"));
  },

  /**
   * The budget for the CSV export: at most `limit` lines and at most `limit`
   * payments, ordered and cut in the database, so the Worker never receives a
   * row past what the file can print however large the budget is. Lines come
   * in the portal's order (category in `SERVICE_CATEGORIES` order, then
   * `sortOrder`), and payments in the order of their lines, so the first
   * `limit` rows of lines-then-their-payments are all here. Per-head lines are
   * priced exactly as `get` prices them.
   */
  exportSnapshot(
    weddingId: string,
    limit: number,
  ): Effect.Effect<BudgetExportSnapshot, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const lineOrder = [
        displayRank(budgetItems.category, SERVICE_CATEGORY_KEYS),
        asc(budgetItems.sortOrder),
        asc(budgetItems.createdAt),
        asc(budgetItems.id),
      ];
      const [itemRows, paymentRows, wedding, weddingEvents] = yield* Effect.all(
        [
          dbQuery(() =>
            db
              .select({ item: budgetItems, vendorName: vendors.name })
              .from(budgetItems)
              .leftJoin(
                vendors,
                and(
                  eq(budgetItems.vendorId, vendors.id),
                  eq(vendors.weddingId, budgetItems.weddingId),
                ),
              )
              .where(eq(budgetItems.weddingId, weddingId))
              .orderBy(...lineOrder)
              .limit(limit)
              .all(),
          ),
          dbQuery(() =>
            db
              .select({
                id: payments.id,
                budgetItemId: payments.budgetItemId,
                label: payments.label,
                amountMinor: payments.amountMinor,
                dueAt: payments.dueAt,
                paidAt: payments.paidAt,
                createdAt: payments.createdAt,
              })
              .from(payments)
              .innerJoin(budgetItems, eq(payments.budgetItemId, budgetItems.id))
              .where(eq(budgetItems.weddingId, weddingId))
              .orderBy(...lineOrder, asc(payments.createdAt), asc(payments.id))
              .limit(limit)
              .all(),
          ),
          loadBudgetWedding(weddingId),
          loadEvents(weddingId),
        ],
        { concurrency: 4 },
      );
      const rows = itemRows.map((r) => r.item as ItemRow);
      const invitations = rows.some((r) => r.unitPriceMinor !== null)
        ? yield* loadInvitations(weddingId)
        : [];
      const weddingEventIds = new Set(weddingEvents.map((e) => e.id));
      return {
        items: rows.map((r) => toItemDto(r, perHeadFields(r, weddingEventIds, invitations))),
        vendorNames: new Map(
          itemRows.flatMap((r) =>
            r.vendorName === null ? [] : [[r.item.id, r.vendorName] as const],
          ),
        ),
        payments: (paymentRows as PaymentRow[]).map(toPaymentDto),
        currency: wedding?.currency ?? "AUD",
        rsvpsClosed: isRsvpClosed(
          wedding?.rsvpDeadline,
          wedding?.rsvpDeadlineTimezone,
          Temporal.Now.instant(),
        ),
      };
    }).pipe(Effect.withSpan("cire.budget.exportSnapshot"));
  },

  createItem(
    input: CreateBudgetItemInput,
  ): Effect.Effect<BudgetItemDto, EventNotInWedding, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const perHead = input.perHead ?? null;
      const eventIds = perHead?.eventIds ?? null;
      const [sortOrder, weddingEvents] = yield* Effect.all(
        [
          nextSortOrder(input.weddingId, input.category),
          perHead === null ? Effect.succeed(null) : loadEvents(input.weddingId),
        ],
        { concurrency: 2 },
      );
      if (weddingEvents !== null && eventIds !== null) {
        yield* requirePickedEvents(weddingEvents, eventIds);
      }
      const id = `bit_${crypto.randomUUID()}`;
      const now = Temporal.Now.instant();
      const row: ItemRow = {
        id,
        weddingId: input.weddingId,
        category: input.category,
        name: input.name,
        estimateMinor: perHead === null ? input.estimateMinor : null,
        quotedMinor: input.quotedMinor,
        actualMinor: input.actualMinor,
        unitPriceMinor: perHead?.unitPriceMinor ?? null,
        perHeadEventIds: eventIds === null ? null : JSON.stringify(uniqueIds(eventIds)),
        notes: input.notes,
        sortOrder,
        createdAt: now,
        updatedAt: now,
        vendorId: null,
        extraKey: null,
      };
      if (weddingEvents === null) {
        yield* dbQuery(() => db.insert(budgetItems).values(row).run());
        return toItemDto(row, FIXED_LINE);
      }
      const [, invitations] = yield* Effect.all(
        [dbQuery(() => db.insert(budgetItems).values(row).run()), loadInvitations(input.weddingId)],
        { concurrency: 2 },
      );
      return describePerHead(row, weddingEvents, invitations);
    }).pipe(Effect.withSpan("cire.budget.createItem"));
  },

  /**
   * Add the often-missed costs in `keys` that the budget does not already hold,
   * and return the item of every one of them, whoever added it.
   *
   * One batch, no read before it: the unique index skips a cost already there,
   * so two presses at once make one item and both are answered it. Adding a
   * dismissed cost is asking for it back, so its dismissal goes in the same
   * batch. New items go after their service's others, in the list's order.
   */
  addExtras(
    weddingId: string,
    keys: readonly BudgetExtraKey[],
  ): Effect.Effect<{ added: number; items: BudgetItemDto[] }, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const picks = pickedExtras(keys);
      const pickedKeys = jsonEachIn(picks.map((pick) => pick.key));
      const results = yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .delete(budgetExtraDismissals)
            .where(
              and(
                eq(budgetExtraDismissals.weddingId, weddingId),
                inArray(budgetExtraDismissals.extraKey, pickedKeys),
              ),
            ),
          db
            .insert(budgetItems)
            .select(
              db
                .select({
                  id: sql<string>`${pickedExtra("id")}`.as("id"),
                  weddingId: bound(weddingId, budgetItems.weddingId),
                  category: sql<string>`${pickedExtra("category")}`.as("category"),
                  name: sql<string>`${pickedExtra("name")}`.as("name"),
                  estimateMinor: bound(null, budgetItems.estimateMinor),
                  quotedMinor: bound(null, budgetItems.quotedMinor),
                  actualMinor: bound(null, budgetItems.actualMinor),
                  unitPriceMinor: bound(null, budgetItems.unitPriceMinor),
                  perHeadEventIds: bound(null, budgetItems.perHeadEventIds),
                  notes: bound(null, budgetItems.notes),
                  sortOrder:
                    sql<number>`(SELECT coalesce(max(${budgetItems.sortOrder}), -1) FROM ${budgetItems} WHERE ${budgetItems.weddingId} = ${weddingId} AND ${budgetItems.category} = ${pickedExtra("category")}) + 1 + ${pickedExtra("rank")}`.as(
                      "sort_order",
                    ),
                  createdAt: bound(now, budgetItems.createdAt),
                  updatedAt: bound(now, budgetItems.updatedAt),
                  vendorId: bound(null, budgetItems.vendorId),
                  extraKey: sql<string>`${pickedExtra("key")}`.as("extra_key"),
                })
                .from(sql`json_each(${JSON.stringify(picks)}) AS picked`)
                .where(sql`true`),
            )
            .onConflictDoNothing(),
          db
            .select()
            .from(budgetItems)
            .where(
              and(eq(budgetItems.weddingId, weddingId), inArray(budgetItems.extraKey, pickedKeys)),
            )
            .orderBy(asc(budgetItems.category), asc(budgetItems.sortOrder)),
        ]),
      );
      const added = rowsChanged(results[1]);
      metricBudgetExtrasChanged("added", added);
      const rows = results[2] as ItemRow[];
      if (rows.every((row) => row.unitPriceMinor === null)) {
        return { added, items: rows.map(toFixedLineDto) };
      }
      const [weddingEvents, invitations] = yield* Effect.all(
        [loadEvents(weddingId), loadInvitations(weddingId)],
        { concurrency: 2 },
      );
      return {
        added,
        items: rows.map((row) => describePerHead(row, weddingEvents, invitations)),
      };
    }).pipe(Effect.withSpan("cire.budget.addExtras"));
  },

  /**
   * Record that the couple do not need an often-missed cost. Asked twice, it
   * keeps the first answer. One that has an item is `ExtraOnBudget` and is not
   * dismissed: deleting the item does that.
   */
  dismissExtra(
    weddingId: string,
    key: BudgetExtraKey,
  ): Effect.Effect<void, ExtraOnBudget, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const itsItem = db
        .select({ id: budgetItems.id })
        .from(budgetItems)
        .where(and(eq(budgetItems.weddingId, weddingId), eq(budgetItems.extraKey, key)));
      const [written, held] = yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .insert(budgetExtraDismissals)
            .select(
              db
                .select({
                  weddingId: bound(weddingId, budgetExtraDismissals.weddingId),
                  extraKey: bound(key, budgetExtraDismissals.extraKey),
                  dismissedAt: bound(Temporal.Now.instant(), budgetExtraDismissals.dismissedAt),
                })
                .from(sql`(select 1)`)
                .where(notExists(itsItem)),
            )
            .onConflictDoNothing(),
          itsItem,
        ]),
      );
      if ((held as readonly unknown[]).length > 0) return yield* Effect.fail(new ExtraOnBudget());
      metricBudgetExtrasChanged("dismissed", rowsChanged(written));
    }).pipe(Effect.withSpan("cire.budget.dismissExtra"));
  },

  /**
   * A line for one of the wedding's vendors. Without a `name` it is the
   * vendor's first line, under their name and at a quote, and it is made only
   * while they have none: asked again, by a second press or a co-host at the
   * same moment, it answers the oldest line there is and writes nothing. With a
   * `name` it is a further line and always made, with no quote, since the
   * vendor's one quote is already on their first.
   */
  addVendorLine(
    input: AddVendorLineInput,
  ): Effect.Effect<VendorLine, VendorNotInWedding, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, vendorId } = input;
      const [vendor] = yield* dbQuery(() =>
        db
          .select({
            name: vendors.name,
            category: vendors.category,
            quotedMinor: vendors.quotedMinor,
          })
          .from(vendors)
          .where(and(eq(vendors.id, vendorId), eq(vendors.weddingId, weddingId)))
          .all(),
      );
      if (!vendor) return yield* Effect.fail(new VendorNotInWedding());

      const category = isServiceCategory(vendor.category) ? vendor.category : "other";
      const first = input.name === undefined;
      const quotedMinor = input.quotedMinor === undefined ? vendor.quotedMinor : input.quotedMinor;
      const now = Temporal.Now.instant();
      const insert = newVendorLine(
        db,
        {
          id: `bit_${crypto.randomUUID()}`,
          weddingId,
          vendorId,
          category,
          name: input.name ?? vendor.name,
          quotedMinor: first ? quotedMinor : null,
          now,
        },
        and(
          vendorInWedding(db, weddingId, vendorId),
          first ? notExists(linesWith(db, weddingId, vendorId)) : undefined,
        ),
      );
      const oldest = linesWith(db, weddingId, vendorId)
        .orderBy(asc(budgetItems.createdAt), asc(budgetItems.id))
        .limit(1);
      const [written, held] = (yield* dbQuery(() => commitBatchResults(db, [insert, oldest]))) as [
        ItemRow[],
        ItemRow[],
      ];
      const [made] = written;
      if (made) return { item: toItemDto(made, FIXED_LINE), created: true };
      const [line] = held;
      if (!line || !first) return yield* Effect.fail(new VendorNotInWedding());
      return { item: yield* describeItem(weddingId, line), created: false };
    }).pipe(Effect.withSpan("cire.budget.addVendorLine"));
  },

  /**
   * Link a line to one of the wedding's vendors, or with `null` to nobody.
   * `from` is the link the caller saw. A line that has since gone to a third
   * vendor is left as it is; one linked to nobody, or already as asked, is
   * taken, so asking twice is the same as asking once. No figure changes.
   */
  linkVendor(input: {
    weddingId: string;
    itemId: string;
    vendorId: string | null;
    from: string | null;
  }): Effect.Effect<
    LinkedLineDto,
    BudgetItemNotInWedding | VendorNotInWedding | LineHasAnotherVendor,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, itemId, vendorId, from } = input;
      const [updated] = yield* dbQuery(() =>
        db
          .update(budgetItems)
          .set({ vendorId, updatedAt: Temporal.Now.instant() })
          .where(
            and(
              eq(budgetItems.id, itemId),
              eq(budgetItems.weddingId, weddingId),
              or(
                isNull(budgetItems.vendorId),
                vendorId === null ? undefined : eq(budgetItems.vendorId, vendorId),
                from === null ? undefined : eq(budgetItems.vendorId, from),
              ),
              vendorId === null ? undefined : vendorInWedding(db, weddingId, vendorId),
            ),
          )
          .returning()
          .all(),
      );
      if (updated) return toLinkedLineDto(updated as ItemRow);

      const [seen] = yield* dbQuery(() =>
        db
          .select({
            line: sql<number>`${itemInWedding(db, weddingId, itemId)}`,
            vendor:
              vendorId === null
                ? sql<number>`1`
                : sql<number>`${vendorInWedding(db, weddingId, vendorId)}`,
          })
          .from(sql`(select 1)`)
          .all(),
      );
      if (!seen?.line) return yield* Effect.fail(new BudgetItemNotInWedding());
      if (!seen.vendor) return yield* Effect.fail(new VendorNotInWedding());
      return yield* Effect.fail(new LineHasAnotherVendor());
    }).pipe(Effect.withSpan("cire.budget.linkVendor"));
  },

  updateItem(input: {
    weddingId: string;
    itemId: string;
    patch: UpdateBudgetItemPatch;
  }): Effect.Effect<BudgetItemDto, BudgetItemNotInWedding | EventNotInWedding, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, itemId, patch } = input;

      const set: SQLiteUpdateSetSource<typeof budgetItems> = { updatedAt: Temporal.Now.instant() };
      if (patch.category !== undefined) set.category = patch.category;
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.quotedMinor !== undefined) set.quotedMinor = patch.quotedMinor;
      if (patch.actualMinor !== undefined) set.actualMinor = patch.actualMinor;
      if (patch.notes !== undefined) set.notes = patch.notes;

      if (patch.perHead === null) {
        set.unitPriceMinor = null;
        set.perHeadEventIds = null;
        if (patch.estimateMinor !== undefined) set.estimateMinor = patch.estimateMinor;
      } else if (patch.perHead !== undefined) {
        set.unitPriceMinor = patch.perHead.unitPriceMinor;
        set.estimateMinor = null;
        const eventIds = patch.perHead.eventIds;
        if (eventIds === null) set.perHeadEventIds = null;
        else if (eventIds !== undefined) set.perHeadEventIds = JSON.stringify(uniqueIds(eventIds));
      } else if (patch.estimateMinor === null) {
        set.estimateMinor = null;
      } else if (patch.estimateMinor !== undefined) {
        set.estimateMinor = sql`CASE WHEN ${budgetItems.unitPriceMinor} IS NULL THEN ${patch.estimateMinor} ELSE NULL END`;
      }

      const update = dbQuery(() =>
        db
          .update(budgetItems)
          .set(set)
          .where(and(eq(budgetItems.id, itemId), eq(budgetItems.weddingId, weddingId)))
          .returning()
          .all(),
      );

      if (patch.perHead == null) {
        const [updated] = yield* update;
        if (!updated) return yield* Effect.fail(new BudgetItemNotInWedding());
        return yield* describeItem(weddingId, updated as ItemRow);
      }

      const pickedIds = patch.perHead.eventIds;
      const checkedEvents =
        pickedIds == null
          ? null
          : yield* loadEvents(weddingId).pipe(
              Effect.tap((weddingEvents) => requirePickedEvents(weddingEvents, pickedIds)),
            );
      const [[updated], weddingEvents, invitations] = yield* Effect.all(
        [
          update,
          checkedEvents === null ? loadEvents(weddingId) : Effect.succeed(checkedEvents),
          loadInvitations(weddingId),
        ],
        { concurrency: 3 },
      );
      if (!updated) return yield* Effect.fail(new BudgetItemNotInWedding());
      return describePerHead(updated as ItemRow, weddingEvents, invitations);
    }).pipe(Effect.withSpan("cire.budget.updateItem"));
  },

  /** Delete a line and its payments. One that came from an often-missed cost
   *  dismisses that cost in the same batch, so it is not offered again. */
  removeItem(
    weddingId: string,
    itemId: string,
  ): Effect.Effect<void, BudgetItemNotInWedding, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const ours = and(eq(budgetItems.id, itemId), eq(budgetItems.weddingId, weddingId));
      const results = yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .insert(budgetExtraDismissals)
            .select(
              db
                .select({
                  weddingId: budgetItems.weddingId,
                  extraKey: sql<string>`${budgetItems.extraKey}`.as("extra_key"),
                  dismissedAt: bound(Temporal.Now.instant(), budgetExtraDismissals.dismissedAt),
                })
                .from(budgetItems)
                .where(and(ours, isNotNull(budgetItems.extraKey))),
            )
            .onConflictDoNothing(),
          db.delete(budgetItems).where(ours).returning({ id: budgetItems.id }),
        ]),
      );
      const [removed] = results[1] as readonly { id: string }[];
      if (!removed) return yield* Effect.fail(new BudgetItemNotInWedding());
    }).pipe(Effect.withSpan("cire.budget.removeItem"));
  },

  addPayment(input: {
    weddingId: string;
    itemId: string;
    label: string;
    amountMinor: number;
    dueAt: string | null;
  }): Effect.Effect<PaymentDto, BudgetItemNotInWedding, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const id = `pay_${crypto.randomUUID()}`;
      const now = Temporal.Now.instant();
      const row: PaymentRow = {
        id,
        budgetItemId: input.itemId,
        label: input.label,
        amountMinor: input.amountMinor,
        dueAt: input.dueAt,
        paidAt: null,
        createdAt: now,
      };
      const written = yield* dbQuery(() =>
        db
          .insert(payments)
          .select(
            db
              .select({
                id: bound(row.id, payments.id),
                budgetItemId: bound(row.budgetItemId, payments.budgetItemId),
                label: bound(row.label, payments.label),
                amountMinor: bound(row.amountMinor, payments.amountMinor),
                dueAt: bound(row.dueAt, payments.dueAt),
                paidAt: bound(row.paidAt, payments.paidAt),
                createdAt: bound(row.createdAt, payments.createdAt),
              })
              .from(sql`(select 1)`)
              .where(itemInWedding(db, input.weddingId, input.itemId)),
          )
          .returning({ id: payments.id })
          .all(),
      );
      if (written.length === 0) return yield* Effect.fail(new BudgetItemNotInWedding());
      return toPaymentDto(row);
    }).pipe(Effect.withSpan("cire.budget.addPayment"));
  },

  updatePayment(input: {
    weddingId: string;
    itemId: string;
    paymentId: string;
    patch: { label?: string; amountMinor?: number; dueAt?: string | null; paid?: boolean };
  }): Effect.Effect<PaymentDto, BudgetItemNotInWedding | PaymentNotInItem, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, itemId, paymentId, patch } = input;

      const set: SQLiteUpdateSetSource<typeof payments> = {};
      if (patch.label !== undefined) set.label = patch.label;
      if (patch.amountMinor !== undefined) set.amountMinor = patch.amountMinor;
      if (patch.dueAt !== undefined) set.dueAt = patch.dueAt;
      if (patch.paid !== undefined) {
        set.paidAt = patch.paid
          ? sql`COALESCE(${payments.paidAt}, ${toEpochSeconds(Temporal.Now.instant())})`
          : null;
      }

      const ours = and(
        eq(payments.id, paymentId),
        eq(payments.budgetItemId, itemId),
        itemInWedding(db, weddingId, itemId),
      );
      const [updated] = yield* dbQuery(() =>
        Object.keys(set).length === 0
          ? db.select().from(payments).where(ours).all()
          : db.update(payments).set(set).where(ours).returning().all(),
      );
      if (!updated) {
        yield* requireItem(weddingId, itemId);
        return yield* Effect.fail(new PaymentNotInItem());
      }
      return toPaymentDto(updated as PaymentRow);
    }).pipe(Effect.withSpan("cire.budget.updatePayment"));
  },

  removePayment(input: {
    weddingId: string;
    itemId: string;
    paymentId: string;
  }): Effect.Effect<void, BudgetItemNotInWedding | PaymentNotInItem, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, itemId, paymentId } = input;
      const [removed] = yield* dbQuery(() =>
        db
          .delete(payments)
          .where(
            and(
              eq(payments.id, paymentId),
              eq(payments.budgetItemId, itemId),
              itemInWedding(db, weddingId, itemId),
            ),
          )
          .returning({ id: payments.id })
          .all(),
      );
      if (!removed) {
        yield* requireItem(weddingId, itemId);
        return yield* Effect.fail(new PaymentNotInItem());
      }
    }).pipe(Effect.withSpan("cire.budget.removePayment"));
  },
};
