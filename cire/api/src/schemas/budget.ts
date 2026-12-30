import { Effect, Schema } from "effect";

import { BUDGET_EXTRA_KEYS } from "../lib/budget-extras";
import { SERVICE_CATEGORIES } from "../lib/service-categories";
import type { ServiceCategory } from "../lib/service-categories";

const MAX_NAME_CHARS = 200;
const MAX_LABEL_CHARS = 80;
const MAX_NOTES_CHARS = 2000;
const MAX_MINOR = 9_000_000_000_000;

const categoryKeys = SERVICE_CATEGORIES.map((c) => c.key) as [
  ServiceCategory,
  ...ServiceCategory[],
];
const CategorySchema = Schema.Literals(categoryKeys);

const Name = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_NAME_CHARS));
const Label = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_LABEL_CHARS));
const Notes = Schema.String.check(Schema.isMaxLength(MAX_NOTES_CHARS));
const DueAt = Schema.String.check(Schema.isMaxLength(32));
const Minor = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_MINOR),
);

const UnitPrice = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: 100_000_000_000 }),
);
const EventId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
const EventIds = Schema.Array(EventId).check(Schema.isMinLength(1), Schema.isMaxLength(50));

const PerHead = Schema.Struct({
  unitPriceMinor: UnitPrice,
  eventIds: Schema.optional(Schema.NullOr(EventIds)),
});
type PerHeadBody = Schema.Schema.Type<typeof PerHead>;

const noEstimateWithPerHead = Schema.makeFilter(
  (body: { perHead?: PerHeadBody | null; estimateMinor?: number | null }) =>
    body.perHead != null && body.estimateMinor != null
      ? "A per-head line has no fixed estimate"
      : undefined,
);

export const CreateBudgetItemBody = Schema.Struct({
  category: CategorySchema,
  name: Name,
  estimateMinor: Schema.NullOr(Minor).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  quotedMinor: Schema.NullOr(Minor).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  actualMinor: Schema.NullOr(Minor).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  notes: Schema.NullOr(Notes).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  perHead: Schema.NullOr(PerHead).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
}).check(noEstimateWithPerHead);
export type CreateBudgetItemBody = Schema.Schema.Type<typeof CreateBudgetItemBody>;

export const UpdateBudgetItemBody = Schema.Struct({
  category: Schema.optional(CategorySchema),
  name: Schema.optional(Name),
  estimateMinor: Schema.optional(Schema.NullOr(Minor)),
  quotedMinor: Schema.optional(Schema.NullOr(Minor)),
  actualMinor: Schema.optional(Schema.NullOr(Minor)),
  notes: Schema.optional(Schema.NullOr(Notes)),
  perHead: Schema.optional(Schema.NullOr(PerHead)),
}).check(noEstimateWithPerHead);
export type UpdateBudgetItemBody = Schema.Schema.Type<typeof UpdateBudgetItemBody>;

const VendorId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
/** The vendor a line is to be with, `null` for nobody, and the one the caller saw it with. */
export const LinkVendorBody = Schema.Struct({
  vendorId: Schema.NullOr(VendorId),
  from: Schema.NullOr(VendorId),
});
export type LinkVendorBody = Schema.Schema.Type<typeof LinkVendorBody>;

/** A vendor's line: their first with no name, a further one with its own. */
export const AddVendorLineBody = Schema.Struct({ name: Schema.optional(Name) });
export type AddVendorLineBody = Schema.Schema.Type<typeof AddVendorLineBody>;

/** The often-missed costs to add, each a key on the list. */
export const AddBudgetExtrasBody = Schema.Struct({
  keys: Schema.Array(Schema.Literals(BUDGET_EXTRA_KEYS)).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(50),
  ),
});
export type AddBudgetExtrasBody = Schema.Schema.Type<typeof AddBudgetExtrasBody>;

export const CreatePaymentBody = Schema.Struct({
  label: Label,
  amountMinor: Minor,
  dueAt: Schema.NullOr(DueAt).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
});
export type CreatePaymentBody = Schema.Schema.Type<typeof CreatePaymentBody>;

export const UpdatePaymentBody = Schema.Struct({
  label: Schema.optional(Label),
  amountMinor: Schema.optional(Minor),
  dueAt: Schema.optional(Schema.NullOr(DueAt)),
  paid: Schema.optional(Schema.Boolean),
});
export type UpdatePaymentBody = Schema.Schema.Type<typeof UpdatePaymentBody>;

const BudgetTotal = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: 100_000_000_000 }),
);
export const SetBudgetTotalBody = Schema.Struct({
  budgetTotalMinor: Schema.NullOr(BudgetTotal),
});
export type SetBudgetTotalBody = Schema.Schema.Type<typeof SetBudgetTotalBody>;
