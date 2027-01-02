/** What one Worker invocation sent to D1. */
export interface Tally {
  /** Every statement, each of a batch counted singly. */
  statements: number;
  batchRowsRead: number;
}

/** `base`, with every statement sent through it, or through a session of it, counted in `tally`. */
export function countingBinding(base: D1Database, tally: Tally): D1Database {
  const real = new WeakMap<object, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const count = () => {
      tally.statements += 1;
    };
    const counted = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      run: () => (count(), statement.run()),
      all: () => (count(), statement.all()),
      first: (...args: [string?]) => (count(), statement.first(...(args as [string]))),
      raw: (...args: [{ columnNames?: false }?]) => (count(), statement.raw(...args)),
    } as unknown as D1PreparedStatement;
    real.set(counted, statement);
    return counted;
  };
  const client = (target: Pick<D1Database, "prepare" | "batch">) => ({
    prepare: (query: string) => wrap(target.prepare(query)),
    batch: async (statements: D1PreparedStatement[]) => {
      tally.statements += statements.length;
      const results = await target.batch(
        statements.map((statement) => real.get(statement) ?? statement),
      );
      for (const { meta } of results) tally.batchRowsRead += meta.rows_read;
      return results;
    },
  });
  return {
    ...client(base),
    exec: (query: string) => base.exec(query),
    dump: () => base.dump(),
    withSession: (constraint?: string) => {
      const session = base.withSession(constraint);
      return { ...client(session), getBookmark: () => session.getBookmark() };
    },
  } as unknown as D1Database;
}
