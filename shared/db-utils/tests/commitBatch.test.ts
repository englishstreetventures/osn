import { describe, expect, it, vi } from "vitest";

import { commitBatch, commitBatchResults } from "../src/index";

type AnyDb = Parameters<typeof commitBatch>[0];
type Statements = Parameters<typeof commitBatch>[1];

function lazyStatement(n: number, log: string[]): object {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop !== "then") return undefined;
        return (onFulfilled?: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) => {
          log.push(`start ${n}`);
          return new Promise<void>((resolve) => {
            setImmediate(() => {
              log.push(`end ${n}`);
              resolve();
            });
          }).then(onFulfilled, onRejected);
        };
      },
    },
  );
}

describe("commitBatch", () => {
  it("is a no-op for an empty statement set (never calls batch)", async () => {
    const batch = vi.fn();
    await commitBatch({ batch } as unknown as AnyDb, []);
    expect(batch).not.toHaveBeenCalled();
  });

  it("issues a single db.batch([...]) with all statements when batch exists (D1 path)", async () => {
    const batch = vi.fn().mockResolvedValue(undefined);
    const db = { batch } as unknown as AnyDb;
    const stmts = ["a", "b", "c"] as unknown as Statements;

    await commitBatch(db, stmts);

    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalledWith(stmts);
  });

  it("starts each statement only after the one before it has finished, and finishes all before returning (bun:sqlite path)", async () => {
    const log: string[] = [];
    const db = {} as AnyDb;
    const stmts = [1, 2, 3].map((n) => lazyStatement(n, log)) as unknown as Statements;

    await commitBatch(db, stmts);

    expect(log).toEqual(["start 1", "end 1", "start 2", "end 2", "start 3", "end 3"]);
  });
});

describe("commitBatchResults", () => {
  it("answers an empty list for an empty statement set (never calls batch)", async () => {
    const batch = vi.fn();
    expect(await commitBatchResults({ batch } as unknown as AnyDb, [])).toEqual([]);
    expect(batch).not.toHaveBeenCalled();
  });

  it("answers the single db.batch([...])'s results when batch exists (D1 path)", async () => {
    const results = [{ meta: { changes: 1 } }, [{ id: "row_1" }]];
    const batch = vi.fn().mockResolvedValue(results);
    const stmts = ["a", "b"] as unknown as Statements;

    expect(await commitBatchResults({ batch } as unknown as AnyDb, stmts)).toBe(results);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalledWith(stmts);
  });

  it("runs each statement after the one before it and answers each result in order (bun:sqlite path)", async () => {
    const log: string[] = [];
    const stmts = [1, 2, 3].map((n) => lazyStatement(n, log)) as unknown as Statements;
    const answered = [Promise.resolve([{ id: "a" }]), Promise.resolve({ changes: 0 })];

    expect(await commitBatchResults({} as AnyDb, stmts)).toEqual([undefined, undefined, undefined]);
    expect(log).toEqual(["start 1", "end 1", "start 2", "end 2", "start 3", "end 3"]);
    expect(await commitBatchResults({} as AnyDb, answered as unknown as Statements)).toEqual([
      [{ id: "a" }],
      { changes: 0 },
    ]);
  });
});
