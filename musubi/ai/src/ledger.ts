import type { Db } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { epochMilliseconds } from "@shared/temporal/now";
import { sql, type SQL } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { decoding, Id, refused, whileOn } from "./answer";
import {
  type AiError,
  type PaidBy,
  type Product,
  type Refused,
  type SettleInput,
  type WhoPaysAnswer,
  type WhoPaysInput,
} from "./contract";
import type { Env, Limits } from "./env";
import { featureOf } from "./features";
import { highestCost, type ModelId } from "./price";
import { batch, query, type StorageFailed } from "./storage";

/** A UTC day, in milliseconds. */
export const DAY_MS = 86_400_000;

const HOLD_MS = 600_000;

interface Payable {
  readonly product: Product;
  readonly profile: string;
  readonly group: string;
  readonly asked: boolean;
  readonly cost: number;
  readonly limits: Limits;
}

/**
 * One hold of `cost`, the most the call may come to, in millionths of a US
 * dollar. `asked` as false tries the group's included AI alone. `attempt` is
 * random and the caller's own, so it can settle a hold whose answer was lost.
 */
export interface HoldInput extends Payable {
  readonly callId: string;
  readonly attempt: string;
  readonly feature: string;
  readonly model: ModelId;
}

/** Who pays for the call now held, or why nobody does. */
export type HoldAnswer = { readonly ok: true; readonly paidBy: PaidBy } | Refused;

interface Asking extends Payable {
  readonly at: number;
}

/** The UTC day that holds `at`, counted from 1970-01-01. */
export const dayOf = (at: number): number => Math.floor(at / DAY_MS);

const monthStartOf = (at: number): number =>
  Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO("UTC").with({ day: 1 }).startOfDay()
    .epochMilliseconds;

// WARNING: keep 'open', loan = 0, loan = 1 and ended_at IS NULL as literals; a bound value misses the partial index.
const spentOver = (which: SQL, at: number): SQL =>
  sql`COALESCE((SELECT SUM(CASE WHEN c.outcome <> 'open' THEN c.charged WHEN c.created_at > ${at - HOLD_MS} THEN c.held ELSE 0 END) FROM calls c WHERE ${which}), 0)`;

/** What the fund `f` of the query around it has paid, and holds for a call that began in the last ten minutes. */
export const spentFromFund = (at: number): SQL => spentOver(sql`c.fund_id = f.id`, at);

/** The same for the permission `p` of the query around it, over the UTC month that holds `at`. */
export const usedThisMonth = (at: number): SQL =>
  spentOver(sql`c.permission_id = p.id AND c.created_at >= ${monthStartOf(at)}`, at);

const underDailyCap = ({ at, cost, limits }: Asking): SQL =>
  sql`COALESCE((SELECT d.spent FROM day_spend d WHERE d.day = ${dayOf(at)}), 0) + ${cost} <= ${limits.dailyCap}`;

const includedFund = ({ product, group }: Asking): SQL =>
  sql`f.kind = 'included' AND f.product = ${product} AND f.group_id = ${group}`;

const ownPermission = ({ product, profile }: Asking): SQL =>
  sql`p.product = ${product} AND p.profile_id = ${profile} AND p.loan = 0 AND p.ended_at IS NULL`;

const loanToGroup = ({ product, group }: Asking): SQL =>
  sql`p.product = ${product} AND p.group_id = ${group} AND p.loan = 1 AND p.ended_at IS NULL`;

const throughPermission = (source: SQL, first: SQL, which: SQL, { at, cost }: Asking): SQL =>
  sql`SELECT ${source}, p.created_at AS granted_at, p.id AS permission_id, CASE f.kind WHEN 'plan' THEN 0 ELSE 1 END AS fund_rank, f.ends_at AS ends_at, f.id AS fund_id, 0 AS free, NULL AS free_owner
    FROM permissions p JOIN funds f ON f.wallet_id = p.wallet_id
    WHERE ${first} AND ${which}
      AND (f.starts_at IS NULL OR f.starts_at <= ${at}) AND (f.ends_at IS NULL OR f.ends_at > ${at})
      AND ${usedThisMonth(at)} + ${cost} <= p.monthly_limit
      AND f.amount - ${spentFromFund(at)} >= ${cost}`;

const throughIncluded = (asking: Asking): SQL => {
  const { at, cost, limits } = asking;
  return sql`SELECT 1 AS source, 'included' AS paid_by, 0 AS granted_at, NULL AS permission_id, 0 AS fund_rank, NULL AS ends_at, f.id AS fund_id, f.free AS free, CASE f.free WHEN 1 THEN f.owner_profile END AS free_owner
    FROM funds f
    WHERE EXISTS (SELECT 1 FROM day) AND ${includedFund(asking)}
      AND f.amount - ${spentFromFund(at)} >= ${cost}
      AND (f.free = 0 OR (f.owner_profile IS NOT NULL
        AND COALESCE((SELECT u.spent FROM free_use u WHERE u.product = f.product AND u.profile_id = f.owner_profile), 0) + ${cost} <= ${limits.freeOwnerCap}
        AND COALESCE((SELECT d.free_spent FROM day_spend d WHERE d.day = ${dayOf(at)}), 0) + ${cost} <= ${limits.freeDailyCap}))`;
};

// WARNING: skip a step only when an earlier one can pay, not when one exists, and keep that test and the day's first in its WHERE; SQLite sums the calls before a later one.
const steps = (asking: Asking): SQL => {
  const included = sql`day AS MATERIALIZED (SELECT 1 WHERE ${underDailyCap(asking)}),
    included AS MATERIALIZED (${throughIncluded(asking)})`;
  if (!asking.asked) return included;
  const own = throughPermission(
    sql`2 AS source, 'own' AS paid_by`,
    sql`EXISTS (SELECT 1 FROM day) AND NOT EXISTS (SELECT 1 FROM included)`,
    ownPermission(asking),
    asking,
  );
  const shared = throughPermission(
    sql`3 AS source, 'shared' AS paid_by`,
    sql`EXISTS (SELECT 1 FROM day) AND NOT EXISTS (SELECT 1 FROM included) AND NOT EXISTS (SELECT 1 FROM own)`,
    loanToGroup(asking),
    asking,
  );
  return sql`${included}, own AS MATERIALIZED (${own}), shared AS MATERIALIZED (${shared})`;
};

const firstToPay = (asking: Asking, columns: SQL): SQL =>
  sql`WITH ${steps(asking)}
    SELECT ${columns} FROM (SELECT * FROM included${asking.asked ? sql` UNION ALL SELECT * FROM own UNION ALL SELECT * FROM shared` : sql``})
    ORDER BY source, granted_at, permission_id, fund_rank, ends_at, fund_id LIMIT 1`;

const anySource = (asking: Asking): SQL => {
  const included = sql`EXISTS (SELECT 1 FROM funds f WHERE ${includedFund(asking)})`;
  if (!asking.asked) return included;
  return sql`${included} OR EXISTS (SELECT 1 FROM permissions p WHERE ${ownPermission(asking)}) OR EXISTS (SELECT 1 FROM permissions p WHERE ${loanToGroup(asking)})`;
};

const refusalOf = (
  db: Db,
  asking: Asking,
  callId: string | null,
): Effect.Effect<Refused, StorageFailed> =>
  Effect.gen(function* () {
    const [named] = yield* query<{ error: AiError }>(
      db,
      sql`SELECT CASE
        WHEN EXISTS (SELECT 1 FROM calls c WHERE c.product = ${asking.product} AND c.call_id = ${callId}) THEN 'duplicate'
        WHEN NOT (${underDailyCap(asking)}) THEN 'ai_off'
        WHEN NOT (${anySource(asking)}) THEN 'no_payer'
        ELSE 'limit_reached' END AS error`,
    );
    const error = named?.error ?? "limit_reached";
    if (error === "ai_off") yield* Effect.logError("musubi_ai: the day's spending cap is reached");
    return refused(error);
  });

const holdStatements = (input: HoldInput, asking: Asking): readonly SQL[] => {
  const mine = sql`c.product = ${input.product} AND c.call_id = ${input.callId} AND c.attempt = ${input.attempt}`;
  const held = sql`${input.product}, ${input.callId}, ${input.attempt}, paid_by, ${input.feature}, ${input.model}, ${input.profile}, ${input.group}, fund_id, permission_id, free, free_owner, ${input.cost}, 0, ${input.cost}, 'open', ${asking.at}`;
  return [
    sql`INSERT INTO calls (product, call_id, attempt, paid_by, feature, model, profile_id, group_id, fund_id, permission_id, free, free_owner, held, charged, counted, outcome, created_at)
      ${firstToPay(asking, held)}
      ON CONFLICT DO NOTHING RETURNING paid_by`,
    sql`INSERT INTO day_spend (day, spent, free_spent)
      SELECT ${dayOf(asking.at)}, c.held, c.held * c.free FROM calls c WHERE ${mine}
      ON CONFLICT (day) DO UPDATE SET spent = day_spend.spent + excluded.spent, free_spent = day_spend.free_spent + excluded.free_spent`,
    sql`INSERT INTO free_use (product, profile_id, spent)
      SELECT c.product, c.free_owner, c.held FROM calls c WHERE ${mine} AND c.free = 1
      ON CONFLICT (product, profile_id) DO UPDATE SET spent = free_use.spent + excluded.spent`,
  ];
};

// WARNING: never retry a hold; one that threw may have been written, and a second would count it twice.
/**
 * Picks who pays for a call and holds its highest cost against them, the day's
 * and the free limits, all in one batch. When it fails the hold may still have
 * been written: settle the same `attempt` with 0 and 0.
 */
export const hold = (db: Db, input: HoldInput): Effect.Effect<HoldAnswer, StorageFailed> =>
  Effect.gen(function* () {
    const asking = { ...input, at: epochMilliseconds() };
    const [taken] = yield* batch<[{ paid_by: PaidBy }, never, never]>(
      db,
      holdStatements(input, asking),
    );
    const [payer] = taken;
    const answer: HoldAnswer =
      payer === undefined
        ? yield* refusalOf(db, asking, input.callId)
        : { ok: true, paidBy: payer.paid_by };
    yield* Effect.annotateCurrentSpan({ outcome: answer.ok ? "open" : answer.error });
    return answer;
  }).pipe(
    Effect.withSpan("musubi_ai.hold", {
      attributes: { product: input.product, feature: input.feature, model: input.model },
    }),
  );

// WARNING: keep the day's length inline; a bound one divides to a fraction, and no day matches.
const settleStatements = (input: SettleInput): readonly SQL[] => {
  const { product, callId, attempt, charged, counted, usage, outcome } = input;
  const mine = sql`calls.product = ${product} AND calls.call_id = ${callId} AND calls.attempt = ${attempt}`;
  return [
    sql`UPDATE day_spend SET spent = day_spend.spent + ${counted} - calls.held, free_spent = day_spend.free_spent + (${counted} - calls.held) * calls.free
      FROM calls WHERE ${mine} AND calls.outcome = 'open' AND day_spend.day = calls.created_at / ${sql.raw(String(DAY_MS))}`,
    sql`UPDATE free_use SET spent = free_use.spent + ${counted} - calls.held
      FROM calls WHERE ${mine} AND calls.outcome = 'open' AND calls.free = 1 AND free_use.product = calls.product AND free_use.profile_id = calls.free_owner`,
    sql`UPDATE calls SET charged = ${charged}, counted = ${counted}, input_tokens = ${usage?.inputTokens ?? null}, output_tokens = ${usage?.outputTokens ?? null}, outcome = ${outcome}
      WHERE ${mine} AND calls.outcome = 'open'`,
    sql`SELECT calls.outcome, calls.charged, calls.counted FROM calls WHERE ${mine}`,
  ];
};

/**
 * What a settle came to: the row holds it, no row was open for it, or the
 * database failed twice.
 */
export type Settled = "settled" | "not_open" | "given_up";

/**
 * Ends one hold: charges the payer and corrects the kept totals, only while
 * that attempt's row is open. A batch that throws is sent once more, since a
 * second one changes nothing, and then given up and logged with its cost. A
 * row that already holds this same settlement is `settled`, so one whose
 * answer alone was lost is not taken for a lost charge.
 */
export const settle = (db: Db, input: SettleInput): Effect.Effect<Settled> =>
  batch<[never, never, never, Pick<SettleInput, "charged" | "counted"> & { outcome: string }]>(
    db,
    settleStatements(input),
  ).pipe(
    Effect.retry({ times: 1 }),
    Effect.map(([, , , [row]]) =>
      row?.outcome === input.outcome &&
      row.charged === input.charged &&
      row.counted === input.counted
        ? ("settled" as const)
        : ("not_open" as const),
    ),
    Effect.catchTag("StorageFailed", ({ code }) =>
      Effect.logError("musubi_ai: a settle was given up, and its cost may not be charged").pipe(
        Effect.annotateLogs({
          outcome: input.outcome,
          charged: input.charged,
          counted: input.counted,
          code,
        }),
        Effect.as("given_up" as const),
      ),
    ),
    Effect.withSpan("musubi_ai.settle", {
      attributes: { product: input.product, outcome: input.outcome },
    }),
  );

const WhoPays = Schema.Struct({
  profile: Id,
  group: Id,
  feature: Schema.String,
  asked: Schema.Boolean,
}) satisfies Schema.Codec<WhoPaysInput>;

/** Who would pay for `feature`'s largest input now. It holds nothing. */
export const whoPays = (
  env: Env,
  db: Db,
  product: Product,
  input: WhoPaysInput,
): Effect.Effect<WhoPaysAnswer, StorageFailed> =>
  whileOn(env, ({ limits }) =>
    decoding(WhoPays, input, ({ feature: name, ...who }) =>
      Effect.gen(function* () {
        const feature = featureOf(env, product, name);
        if (feature === null) return refused("bad_request");
        yield* Effect.annotateCurrentSpan({ feature: name, model: feature.model });
        const cost = highestCost(feature.model, feature.maxInputBytes, feature.maxOutputTokens);
        const asking = { ...who, product, cost, limits, at: epochMilliseconds() };
        const [payer] = yield* query<{ paid_by: PaidBy }>(db, firstToPay(asking, sql`paid_by`));
        return payer === undefined
          ? yield* refusalOf(db, asking, null)
          : ({ ok: true, paidBy: payer.paid_by } as const);
      }),
    ),
  );
