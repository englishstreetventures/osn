import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/** One for each OSN account that has opened Musubi AI. */
export const wallets = sqliteTable("wallets", {
  id: text("id").primaryKey(),
  createdAt: integer("created_at").notNull(),
});

/**
 * Something a call can spend: a plan period, a wallet's credits, or a group's
 * included AI. `as_of` is when an included one's state was read, and null on
 * the others.
 */
export const funds = sqliteTable(
  "funds",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ["plan", "credits", "included"] }).notNull(),
    walletId: text("wallet_id").references(() => wallets.id, { onDelete: "cascade" }),
    product: text("product"),
    groupId: text("group_id"),
    amount: integer("amount").notNull(),
    startsAt: integer("starts_at"),
    endsAt: integer("ends_at"),
    free: integer("free", { mode: "boolean" }).notNull(),
    ownerProfile: text("owner_profile"),
    asOf: integer("as_of"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    check("funds_kind_check", sql`${t.kind} IN ('plan', 'credits', 'included')`),
    check("funds_free_check", sql`${t.free} IN (0, 1)`),
    check(
      "funds_holder_check",
      sql`(${t.kind} = 'included' AND ${t.product} IS NOT NULL AND ${t.groupId} IS NOT NULL AND ${t.walletId} IS NULL) OR (${t.kind} <> 'included' AND ${t.product} IS NULL AND ${t.groupId} IS NULL AND ${t.walletId} IS NOT NULL)`,
    ),
    check(
      "funds_dates_check",
      sql`(${t.kind} = 'plan' AND ${t.startsAt} IS NOT NULL AND ${t.endsAt} IS NOT NULL AND ${t.startsAt} < ${t.endsAt}) OR (${t.kind} <> 'plan' AND ${t.startsAt} IS NULL AND ${t.endsAt} IS NULL)`,
    ),
    uniqueIndex("funds_included_idx")
      .on(t.product, t.groupId)
      .where(sql`${t.kind} = 'included'`),
    uniqueIndex("funds_credits_idx")
      .on(t.walletId)
      .where(sql`${t.kind} = 'credits'`),
    index("funds_wallet_idx").on(t.walletId),
    index("funds_owner_idx").on(t.ownerProfile),
  ],
);

/** Each addition to or removal from a plan or credits fund, once for each source. */
export const fundChanges = sqliteTable(
  "fund_changes",
  {
    source: text("source").primaryKey(),
    fundId: text("fund_id")
      .notNull()
      .references(() => funds.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("fund_changes_fund_idx").on(t.fundId)],
);

/** A wallet's approval of a product for one profile, or its loan to a group. */
export const permissions = sqliteTable(
  "permissions",
  {
    id: text("id").primaryKey(),
    walletId: text("wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "cascade" }),
    product: text("product").notNull(),
    loan: integer("loan", { mode: "boolean" }).notNull(),
    profileId: text("profile_id"),
    groupId: text("group_id"),
    monthlyLimit: integer("monthly_limit").notNull(),
    createdAt: integer("created_at").notNull(),
    endedAt: integer("ended_at"),
  },
  (t) => [
    check("permissions_loan_check", sql`${t.loan} IN (0, 1)`),
    check(
      "permissions_live_ids_check",
      sql`${t.endedAt} IS NOT NULL OR (${t.profileId} IS NOT NULL AND (${t.loan} = 0 OR ${t.groupId} IS NOT NULL))`,
    ),
    uniqueIndex("permissions_own_idx")
      .on(t.product, t.profileId)
      .where(sql`${t.loan} = 0 AND ${t.endedAt} IS NULL`),
    uniqueIndex("permissions_loan_idx")
      .on(t.walletId, t.product, t.groupId)
      .where(sql`${t.loan} = 1 AND ${t.endedAt} IS NULL`),
    index("permissions_wallet_idx").on(t.walletId),
    index("permissions_group_idx").on(t.groupId),
    index("permissions_profile_idx").on(t.profileId),
  ],
);

/** The free AI a profile's groups have spent in total. It outlives a deleted group. */
export const freeUse = sqliteTable(
  "free_use",
  {
    product: text("product").notNull(),
    profileId: text("profile_id").notNull(),
    spent: integer("spent").notNull(),
  },
  (t) => [primaryKey({ name: "free_use_pk", columns: [t.product, t.profileId] })],
);

/** What one UTC day's calls cost, all of them and the free ones. `day` is `created_at / 86_400_000`. */
export const daySpend = sqliteTable("day_spend", {
  day: integer("day").primaryKey(),
  spent: integer("spent").notNull(),
  freeSpent: integer("free_spent").notNull(),
});

/**
 * One for each model call. It names a fund and a permission by id alone, since
 * it outlives both. `charged` is what its payer pays, and `counted` what its
 * day's limit keeps for it: the whole hold until it settles.
 */
export const calls = sqliteTable(
  "calls",
  {
    product: text("product").notNull(),
    callId: text("call_id").notNull(),
    attempt: text("attempt").notNull(),
    paidBy: text("paid_by", { enum: ["included", "own", "shared"] }).notNull(),
    feature: text("feature").notNull(),
    model: text("model").notNull(),
    profileId: text("profile_id"),
    groupId: text("group_id"),
    fundId: text("fund_id").notNull(),
    permissionId: text("permission_id"),
    free: integer("free", { mode: "boolean" }).notNull(),
    freeOwner: text("free_owner"),
    held: integer("held").notNull(),
    charged: integer("charged").notNull().default(0),
    counted: integer("counted").notNull().default(0),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    outcome: text("outcome", {
      enum: ["open", "ok", "declined", "unavailable", "expired"],
    }).notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    primaryKey({ name: "calls_pk", columns: [t.product, t.callId] }),
    check("calls_paid_by_check", sql`${t.paidBy} IN ('included', 'own', 'shared')`),
    check("calls_free_check", sql`${t.free} IN (0, 1)`),
    check(
      "calls_outcome_check",
      sql`${t.outcome} IN ('open', 'ok', 'declined', 'unavailable', 'expired')`,
    ),
    index("calls_fund_idx").on(t.fundId, t.createdAt),
    index("calls_permission_idx")
      .on(t.permissionId, t.createdAt)
      .where(sql`${t.permissionId} IS NOT NULL`),
    index("calls_open_idx")
      .on(t.createdAt)
      .where(sql`${t.outcome} = 'open'`),
    index("calls_named_idx")
      .on(t.createdAt)
      .where(
        sql`${t.profileId} IS NOT NULL OR ${t.groupId} IS NOT NULL OR ${t.freeOwner} IS NOT NULL OR ${t.permissionId} IS NOT NULL`,
      ),
    index("calls_group_idx")
      .on(t.groupId)
      .where(sql`${t.groupId} IS NOT NULL`),
    index("calls_profile_idx")
      .on(t.profileId, t.createdAt)
      .where(sql`${t.profileId} IS NOT NULL`),
    index("calls_free_owner_idx")
      .on(t.freeOwner, t.createdAt)
      .where(sql`${t.freeOwner} IS NOT NULL`),
  ],
);
