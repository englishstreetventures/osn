import type { D1Handle } from "../../../src/runner";

/** One statement sent to the database. */
export interface MeasuredStatement {
  readonly sql: string;
  /** How many parameters it bound. */
  readonly parameters: number;
  /** Which round trip it went in, from 1. The statements of a batch share one. */
  readonly trip: number;
  /** How many rows D1 says it read, `null` when it failed. */
  readonly rowsRead: number | null;
}

type Known = Pick<MeasuredStatement, "sql" | "parameters">;

interface Answered {
  readonly meta?: { readonly rows_read?: number };
}

const SENDS: ReadonlySet<string | symbol> = new Set(["all", "first", "raw", "run"]);

type Statement = ReturnType<D1Handle["prepare"]>;

const member = (target: object, name: string | symbol): unknown => {
  const value: unknown = Reflect.get(target, name);
  return typeof value === "function" ? value.bind(target) : value;
};

const WRITES = /\b(?:insert\s+into|update|delete\s+from)\b/i;

/**
 * `db`, with every statement sent through it added to `sent`, those of a batch
 * one by one, with what D1 says each read. `beforeWrite` runs to its end before each write is sent, alone
 * or in a batch, so a test can commit something in the gap behind the reads,
 * and `afterWrite` once it is committed, before what comes next.
 */
export function measuredD1(
  db: D1Handle,
  beforeWrite: () => Promise<void> = () => Promise.resolve(),
  afterWrite: () => Promise<void> = () => Promise.resolve(),
): {
  readonly db: D1Handle;
  readonly sent: readonly MeasuredStatement[];
} {
  const sent: MeasuredStatement[] = [];
  const known = new WeakMap<object, Known & { readonly statement: Statement }>();
  let trips = 0;

  const measured = async <Answer>(
    statements: readonly Known[],
    send: () => Promise<Answer>,
    answersOf: (answer: Answer) => readonly Answered[],
  ): Promise<Answer> => {
    trips += 1;
    const from = sent.length;
    const trip = trips;
    sent.push(...statements.map((each) => ({ ...each, trip, rowsRead: null })));
    const answer = await send();
    for (const [place, { meta }] of answersOf(answer).entries()) {
      const held = sent[from + place];
      if (held !== undefined) sent[from + place] = { ...held, rowsRead: meta?.rows_read ?? null };
    }
    return answer;
  };

  const wrap = (statement: Statement, sql: string, parameters: number): Statement => {
    const wrapped = new Proxy({} as Statement, {
      get: (_target, name) => {
        if (name === "bind") {
          return (...values: unknown[]) => wrap(statement.bind(...values), sql, values.length);
        }
        if (!SENDS.has(name)) return member(statement, name);
        const send = member(statement, name) as (...args: readonly unknown[]) => Promise<Answered>;
        return (...args: readonly unknown[]) =>
          measured(
            [{ sql, parameters }],
            async () => {
              if (!WRITES.test(sql)) return send(...args);
              await beforeWrite();
              const answer = await send(...args);
              await afterWrite();
              return answer;
            },
            (answer) => [answer],
          );
      },
    });
    known.set(wrapped, { statement, sql, parameters });
    return wrapped;
  };

  const batch = async (statements: Statement[]) => {
    const held = statements.map((statement) => {
      const entry = known.get(statement);
      if (entry === undefined) throw new Error("a statement this handle did not prepare");
      return entry;
    });
    return measured(
      held.map(({ sql, parameters }) => ({ sql, parameters })),
      async () => {
        const send = () => db.batch(held.map(({ statement }) => statement));
        if (!held.some(({ sql }) => WRITES.test(sql))) return send();
        await beforeWrite();
        const answer = await send();
        await afterWrite();
        return answer;
      },
      (answers) => answers,
    );
  };

  const refused = (name: string) => () => {
    throw new Error(`${name} would go unmeasured`);
  };

  return {
    db: new Proxy({} as D1Handle, {
      get(_target, name) {
        if (name === "prepare") return (sql: string) => wrap(db.prepare(sql), sql, 0);
        if (name === "batch") return batch;
        if (name === "exec" || name === "withSession") return refused(name);
        return member(db, name);
      },
    }),
    sent,
  };
}
