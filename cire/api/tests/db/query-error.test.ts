import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { Cause, Effect, Exit } from "effect";
import { Miniflare } from "miniflare";

import { createD1Db, dbQuery, driverErrorText, type Db } from "../../src/db/index";
import { runCire } from "../../src/observability";
import { captureLogs } from "../test-helpers/capture-logs";

const NAME = "Annabelle Quigley-Smythe";

function renderings(error: unknown): string[] {
  const err = error as Error;
  const pretty = Cause.prettyErrors(Cause.die(error), { includeCauseInStack: true });
  return [
    err.message,
    String(err),
    err.stack ?? "",
    JSON.stringify(err),
    JSON.stringify(Object.fromEntries(Object.entries(err))),
    ...pretty.flatMap((p) => [p.message, p.stack ?? ""]),
    Cause.pretty(Cause.die(error)),
  ];
}

describe("DrizzleQueryError, as patched", () => {
  it("keeps the SQL and drops the bound values from every rendering", () => {
    const error = new DrizzleQueryError("insert into guests (name) values (?)", [NAME]);

    for (const text of renderings(error)) expect(text).not.toContain(NAME);
    expect(error.message).toBe("Failed query: insert into guests (name) values (?)");
    expect(error.params).toEqual([NAME]);
    expect(Object.keys(error)).not.toContain("params");
  });
});

describe("drizzle's query spans, as patched", () => {
  it.each(["drizzle-orm/runtime/core", "drizzle-orm/sql/sql"])(
    "%s names the SQL on a span and never its bound values",
    (specifier) => {
      const lines = readFileSync(fileURLToPath(import.meta.resolve(specifier)), "utf8").split("\n");
      expect(lines.some((line) => line.includes('"drizzle.query.text"'))).toBe(true);
      expect(lines.filter((line) => line.includes("drizzle.query.params"))).toEqual([]);
    },
  );
});

describe("driverErrorText", () => {
  it("reads a message and its causes by shape, from any realm", () => {
    expect(driverErrorText({ message: "outer", cause: { message: "inner" } })).toBe("outer\ninner");
    expect(driverErrorText(new Error("a", { cause: new Error("b") }))).toBe("a\nb");
  });

  it("skips a message that is not text and still reads the cause", () => {
    expect(driverErrorText({ message: 42, cause: { message: "x" } })).toBe("x");
  });

  it("ends on a cause chain that loops back on itself", () => {
    const looped = new Error("again");
    looped.cause = looped;
    const text = driverErrorText(looped);
    expect(text.split("\n").length).toBeLessThanOrEqual(8);
    expect(text.startsWith("again")).toBe(true);
  });

  it("reads nothing from a value that is not an error", () => {
    expect(driverErrorText("NOT NULL constraint failed")).toBe("");
    expect(driverErrorText(undefined)).toBe("");
  });
});

describe("a real D1 failure", () => {
  let mf: Miniflare;
  let db: Db;

  beforeAll(async () => {
    mf = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response('ok'); } };",
      d1Databases: { DB: "cire-test-query-error" },
    });
    const d1 = await mf.getD1Database("DB");
    await d1.exec("CREATE TABLE people (name TEXT NOT NULL UNIQUE);");
    db = createD1Db(d1);
  }, 30_000);

  afterAll(async () => {
    await mf?.dispose();
  });

  const insert = () => dbQuery(() => db.run(sql`insert into people (name) values (${NAME})`));

  it("fails a unique-constraint write without the bound name in the defect", async () => {
    await Effect.runPromise(insert());
    const exit = await Effect.runPromiseExit(insert().pipe(Effect.withSpan("test.insert")));

    expect(Exit.isFailure(exit)).toBe(true);
    if (!Exit.isFailure(exit)) return;
    const defect = Cause.squash(exit.cause);
    expect(defect).toBeInstanceOf(DrizzleQueryError);
    for (const text of renderings(defect)) expect(text).not.toContain(NAME);
    expect(String(defect)).toContain("insert into people");
    expect(Cause.pretty(exit.cause)).toContain("UNIQUE constraint failed");
  });

  it("keeps the database's reason in the cause, where driverErrorText reads it", async () => {
    await Effect.runPromiseExit(insert());
    const exit = await Effect.runPromiseExit(insert());

    expect(Exit.isFailure(exit)).toBe(true);
    if (!Exit.isFailure(exit)) return;
    const defect = Cause.squash(exit.cause);
    expect(String(defect)).not.toContain("UNIQUE constraint failed");
    expect(driverErrorText(defect)).toContain("UNIQUE constraint failed: people.name");
    expect(driverErrorText(defect)).not.toContain(NAME);
  });

  it("keeps the bound name out of the defect even when the driver hands it to the error", async () => {
    const loud = drizzleD1((await mf.getD1Database("DB")) as D1Database, { paramsInErrors: true });
    const write = () => dbQuery(() => loud.run(sql`insert into people (name) values (${NAME})`));
    await Effect.runPromiseExit(write());
    const exit = await Effect.runPromiseExit(write());

    expect(Exit.isFailure(exit)).toBe(true);
    if (!Exit.isFailure(exit)) return;
    const defect = Cause.squash(exit.cause);
    expect(defect).toBeInstanceOf(DrizzleQueryError);
    expect((defect as DrizzleQueryError).params).toEqual([NAME]);
    for (const text of renderings(defect)) expect(text).not.toContain(NAME);
  });

  it("logs the failure without the bound name", async () => {
    const logs = await captureLogs(() =>
      runCire(
        insert().pipe(
          Effect.catchCause((cause) =>
            Effect.logError("write failed", { reason: String(Cause.squash(cause)) }).pipe(
              Effect.andThen(Effect.logError("write failed", cause)),
            ),
          ),
        ),
      ),
    );

    expect(logs).toContain("write failed");
    expect(logs).not.toContain(NAME);
  });
});
