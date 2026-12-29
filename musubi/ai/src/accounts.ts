import { jsonEachIn, type Db } from "@shared/db-utils";
import { epochMilliseconds } from "@shared/temporal/now";
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { Effect, Schema } from "effect";

import { answering, decoding, Id, refused, WholeNumber } from "./answer";
import {
  PRODUCTS,
  type AddFundsInput,
  type ApproveInput,
  type CallUsage,
  type ChangeLimitInput,
  type Done,
  type EndAccessInput,
  type EndPermissionInput,
  type ForgetInput,
  type FundsAnswer,
  type FundUsage,
  type HealthAnswer,
  type LendInput,
  type PermissionAnswer,
  type PermissionUsage,
  type Product,
  type RemoveFundsInput,
  type SetIncludedInput,
  type UsageAnswer,
  type WalletInput,
} from "./contract";
import { calls, freeUse, funds, permissions, wallets } from "./db/schema";
import { configOf, type Env } from "./env";
import { DAY_MS, spentFromFund, usedThisMonth } from "./ledger";
import { batch, change, query, type StorageFailed } from "./storage";

const EXPIRES_AFTER_MS = 3_600_000;

const IDS_KEPT_MS = 90 * DAY_MS;

const CLEARED_AT_ONCE = 500;

const CLEARS_IN_A_RUN = 5;

const BETWEEN_CLEARS_MS = 75;

const LAST_CALLS = 100;

const AHEAD_AT_MOST_MS = 60_000;

const NAMED_AT_ONCE = 200;

const OK = { ok: true } as const;

type Answered<A> = Effect.Effect<A, StorageFailed>;

const Change = Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0));

const SetIncluded = Schema.Struct({
  group: Id,
  amount: WholeNumber,
  owner: Id,
  free: Schema.Boolean,
  asOf: Schema.optionalKey(WholeNumber),
}) satisfies Schema.Codec<SetIncludedInput>;

const Ids = Schema.Array(Id).check(Schema.isMaxLength(NAMED_AT_ONCE));

const EndAccess = Schema.Struct({
  loans: Schema.Array(Schema.Struct({ group: Id, profile: Id })).check(
    Schema.isMaxLength(NAMED_AT_ONCE),
  ),
  groups: Ids,
}).check(
  Schema.makeFilter(({ loans, groups }) =>
    loans.length + groups.length > 0 ? undefined : "a call names at least one loan or group",
  ),
) satisfies Schema.Codec<EndAccessInput>;

const Wallet = Schema.Struct({ wallet: Id }) satisfies Schema.Codec<WalletInput>;

const Approve = Schema.Struct({
  wallet: Id,
  product: Schema.Literals(PRODUCTS),
  profile: Id,
  monthlyLimit: WholeNumber,
}) satisfies Schema.Codec<ApproveInput>;

const Lend = Schema.Struct({
  ...Approve.fields,
  group: Id,
}) satisfies Schema.Codec<LendInput>;

const ChangeLimit = Schema.Struct({
  wallet: Id,
  permission: Id,
  monthlyLimit: WholeNumber,
}) satisfies Schema.Codec<ChangeLimitInput>;

const EndPermission = Schema.Struct({
  wallet: Id,
  permission: Id,
}) satisfies Schema.Codec<EndPermissionInput>;

const Forget = Schema.Struct({ wallets: Ids, profiles: Ids }).check(
  Schema.makeFilter((gone) =>
    gone.wallets.length + gone.profiles.length > 0 ? undefined : "a forget names at least one id",
  ),
) satisfies Schema.Codec<ForgetInput>;

const Credits = Schema.Struct({
  wallet: Id,
  kind: Schema.Literal("credits"),
  amount: Change,
  source: Id,
  startsAt: Schema.Null,
  endsAt: Schema.Null,
});

const PlanPeriod = Schema.Struct({
  wallet: Id,
  kind: Schema.Literal("plan"),
  amount: Change,
  source: Id,
  startsAt: WholeNumber,
  endsAt: WholeNumber,
}).check(
  Schema.makeFilter(({ startsAt, endsAt }) =>
    startsAt < endsAt ? undefined : "a plan period ends after it starts",
  ),
);

/** What {@link addFunds} takes, checked. */
export const FundsAddition = Schema.Union([
  Credits,
  PlanPeriod,
]) satisfies Schema.Codec<AddFundsInput>;

const RemoveFunds = Schema.Struct({
  fund: Id,
  amount: Change,
  source: Id,
}) satisfies Schema.Codec<RemoveFundsInput>;

const write = (db: Db, statements: readonly SQLWrapper[]): Answered<Done> =>
  batch(db, statements).pipe(Effect.as(OK));

/**
 * Sets a group's included AI: its whole amount, whose free AI it counts as, and
 * whether it is free. A state read before the one the fund holds changes
 * nothing, and a time over a minute ahead of this Worker's is refused.
 */
export const setIncluded = (db: Db, product: Product, input: SetIncludedInput): Answered<Done> =>
  decoding(SetIncluded, input, ({ group, amount, owner, free, asOf }): Answered<Done> => {
    const at = epochMilliseconds();
    if (asOf !== undefined && asOf > at + AHEAD_AT_MOST_MS) {
      return Effect.succeed(refused("bad_request"));
    }
    const laterTime = sql`MAX(COALESCE(funds.as_of, 0), excluded.as_of)`;
    const readLast = sql`excluded.as_of >= COALESCE(funds.as_of, 0)`;
    const differs = sql`(funds.amount, funds.free, funds.owner_profile) IS NOT (excluded.amount, excluded.free, excluded.owner_profile)`;
    return write(db, [
      db
        .insert(funds)
        .values({
          id: crypto.randomUUID(),
          kind: "included",
          product,
          groupId: group,
          amount,
          free,
          ownerProfile: owner,
          asOf: asOf ?? at,
          createdAt: at,
        })
        .onConflictDoUpdate({
          target: [funds.product, funds.groupId],
          targetWhere: sql`kind = 'included'`,
          set: { amount, free, ownerProfile: owner, asOf: laterTime },
          setWhere: asOf === undefined ? differs : readLast,
        }),
    ]);
  });

/**
 * Ends each loan named, and forgets each deleted group: its included AI goes,
 * the loans to it end, and its id is cleared everywhere. All in one batch, on
 * the product's own rows alone.
 */
export const endAccess = (db: Db, product: Product, input: EndAccessInput): Answered<Done> =>
  decoding(EndAccess, input, ({ loans, groups }) => {
    const at = epochMilliseconds();
    const gone = jsonEachIn(groups);
    const pairs = JSON.stringify(loans.map(({ group, profile }) => [group, profile]));
    const loansToGone = and(eq(permissions.product, product), inArray(permissions.groupId, gone));
    // WARNING: keep the `+` on the product of `calls`; without it SQLite finds them by product and reads every call of it.
    return write(db, [
      db
        .update(permissions)
        .set({ endedAt: at })
        .where(
          and(
            eq(permissions.product, product),
            sql`(${permissions.groupId}, ${permissions.profileId}) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(${pairs}))`,
            sql`${permissions.loan} = 1`,
            isNull(permissions.endedAt),
          ),
        ),
      db
        .delete(funds)
        .where(
          and(
            sql`${funds.kind} = 'included'`,
            eq(funds.product, product),
            inArray(funds.groupId, gone),
          ),
        ),
      db
        .update(permissions)
        .set({ endedAt: at })
        .where(and(loansToGone, isNull(permissions.endedAt))),
      db.update(permissions).set({ profileId: null, groupId: null }).where(loansToGone),
      db
        .update(calls)
        .set({ groupId: null })
        .where(and(sql`+${calls.product} = ${product}`, inArray(calls.groupId, gone))),
    ]);
  });

/** Opens a wallet. Repeating it changes nothing. */
export const openWallet = (db: Db, input: WalletInput): Answered<Done> =>
  decoding(Wallet, input, ({ wallet }) =>
    write(db, [
      db
        .insert(wallets)
        .values({ id: wallet, createdAt: epochMilliseconds() })
        .onConflictDoNothing(),
    ]),
  );

const permit = (
  db: Db,
  { wallet, product, profile, monthlyLimit }: ApproveInput,
  group: string | null,
): Answered<PermissionAnswer> => {
  const live: SQL =
    group === null
      ? sql`(product, profile_id) WHERE loan = 0 AND ended_at IS NULL`
      : sql`(wallet_id, product, group_id) WHERE loan = 1 AND ended_at IS NULL`;
  return query<{ id: string }>(
    db,
    sql`INSERT INTO permissions (id, wallet_id, product, loan, profile_id, group_id, monthly_limit, created_at)
      SELECT ${crypto.randomUUID()}, w.id, ${product}, ${group === null ? 0 : 1}, ${profile}, ${group}, ${monthlyLimit}, ${epochMilliseconds()}
      FROM wallets w WHERE w.id = ${wallet}
      ON CONFLICT ${live} DO UPDATE SET monthly_limit = excluded.monthly_limit
        WHERE permissions.wallet_id = excluded.wallet_id AND permissions.profile_id = excluded.profile_id
      RETURNING id`,
  ).pipe(
    Effect.map(([held]) =>
      held === undefined ? refused("bad_request") : ({ ok: true, permission: held.id } as const),
    ),
  );
};

/**
 * Starts an approval: lets a product spend the wallet's AI for one profile. One
 * already live keeps its id and takes this limit. Refused when another wallet
 * holds the profile.
 */
export const approve = (db: Db, input: ApproveInput): Answered<PermissionAnswer> =>
  decoding(Approve, input, (approval) => permit(db, approval, null));

/**
 * Starts a loan of the wallet's AI to a group. One already live keeps its id and
 * takes this limit. Refused when another of the wallet's profiles lends to the
 * group.
 */
export const lend = (db: Db, input: LendInput): Answered<PermissionAnswer> =>
  decoding(Lend, input, ({ group, ...approval }) => permit(db, approval, group));

/** Changes the limit of one of the wallet's live permissions, and refuses any other, so it starts none. */
export const changeLimit = (db: Db, input: ChangeLimitInput): Answered<Done> =>
  decoding(ChangeLimit, input, ({ wallet, permission, monthlyLimit }) =>
    change(
      db,
      db
        .update(permissions)
        .set({ monthlyLimit })
        .where(
          and(
            eq(permissions.id, permission),
            eq(permissions.walletId, wallet),
            isNull(permissions.endedAt),
          ),
        ),
    ).pipe(Effect.map((changed) => (changed === 0 ? refused("bad_request") : OK))),
  );

/** Ends one of the wallet's permissions. One that has ended keeps its date. */
export const endPermission = (db: Db, input: EndPermissionInput): Answered<Done> =>
  decoding(EndPermission, input, ({ wallet, permission }) => {
    const its = and(eq(permissions.id, permission), eq(permissions.walletId, wallet));
    return batch<[never, { id: string }]>(db, [
      db
        .update(permissions)
        .set({ endedAt: epochMilliseconds() })
        .where(and(its, isNull(permissions.endedAt))),
      db.select({ id: permissions.id }).from(permissions).where(its),
    ]).pipe(Effect.map(([, found]) => (found.length === 0 ? refused("bad_request") : OK)));
  });

/** A row of {@link permissionsOf}. */
export type PermissionRow = Omit<PermissionUsage, "loan"> & { readonly loan: 0 | 1 };

/** Every permission of a wallet, live or ended, with what it has paid and holds in the UTC month of `at`. */
export const permissionsOf = (wallet: string | null, at: number): SQL =>
  sql`SELECT p.id, p.product, p.loan, p.profile_id AS "profile", p.group_id AS "group", p.monthly_limit AS "monthlyLimit", ${usedThisMonth(at)} AS "used", p.ended_at AS "endedAt"
    FROM permissions p WHERE p.wallet_id = ${wallet} ORDER BY p.created_at, p.rowid`;

/** The permissions a caller is answered, from the rows of {@link permissionsOf}. */
export const permissionUses = (rows: readonly PermissionRow[]): readonly PermissionUsage[] =>
  rows.map((row) => ({ ...row, loan: row.loan === 1 }));

/** What a wallet holds: its funds with what is left, its permissions with this month's use, its last 100 calls. */
export const usage = (db: Db, input: WalletInput): Answered<UsageAnswer> =>
  decoding(Wallet, input, ({ wallet }) => {
    const at = epochMilliseconds();
    return batch<[{ id: string }, FundUsage, PermissionRow, CallUsage]>(db, [
      db.select({ id: wallets.id }).from(wallets).where(eq(wallets.id, wallet)),
      sql`SELECT f.id, f.kind, f.amount - ${spentFromFund(at)} AS "left", f.starts_at AS "startsAt", f.ends_at AS "endsAt"
        FROM funds f WHERE f.wallet_id = ${wallet} ORDER BY f.created_at, f.rowid`,
      permissionsOf(wallet, at),
      sql`SELECT c.permission_id AS "permission", c.profile_id AS "profile", c.charged, c.created_at AS "at"
        FROM calls c WHERE c.fund_id IN (SELECT f.id FROM funds f WHERE f.wallet_id = ${wallet})
        ORDER BY c.created_at DESC, c.rowid DESC LIMIT ${LAST_CALLS}`,
    ]).pipe(
      Effect.map(([opened, held, permitted, made]) =>
        opened.length === 0
          ? refused("bad_request")
          : ({
              ok: true,
              funds: held,
              permissions: permissionUses(permitted),
              calls: made,
            } as const),
      ),
    );
  });

/**
 * Forgets deleted accounts and profiles, all of them in one batch. A wallet
 * goes with its funds, their changes and its permissions. A profile's
 * permissions end, its free use goes, and its id is cleared everywhere.
 */
export const forget = (db: Db, input: ForgetInput): Answered<Done> =>
  decoding(Forget, input, ({ wallets: closed, profiles }) => {
    const gone = jsonEachIn(profiles);
    return write(db, [
      db.delete(wallets).where(inArray(wallets.id, jsonEachIn(closed))),
      db
        .update(permissions)
        .set({ endedAt: epochMilliseconds() })
        .where(and(inArray(permissions.profileId, gone), isNull(permissions.endedAt))),
      db
        .update(permissions)
        .set({ profileId: null, groupId: null })
        .where(inArray(permissions.profileId, gone)),
      db.update(funds).set({ ownerProfile: null }).where(inArray(funds.ownerProfile, gone)),
      db.update(calls).set({ profileId: null }).where(inArray(calls.profileId, gone)),
      db.update(calls).set({ freeOwner: null }).where(inArray(calls.freeOwner, gone)),
      ...PRODUCTS.map((product) =>
        db
          .delete(freeUse)
          .where(and(eq(freeUse.product, product), inArray(freeUse.profileId, gone))),
      ),
    ]);
  });

// WARNING: never clear an open call's ids; its settle and its expiry both find the free limit to give back to by `free_owner`.
const clearOldIds = (db: Db, before: number): Answered<number> =>
  change(
    db,
    db
      .update(calls)
      .set({ profileId: null, groupId: null, freeOwner: null, permissionId: null })
      .where(
        inArray(
          sql`rowid`,
          db
            .select({ rowid: sql<number>`rowid`.mapWith(Number) })
            .from(calls)
            .where(
              and(
                lt(calls.createdAt, before),
                sql`${calls.outcome} <> 'open'`,
                or(
                  isNotNull(calls.profileId),
                  isNotNull(calls.groupId),
                  isNotNull(calls.freeOwner),
                  isNotNull(calls.permissionId),
                ),
              ),
            )
            .limit(CLEARED_AT_ONCE),
        ),
      ),
  );

/**
 * Expires each call still open after an hour, giving a free one's hold back to
 * its owner's limit, both in one batch. Then clears the ids of the calls over
 * 90 days old but their fund's, which the balance is summed from: 500 at a
 * time, 2,500 in a run, and the rest in the next. A failure undoes nothing
 * before it.
 */
export const tidy = (db: Db): Answered<Done> =>
  Effect.gen(function* () {
    const at = epochMilliseconds();
    const overAnHour = at - EXPIRES_AFTER_MS;
    yield* batch(db, [
      sql`UPDATE free_use SET spent = free_use.spent - due.held
        FROM (SELECT c.product, c.free_owner, SUM(c.held) AS held FROM calls c
          WHERE c.outcome = 'open' AND c.created_at < ${overAnHour} AND c.free = 1
          GROUP BY c.product, c.free_owner) AS due
        WHERE free_use.product = due.product AND free_use.profile_id = due.free_owner`,
      db
        .update(calls)
        .set({ outcome: "expired" })
        .where(and(sql`${calls.outcome} = 'open'`, lt(calls.createdAt, overAnHour))),
    ]);
    let cleared = 0;
    for (let clear = 0; clear < CLEARS_IN_A_RUN; clear++) {
      if (clear > 0) yield* Effect.sleep(BETWEEN_CLEARS_MS);
      const changed = yield* clearOldIds(db, at - IDS_KEPT_MS);
      cleared += changed;
      if (changed < CLEARED_AT_ONCE) return OK;
    }
    yield* Effect.logWarning("musubi_ai: tidy left old calls for its next run").pipe(
      Effect.annotateLogs({ cleared }),
    );
    return OK;
  });

/** Whether AI is on and has a key, after one read of the database. */
export const health = (env: Env, db: Db): Answered<HealthAnswer> =>
  Effect.suspend(() => {
    const { on, keyed } = configOf(env);
    return query(db, db.select({ id: wallets.id }).from(wallets).limit(1)).pipe(
      Effect.as({ ok: true, on, keyed } as const),
    );
  });

const resum = (source: string): SQL =>
  sql`UPDATE funds SET amount = (SELECT SUM(x.amount) FROM fund_changes x WHERE x.fund_id = funds.id)
    WHERE id = (SELECT s.fund_id FROM fund_changes s WHERE s.source = ${source}) AND kind <> 'included'`;

type Changed = { readonly fund: string };

const fundOf = ([changed]: readonly Changed[]): FundsAnswer =>
  changed === undefined ? refused("bad_request") : { ok: true, fund: changed.fund };

/**
 * The four statements that add funds, for one batch. `id` is the fund's if the
 * addition makes one, and `at` when. The last one's row is `{ fund }`, and it
 * has none when the addition is refused.
 */
export const addFundsStatements = (
  { wallet, kind, amount, source, startsAt, endsAt }: AddFundsInput,
  { id, at }: { readonly id: string; readonly at: number },
): readonly [SQL, SQL, SQL, SQL] => {
  const its =
    kind === "plan" ? sql`f.id = ${id}` : sql`f.wallet_id = ${wallet} AND f.kind = 'credits'`;
  return [
    sql`INSERT INTO funds (id, kind, wallet_id, amount, starts_at, ends_at, free, created_at)
      SELECT ${id}, ${kind}, w.id, 0, ${startsAt}, ${endsAt}, 0, ${at} FROM wallets w
      WHERE w.id = ${wallet} AND NOT EXISTS (SELECT 1 FROM fund_changes s WHERE s.source = ${source})
      ON CONFLICT DO NOTHING`,
    sql`INSERT INTO fund_changes (source, fund_id, amount, created_at)
      SELECT ${source}, f.id, ${amount}, ${at} FROM funds f WHERE ${its} ON CONFLICT DO NOTHING`,
    resum(source),
    sql`SELECT f.id AS fund FROM funds f JOIN fund_changes s ON s.fund_id = f.id
      WHERE s.source = ${source} AND s.amount = ${amount} AND f.wallet_id = ${wallet} AND f.kind = ${kind}
        AND f.starts_at IS ${startsAt} AND f.ends_at IS ${endsAt}`,
  ];
};

/** A random id for a fund not made yet. */
export const newFundId = (kind: AddFundsInput["kind"]): string => `${kind}_${crypto.randomUUID()}`;

/**
 * Adds a plan period or credits to a wallet, once for each `source`. On
 * neither entrypoint. Refused for a wallet that is not open, and for a
 * `source` already used for anything but this same addition, dates included.
 */
export const addFunds = (db: Db, input: AddFundsInput): Effect.Effect<FundsAnswer> =>
  answering(
    "addFunds",
    decoding(FundsAddition, input, (addition) =>
      Effect.suspend(() =>
        batch<[never, never, never, Changed]>(
          db,
          addFundsStatements(addition, { id: newFundId(addition.kind), at: epochMilliseconds() }),
        ),
      ).pipe(Effect.map(([, , , changed]) => fundOf(changed))),
    ),
  );

/**
 * Takes money back from a plan or credits fund, once for each `source`, below
 * zero when more is taken than is left. On neither entrypoint. Refused for an
 * included fund, and for a `source` already used for anything but this same removal.
 */
export const removeFunds = (db: Db, input: RemoveFundsInput): Effect.Effect<FundsAnswer> =>
  answering(
    "removeFunds",
    decoding(RemoveFunds, input, ({ fund, amount, source }) =>
      batch<[never, never, Changed]>(db, [
        sql`INSERT INTO fund_changes (source, fund_id, amount, created_at)
          SELECT ${source}, f.id, ${-amount}, ${epochMilliseconds()} FROM funds f
          WHERE f.id = ${fund} AND f.kind <> 'included' ON CONFLICT DO NOTHING`,
        resum(source),
        sql`SELECT s.fund_id AS fund FROM fund_changes s
          WHERE s.source = ${source} AND s.fund_id = ${fund} AND s.amount = ${-amount}`,
      ]).pipe(Effect.map(([, , changed]) => fundOf(changed))),
    ),
  );
