const typeOf = (value: unknown): string => {
  if (value === null) return "null";
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return "bytes";
  return Array.isArray(value) ? "array" : typeof value;
};

const plainBindError = (thrown: unknown, values: readonly unknown[]): Error => {
  const refusedType = thrown instanceof Error && thrown.message.startsWith("D1_TYPE_ERROR");
  const name = thrown instanceof Error ? thrown.name : typeof thrown;
  const types = `(types bound, in order: ${values.map(typeOf).join(", ")})`;
  return new Error(
    refusedType
      ? `D1_TYPE_ERROR: a bound value's type is not supported ${types}`
      : `D1 bind failed: ${name} ${types}`,
  );
};

const UNREADABLE_ANSWER = "D1_ERROR: Failed to parse body as JSON";

const plainAnswerError = (thrown: unknown): Error | undefined =>
  thrown instanceof Error && thrown.message.startsWith(UNREADABLE_ANSWER)
    ? new Error(UNREADABLE_ANSWER)
    : undefined;

const plainly = async <T>(call: () => Promise<T>): Promise<T> => {
  try {
    return await call();
  } catch (thrown) {
    throw plainAnswerError(thrown) ?? thrown;
  }
};

class PlainErrorStatement implements D1PreparedStatement {
  readonly #statement: D1PreparedStatement;

  constructor(statement: D1PreparedStatement) {
    this.#statement = statement;
  }

  static real(statement: D1PreparedStatement): D1PreparedStatement {
    return (statement as PlainErrorStatement).#statement;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    let bound: D1PreparedStatement;
    try {
      bound = this.#statement.bind(...values);
    } catch (thrown) {
      throw plainBindError(thrown, values);
    }
    return new PlainErrorStatement(bound);
  }

  first<T = unknown>(colName: string): Promise<T | null>;
  first<T>(): Promise<T | null>;
  first<T>(...column: [] | [string]): Promise<T | null> {
    return plainly(() => this.#statement.first<T>(...(column as [string])));
  }

  run<T>(): Promise<D1Result<T>> {
    return plainly(() => this.#statement.run<T>());
  }

  all<T>(): Promise<D1Result<T>> {
    return plainly(() => this.#statement.all<T>());
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  raw<T>(options?: { columnNames?: boolean }): Promise<T[]> {
    return plainly(() => this.#statement.raw<T>(options as { columnNames?: false }));
  }
}

/**
 * `statement`, with errors a log line or a trace may carry whole. A failed
 * `bind` names the types bound, in order, and never a value. An answer D1 sent
 * that is not JSON fails as `D1_ERROR: Failed to parse body as JSON`, without
 * the answer. Neither has a `cause`. Every other error is D1's own, unchanged,
 * since callers match on the text of a constraint.
 *
 * Send a list of these to D1 with {@link plainBatch}.
 */
export const withPlainErrors = (statement: D1PreparedStatement): D1PreparedStatement =>
  new PlainErrorStatement(statement);

/**
 * `client.batch` of D1's own statements behind `statements`, each of which came
 * from {@link withPlainErrors}. An answer that is not JSON fails as it does
 * there.
 */
export const plainBatch = <T>(
  client: Pick<D1Database, "batch">,
  statements: D1PreparedStatement[],
): Promise<D1Result<T>[]> =>
  plainly(() =>
    client.batch<T>(statements.map((statement) => PlainErrorStatement.real(statement))),
  );
