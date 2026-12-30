import { commitBatchResults, driverErrorText, rowsChanged, type Db } from "@shared/db-utils";
import type { SQLWrapper } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

// WARNING: carry the code alone; D1's message can quote a bound value, which may be an id.
/** The database failed. `code` is SQLite's name for why, or `unknown`, and `isReferenceTaken` whether it was a ticket's reference that another one has. */
export class StorageFailed extends Data.TaggedError("StorageFailed")<{
  readonly code: string;
  readonly isReferenceTaken: boolean;
}> {}

const SQLITE_CODE = /SQLITE_[A-Z]+/;
const REFERENCE_TAKEN = /UNIQUE constraint failed: tickets\.reference\b/;

const failureOf = (error: unknown): StorageFailed => {
  const text = driverErrorText(error);
  return new StorageFailed({
    code: SQLITE_CODE.exec(text)?.[0] ?? "unknown",
    isReferenceTaken: REFERENCE_TAKEN.test(text),
  });
};

const stored = <A>(send: () => Promise<A>): Effect.Effect<A, StorageFailed> =>
  Effect.tryPromise({ try: send, catch: failureOf });

/** Runs one statement and answers its rows, their columns named as the statement names them. */
export const query = <Row extends Readonly<Record<string, string | number | null>>>(
  db: Db,
  statement: SQLWrapper,
): Effect.Effect<readonly Row[], StorageFailed> => stored(async () => db.all<Row>(statement));

/** Runs one write and answers how many rows it changed. */
export const change = (db: Db, statement: SQLWrapper): Effect.Effect<number, StorageFailed> =>
  stored(async () => rowsChanged(await db.run(statement)));

/**
 * Runs the statements in one D1 batch, all of them or none, and answers each
 * one's rows as {@link query} does. `Rows` names the row of each, in order.
 */
export const batch = <Rows extends readonly unknown[]>(
  db: Db,
  statements: readonly SQLWrapper[],
): Effect.Effect<{ readonly [Index in keyof Rows]: readonly Rows[Index][] }, StorageFailed> =>
  stored(
    async () =>
      (await commitBatchResults(
        db,
        statements.map((statement) => db.all(statement) as BatchItem<"sqlite">),
      )) as { readonly [Index in keyof Rows]: readonly Rows[Index][] },
  );

/** The rows of each ticket, in the order they came. */
export const byTicket = <Row extends { readonly ticket_id: string }>(
  rows: readonly Row[],
): ReadonlyMap<string, readonly Row[]> => {
  const held = new Map<string, Row[]>();
  for (const row of rows) {
    const before = held.get(row.ticket_id);
    if (before === undefined) held.set(row.ticket_id, [row]);
    else before.push(row);
  }
  return held;
};
