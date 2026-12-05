import { Database } from "bun:sqlite";

import type { SQLiteBunDatabase } from "drizzle-orm/bun-sqlite";

export interface RecordedStatement {
  readonly sql: string;
  readonly params: readonly unknown[];
}

/**
 * Records every statement the bun:sqlite client runs from here on, one entry
 * per run, as D1 counts them against an invocation's query limit (a batch's
 * statements count singly). Drizzle's bun:sqlite session prepares every
 * statement through `client.query`, so shadowing it on the instance sees them
 * all; the shadow prepares a fresh statement each time, since Bun caches what
 * `query` returns. Install it after seeding, or the seed is recorded too.
 *
 * `before` runs ahead of each statement, with that statement, so a test can
 * change the database at a chosen point through `exec`, which is never
 * recorded.
 */
export function recordStatements(
  db: SQLiteBunDatabase,
  before: (
    statement: RecordedStatement,
    exec: (sql: string, ...params: string[]) => void,
  ) => void = () => {},
): RecordedStatement[] {
  // drizzle-orm/bun-sqlite keeps its client on the handle; `SQLiteBunDatabase` does not name it.
  const client = "$client" in db ? db.$client : undefined;
  if (!(client instanceof Database)) throw new Error("recordStatements: not a bun:sqlite handle");
  const prepare = client.prepare.bind(client);
  const exec = (sql: string, ...params: string[]) => {
    prepare(sql).run(...params);
  };
  const recorded: RecordedStatement[] = [];
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      const statement = prepare(sql);
      for (const method of ["values", "all", "run", "get"] as const) {
        const original = statement[method].bind(statement) as (...params: unknown[]) => unknown;
        Object.defineProperty(statement, method, {
          configurable: true,
          value: (...params: unknown[]) => {
            const entry = { sql, params };
            before(entry, exec);
            recorded.push(entry);
            return original(...params);
          },
        });
      }
      return statement;
    },
  });
  return recorded;
}
