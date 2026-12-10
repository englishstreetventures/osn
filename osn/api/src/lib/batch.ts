import type { DbService } from "@osn/db/service";
import { commitBatchResults } from "@shared/db-utils";
import type { BatchItem, BatchResponse } from "drizzle-orm/batch";

/** The D1 driver, which alone of the drivers here sends statements as one batch. */
type BatchingDb = DbService["db"] & {
  batch<U extends BatchItem<"sqlite">, T extends Readonly<[U, ...U[]]>>(
    statements: T,
  ): Promise<BatchResponse<T>>;
};

/**
 * True on the D1 driver, whose `batch` answers each statement's result in
 * order — a write's run result, for `rowsChanged`. bun:sqlite has no `batch`:
 * the caller awaits each statement in turn, and the statements of two requests
 * may then interleave, so a guard that must hold has to hold per statement.
 */
export const canBatch = (db: DbService["db"]): db is BatchingDb =>
  "batch" in db && typeof db.batch === "function";

/** What each statement of a {@link commitNamedBatch} answered, under its name. */
export type NamedBatchResults<T extends Readonly<Record<string, BatchItem<"sqlite">>>> = {
  readonly [K in keyof T]: Awaited<T[K]>;
};

/**
 * Runs `statements` as one batch, in the order their names were written, and
 * answers each statement's result under its name: a write's run result (read
 * its change count with `rowsChanged`), the rows of a SELECT or of a write's
 * `.returning()`. A result read by name stays right when a statement is added
 * before it, which a position in the batch does not. One D1 batch on D1;
 * bun:sqlite runs the statements one at a time, outside a transaction.
 */
export async function commitNamedBatch<T extends Readonly<Record<string, BatchItem<"sqlite">>>>(
  db: DbService["db"],
  statements: T,
): Promise<NamedBatchResults<T>> {
  const names = Object.keys(statements);
  const results = await commitBatchResults(
    db,
    names.map((name) => statements[name]!),
  );
  return Object.fromEntries(
    names.map((name, index) => [name, results[index]]),
  ) as NamedBatchResults<T>;
}
