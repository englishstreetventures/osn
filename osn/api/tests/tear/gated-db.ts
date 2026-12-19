import { AsyncLocalStorage } from "node:async_hooks";

import type { DbGates } from "@anomaly/tear/host/db";

/** The statements a refresh or sign-in sends, by what they do. */
export type StatementKind =
  | "select-session"
  | "read-record"
  | "read-profile"
  | "read-account"
  | "touch"
  | "mint"
  | "record"
  | "swap"
  | "cleanup"
  | "drop-own-record"
  | "revoke-sessions"
  | "revoke-records"
  | "evict-select"
  | "evict"
  | "insert-session";

/** The planted bugs the wrapper can apply, by name. */
export type PlantedBug =
  | "keep-lost-row"
  | "revoke-in-grace"
  | "grace-edge"
  | "lose-winner"
  | "skip-swap"
  | "keep-records"
  | "replay-db-error";

/** The planted bugs, for checking a `--bug-name` against them. */
export const PLANTED_BUGS: readonly PlantedBug[] = [
  "keep-lost-row",
  "revoke-in-grace",
  "grace-edge",
  "lose-winner",
  "skip-swap",
  "keep-records",
  "replay-db-error",
];

/** Which slot of the round the current act runs in: `s0`, `s1`, or `setup` outside an act. */
export const slotContext = new AsyncLocalStorage<string>();

const KINDS: readonly (readonly [StatementKind, RegExp])[] = [
  ["select-session", /^select "id", "account_id", "family_id", "expires_at"/],
  ["read-record", /^select "account_id", "family_id", "rotated_at" from "rotated_sessions"/],
  ["read-profile", /^select "users"\."id"/],
  ["read-account", /^select "id", "deleted_at", "processing_restricted_at" from "accounts"/],
  ["evict-select", /^select "id", "last_used_at" from "sessions"/],
  ["touch", /^update "sessions" set "last_used_at"/],
  ["mint", /^insert into "sessions" \(.*\) select /],
  ["insert-session", /^insert into "sessions" \(.*\) values /],
  ["record", /^insert into "rotated_sessions"/],
  ["swap", /^delete from "sessions" where \(\("sessions"\."id" = \?\) and \(exists /],
  ["cleanup", /^delete from "sessions" where "sessions"\."id" = \?$/],
  ["evict", /^delete from "sessions" where "sessions"\."id" in /],
  ["revoke-sessions", /^delete from "sessions" where "sessions"\."family_id" = \?$/],
  [
    "revoke-records",
    /^delete from "rotated_sessions" where \(\("rotated_sessions"\."account_id" = /,
  ],
  [
    "drop-own-record",
    /^delete from "rotated_sessions" where \(\("rotated_sessions"\."token_hash" = /,
  ],
];

/** Thrown for SQL the wrapper does not recognise; the test also records it as a problem. */
export class UnknownSqlError extends Error {
  constructor(readonly sql: string) {
    super(`unknown-sql: ${sql}`);
  }
}

/** Names what a statement does from drizzle's SQL, or throws {@link UnknownSqlError}. */
export function kindOf(sql: string): StatementKind {
  for (const [kind, pattern] of KINDS) if (pattern.test(sql)) return kind;
  throw new UnknownSqlError(sql);
}

type Fn = (...args: unknown[]) => unknown;

function queryOf(node: object): { sql: string; params: unknown[] } {
  const toSQL = (node as { toSQL?: unknown }).toSQL;
  if (typeof toSQL !== "function") return { sql: "", params: [] };
  return (toSQL as () => { sql: string; params: unknown[] }).call(node);
}

/** Runs one raw statement on the trial's SQLite, for the bugs that replace one. */
export type RawRun = (sql: string, params: unknown[]) => void;

function isBuilder(value: unknown): value is object {
  if (value === null || typeof value !== "object") return false;
  const node = value as Record<string, unknown>;
  return ["then", "from", "set", "values"].some((name) => typeof node[name] === "function");
}

/**
 * Wraps a drizzle handle so every statement waits at a tear gate named
 * `<slot>:<kind>` before it runs, and applies `bug` when one is planted.
 */
export function gateDb<T extends object>(
  db: T,
  gates: DbGates,
  bug: PlantedBug | undefined,
  raw: RawRun,
): { db: T; problems: string[] } {
  const problems: string[] = [];
  const run = async (target: object, then: Fn): Promise<unknown> => {
    const slot = slotContext.getStore();
    if (slot === undefined) {
      return new Promise((resolve, reject) => then.call(target, resolve, reject));
    }
    const { sql, params } = queryOf(target);
    let kind: StatementKind;
    try {
      kind = kindOf(sql);
    } catch (error) {
      problems.push(`unknown-sql: ${sql}`);
      throw error;
    }
    await gates.reached(`${slot}:${kind}`);
    if (
      (bug === "keep-lost-row" && kind === "cleanup") ||
      (bug === "skip-swap" && kind === "swap") ||
      (bug === "keep-records" && kind === "revoke-records")
    ) {
      return { changes: 0 };
    }
    if (bug === "replay-db-error" && kind === "read-record") {
      throw new Error("planted: read-record failed");
    }
    if (bug === "lose-winner" && kind === "cleanup") {
      raw(
        'delete from "sessions" where "family_id" = (select "family_id" from "sessions" where "id" = ?)',
        params,
      );
    }
    const result = await new Promise((resolve, reject) => then.call(target, resolve, reject));
    if ((bug === "revoke-in-grace" || bug === "grace-edge") && kind === "read-record") {
      const shift = bug === "revoke-in-grace" ? -10_000 : 1;
      const rows = result as { rotatedAt?: number }[];
      for (const row of rows) {
        if (typeof row.rotatedAt === "number") row.rotatedAt += shift;
        else problems.push(`bug-target-unmatched: ${bug} found no numeric rotatedAt`);
      }
    }
    return result;
  };

  const wrap = (node: object): object =>
    new Proxy(node, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== "function") return value;
        if (prop === "then") {
          return (onFulfilled?: Fn, onRejected?: Fn) =>
            run(target, value as Fn).then(onFulfilled, onRejected);
        }
        return (...args: unknown[]) => {
          const out = (value as Fn).apply(target, args);
          return isBuilder(out) ? wrap(out) : out;
        };
      },
    });

  const handle = new Proxy(db, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const out = (value as Fn).apply(target, args);
        return isBuilder(out) ? wrap(out) : out;
      };
    },
  });

  return { db: handle, problems };
}
