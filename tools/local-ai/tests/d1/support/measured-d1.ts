import type { D1Handle } from "../../../src/runner";

/** One statement of a batch: its text, how many parameters it bound, and the rows D1 read for it. */
export interface MeasuredStatement {
  readonly sql: string;
  readonly parameters: number;
  readonly rowsRead: number;
}

type Statement = ReturnType<D1Handle["prepare"]>;

interface Known {
  readonly statement: Statement;
  readonly sql: string;
  readonly parameters: number;
}

const member = (target: object, name: string | symbol): unknown => {
  const value: unknown = Reflect.get(target, name);
  return typeof value === "function" ? value.bind(target) : value;
};

/** `db`, with every batch sent through it measured into `batches`. */
export function measuredD1(db: D1Handle): {
  readonly db: D1Handle;
  readonly batches: readonly (readonly MeasuredStatement[])[];
} {
  const batches: MeasuredStatement[][] = [];
  const known = new WeakMap<object, Known>();

  const wrap = (statement: Statement, sql: string, parameters: number): Statement => {
    const wrapped = new Proxy({} as Statement, {
      get: (_target, name) =>
        name === "bind"
          ? (...values: unknown[]) => wrap(statement.bind(...values), sql, values.length)
          : member(statement, name),
    });
    known.set(wrapped, { statement, sql, parameters });
    return wrapped;
  };

  const batch = async (statements: Statement[]) => {
    const sent = statements.map((statement) => {
      const entry = known.get(statement);
      if (entry === undefined) throw new Error("a statement this handle did not prepare");
      return entry;
    });
    const results = await db.batch(sent.map((entry) => entry.statement));
    batches.push(
      sent.map(({ sql, parameters }, index) => ({
        sql,
        parameters,
        rowsRead: results[index]?.meta.rows_read ?? Number.NaN,
      })),
    );
    return results;
  };

  return {
    db: new Proxy({} as D1Handle, {
      get(_target, name) {
        if (name === "prepare") return (sql: string) => wrap(db.prepare(sql), sql, 0);
        return name === "batch" ? batch : member(db, name);
      },
    }),
    batches,
  };
}
