import { jsonEachIn, type Db } from "@shared/db-utils";
import { epochMilliseconds } from "@shared/temporal/now";
import { sql, type SQL } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { permissionsOf, permissionUses, type PermissionRow } from "./accounts";
import { decoding, Id, WholeNumber } from "./answer";
import {
  PRODUCTS,
  type ExportedCall,
  type ExportedChange,
  type ExportedFreeUse,
  type ExportedFund,
  type ExportRowsAnswer,
  type ExportRowsInput,
  type PaidBy,
} from "./contract";
import { dayOf } from "./ledger";
import { batch, type StorageFailed } from "./storage";

const PROFILES_AT_MOST = 100;

const CALLS_A_PAGE = 2_000;

const START = { at: 0, row: 0 };

const ExportRows = Schema.Struct({
  wallet: Schema.NullOr(Id),
  profiles: Schema.Array(Id).check(Schema.isMinLength(1), Schema.isMaxLength(PROFILES_AT_MOST)),
  after: Schema.NullOr(Schema.Struct({ at: WholeNumber, row: WholeNumber })),
}) satisfies Schema.Codec<ExportRowsInput>;

interface CallRow {
  readonly row: number;
  readonly at: number;
  readonly profile: string | null;
  readonly group: string | null;
  readonly paidBy: PaidBy;
  readonly lent: 0 | 1;
  readonly feature: string;
  readonly model: string;
  readonly charged: number;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly outcome: string;
}

const fundsOf = (wallet: string | null): SQL =>
  sql`(SELECT f.id FROM funds f WHERE f.wallet_id = ${wallet})`;

// WARNING: keep rowid in the columns; the UNION drops a call that matches twice by its whole row, and would drop two calls that differ in nothing else.
const callsAfter = ({ wallet, profiles, after }: ExportRowsInput): SQL => {
  const { at, row } = after ?? START;
  const its = fundsOf(wallet);
  const theirs = jsonEachIn(profiles);
  const first = sql`ORDER BY "at", "row" LIMIT ${CALLS_A_PAGE + 1}`;
  const matching = (which: SQL): SQL =>
    sql`SELECT * FROM (SELECT c.rowid AS "row", c.created_at AS "at", c.profile_id AS "profile", c.group_id AS "group", c.paid_by AS "paidBy", c.paid_by = 'shared' AND c.fund_id NOT IN ${its} AS "lent", c.feature, c.model, c.charged, c.input_tokens AS "inputTokens", c.output_tokens AS "outputTokens", c.outcome
      FROM calls c WHERE ${which} AND (c.created_at, c.rowid) > (${at}, ${row}) ${first})`;
  return sql`${matching(sql`c.profile_id IN ${theirs}`)}
    UNION ${matching(sql`c.free_owner IN ${theirs}`)}
    UNION ${matching(sql`c.fund_id IN ${its}`)}
    ${first}`;
};

const FUND = sql`SELECT f.rowid AS place, f.kind, f.group_id AS "group", f.amount, f.starts_at AS "startsAt", f.ends_at AS "endsAt", f.created_at AS "createdAt" FROM funds f`;

const allButCalls = ({ wallet, profiles }: ExportRowsInput): readonly SQL[] => [
  sql`SELECT held.kind, held."group", held.amount, held."startsAt", held."endsAt", held."createdAt"
    FROM (${FUND} WHERE f.wallet_id = ${wallet}
      UNION ALL ${FUND} WHERE f.kind = 'included' AND f.owner_profile IN ${jsonEachIn(profiles)}) held
    ORDER BY held."createdAt", held.place`,
  sql`SELECT s.source, s.amount, s.created_at AS "createdAt"
    FROM fund_changes s WHERE s.fund_id IN ${fundsOf(wallet)} ORDER BY s.created_at, s.rowid`,
  permissionsOf(wallet, epochMilliseconds()),
  sql`SELECT u.product, u.profile_id AS "profile", u.spent
    FROM free_use u WHERE u.product IN ${jsonEachIn(PRODUCTS)} AND u.profile_id IN ${jsonEachIn(profiles)}
    ORDER BY u.product, u.profile_id`,
];

const exportedCall = (
  profiles: ReadonlySet<string>,
  { profile, group, paidBy, lent, charged, at, ...call }: CallRow,
): ExportedCall => {
  if (profile === null) return { ranBy: "no_longer_known", paidBy, charged, day: dayOf(at) };
  if (!profiles.has(profile)) return { ranBy: "someone_else", paidBy, charged, day: dayOf(at) };
  const { feature, model, inputTokens, outputTokens, outcome } = call;
  return {
    ranBy: "you",
    feature,
    model: lent === 1 ? null : model,
    paidBy,
    group,
    charged: lent === 1 ? null : charged,
    inputTokens: lent === 1 ? null : inputTokens,
    outputTokens: lent === 1 ? null : outputTokens,
    outcome,
    at,
  };
};

/**
 * One page of what the Worker holds of a person: their wallet's rows, and
 * those that name one of their profiles. A wallet that is not open holds
 * nothing. No other person's id is in it.
 */
export const exportRows = (
  db: Db,
  input: ExportRowsInput,
): Effect.Effect<ExportRowsAnswer, StorageFailed> =>
  decoding(ExportRows, input, (asked) =>
    Effect.suspend(() =>
      batch<[CallRow, ExportedFund, ExportedChange, PermissionRow, ExportedFreeUse]>(db, [
        callsAfter(asked),
        ...(asked.after === null ? allButCalls(asked) : []),
      ]),
    ).pipe(
      Effect.map(([found, funds = [], changes = [], permitted = [], freeUse = []]) => {
        const page = found.slice(0, CALLS_A_PAGE);
        const last = found.length > CALLS_A_PAGE ? page.at(-1) : undefined;
        const profiles = new Set(asked.profiles);
        return {
          ok: true,
          funds,
          changes,
          permissions: permissionUses(permitted),
          freeUse,
          calls: page.map((row) => exportedCall(profiles, row)),
          next: last === undefined ? null : { at: last.at, row: last.row },
        } as const;
      }),
    ),
  );
