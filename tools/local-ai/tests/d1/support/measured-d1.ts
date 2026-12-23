import type { D1Handle } from "../../../src/runner";

/**
 * One statement of a batch: its text, how many parameters it bound, and the
 * rows D1 read for it, or `NaN` when its batch threw.
 */
export interface MeasuredStatement {
  readonly sql: string;
  readonly parameters: number;
  readonly rowsRead: number;
}

/** The two batches a call sends: the one that inserts its row, and the one that closes it. */
export type BatchKind = "hold" | "settle";

/**
 * Which batches throw, `before` they reach the database or `after` it has
 * written them, how many, and what they throw when it is not a lost connection.
 */
export interface Fault {
  readonly on: BatchKind;
  readonly when: "before" | "after";
  readonly times: number;
  readonly error?: Error;
}

/** Every statement sent alone throws `error`, and no batch does. */
export interface LoneFault {
  readonly on: "lone";
  readonly error: Error;
}

const SENDS: ReadonlySet<string | symbol> = new Set(["all", "first", "raw", "run"]);

const WRITES = {
  hold: /\binsert\s+into\s+["`]?calls\b/i,
  settle: /\bupdate\s+["`]?calls\b/i,
} satisfies Record<BatchKind, RegExp>;

/** The batches of one kind, in the order they were sent. */
export const batchesOf = (
  batches: readonly (readonly MeasuredStatement[])[],
  kind: BatchKind,
): readonly (readonly MeasuredStatement[])[] =>
  batches.filter((batch) => batch.some(({ sql }) => WRITES[kind].test(sql)));

type Statement = ReturnType<D1Handle["prepare"]>;

interface Known {
  readonly statement: Statement;
  readonly sql: string;
  readonly parameters: number;
}

const textOf = (batch: readonly MeasuredStatement[]) => batch.map(({ sql }) => sql).join("\n");

const member = (target: object, name: string | symbol): unknown => {
  const value: unknown = Reflect.get(target, name);
  return typeof value === "function" ? value.bind(target) : value;
};

/** `db`, with every batch sent through it measured into `batches`, those that `fault` makes throw included. */
export function measuredD1(
  db: D1Handle,
  fault?: Fault | LoneFault,
): {
  readonly db: D1Handle;
  readonly batches: readonly (readonly MeasuredStatement[])[];
} {
  const batches: MeasuredStatement[][] = [];
  const known = new WeakMap<object, Known>();

  const wrap = (statement: Statement, sql: string, parameters: number): Statement => {
    const wrapped = new Proxy({} as Statement, {
      get: (_target, name) => {
        if (name === "bind") {
          return (...values: unknown[]) => wrap(statement.bind(...values), sql, values.length);
        }
        if (fault?.on === "lone" && SENDS.has(name)) return () => Promise.reject(fault.error);
        return member(statement, name);
      },
    });
    known.set(wrapped, { statement, sql, parameters });
    return wrapped;
  };

  const lost = (sent: readonly MeasuredStatement[], when: Fault["when"]) => {
    if (fault === undefined || fault.on === "lone" || fault.when !== when) return;
    if (!WRITES[fault.on].test(textOf(sent))) return;
    if (batchesOf(batches, fault.on).length > fault.times) return;
    throw fault.error ?? new Error("D1_ERROR: Network connection lost.");
  };

  const batch = async (statements: Statement[]) => {
    const sent = statements.map((statement) => {
      const entry = known.get(statement);
      if (entry === undefined) throw new Error("a statement this handle did not prepare");
      return entry;
    });
    const measured = sent.map(({ sql, parameters }) => ({ sql, parameters, rowsRead: Number.NaN }));
    const place = batches.push(measured) - 1;
    lost(measured, "before");
    const results = await db.batch(sent.map((entry) => entry.statement));
    lost(measured, "after");
    batches[place] = measured.map(({ sql, parameters }, index) => ({
      sql,
      parameters,
      rowsRead: results[index]?.meta.rows_read ?? Number.NaN,
    }));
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
