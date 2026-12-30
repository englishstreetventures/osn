import { Database } from "bun:sqlite";

import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { blob, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";

import { rowsChanged } from "../src";
import { insertManyViaJsonEach, jsonEachIn } from "../src/jsonEach";

const widgets = sqliteTable("widgets", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  ownerId: text("owner_id"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

const guardTable = sqliteTable("guard_rows", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  count: integer("count"),
});

const blobTable = sqliteTable("blob_rows", {
  id: text("id").primaryKey(),
  payload: blob("payload", { mode: "buffer" }),
});

function makeDb() {
  const sqlite = new Database(":memory:");
  sqlite.run(
    "CREATE TABLE widgets (id TEXT PRIMARY KEY, label TEXT NOT NULL, owner_id TEXT, created_at INTEGER NOT NULL)",
  );
  return drizzle({ client: sqlite });
}

describe("jsonEachIn", () => {
  it("binds exactly one parameter no matter how many ids are in the list", () => {
    const db = makeDb();
    for (const size of [1, 50, 100, 1_000]) {
      const ids = Array.from({ length: size }, (_, i) => `id_${i}`);
      const built = db
        .select()
        .from(widgets)
        .where(inArray(widgets.id, jsonEachIn(ids)))
        .toSQL();
      expect(built.params).toHaveLength(1);
      expect(built.sql).toContain("json_each");
    }
  });

  it("round-trips the id list correctly against a real (bun:sqlite) engine", () => {
    const db = makeDb();
    // oxlint-disable-next-line house/no-date -- drizzle takes a Date
    const now = new Date();
    db.insert(widgets)
      .values([
        { id: "a", label: "A", ownerId: null, createdAt: now },
        { id: "b", label: "B", ownerId: null, createdAt: now },
        { id: "c", label: "C", ownerId: null, createdAt: now },
      ])
      .run();

    const rows = db
      .select({ id: widgets.id })
      .from(widgets)
      .where(inArray(widgets.id, jsonEachIn(["a", "c", "does-not-exist"])))
      .all();
    expect(rows.map((r) => r.id).toSorted()).toEqual(["a", "c"]);
  });

  it("matches nothing for an empty list, same as inArray(col, [])", () => {
    const db = makeDb();
    const built = db
      .select()
      .from(widgets)
      .where(inArray(widgets.id, jsonEachIn([])))
      .toSQL();
    expect(built.params).toHaveLength(1);

    // oxlint-disable-next-line house/no-date -- drizzle takes a Date
    db.insert(widgets).values({ id: "a", label: "A", ownerId: null, createdAt: new Date() }).run();
    const rows = db
      .select({ id: widgets.id })
      .from(widgets)
      .where(inArray(widgets.id, jsonEachIn([])))
      .all();
    expect(rows).toHaveLength(0);
  });
});

describe("insertManyViaJsonEach", () => {
  // oxlint-disable-next-line house/no-date -- drizzle takes a Date
  const now = new Date(1_700_000_000_000);

  it("binds exactly one parameter no matter how many rows or columns", () => {
    const db = makeDb();
    for (const rowCount of [1, 4, 260, 1_000]) {
      const rows = Array.from({ length: rowCount }, (_, i) => ({
        id: `w_${i}`,
        label: `Widget ${i}`,
        ownerId: null,
        createdAt: now,
      }));
      const built = (
        db as unknown as { dialect: { sqlToQuery: (s: unknown) => { params: unknown[] } } }
      ).dialect.sqlToQuery(insertManyViaJsonEach(widgets, rows));
      expect(built.params).toHaveLength(1);
    }
  });

  it("round-trips rows correctly, including quotes, a null and timestamp-mapped dates", () => {
    const db = makeDb();
    const rows = [
      { id: "a", label: 'Hello "quotes"', ownerId: "owner_1", createdAt: now },
      // oxlint-disable-next-line house/no-date -- drizzle takes a Date
      { id: "b", label: "Row 2", ownerId: null, createdAt: new Date(now.getTime() + 1_000) },
    ];
    db.run(insertManyViaJsonEach(widgets, rows));

    const back = db.select().from(widgets).orderBy(widgets.id).all();
    expect(back).toEqual([
      { id: "a", label: 'Hello "quotes"', ownerId: "owner_1", createdAt: now },
      // oxlint-disable-next-line house/no-date -- drizzle takes a Date
      { id: "b", label: "Row 2", ownerId: null, createdAt: new Date(now.getTime() + 1_000) },
    ]);
  });

  it("writes every row or none on `where`, and counts what it wrote", () => {
    const db = makeDb();
    const rows = ["a", "b"].map((id) => ({ id, label: id, ownerId: null, createdAt: now }));
    const labels = () =>
      db
        .select()
        .from(widgets)
        .all()
        .map((row) => row.id);

    const refused = db.run(insertManyViaJsonEach(widgets, rows, { where: sql`${"x"} = ${"y"}` }));
    expect(rowsChanged(refused)).toBe(0);
    expect(labels()).toEqual([]);

    const written = db.run(insertManyViaJsonEach(widgets, rows, { where: sql`${"x"} = ${"x"}` }));
    expect(rowsChanged(written)).toBe(2);
    expect(labels()).toEqual(["a", "b"]);
  });

  it("skips a row another holds the named columns of, and counts only the rest", () => {
    const db = makeDb();
    const row = (id: string, label: string) => ({ id, label, ownerId: null, createdAt: now });
    db.run(insertManyViaJsonEach(widgets, [row("a", "first")]));

    const written = db.run(
      insertManyViaJsonEach(widgets, [row("a", "second"), row("b", "one"), row("b", "two")], {
        onConflictDoNothing: [widgets.id],
      }),
    );
    expect(rowsChanged(written)).toBe(1);
    expect(
      db
        .select()
        .from(widgets)
        .orderBy(widgets.id)
        .all()
        .map((r) => [r.id, r.label]),
    ).toEqual([
      ["a", "first"],
      ["b", "one"],
    ]);
  });

  it("still throws on a conflict over a column `onConflictDoNothing` does not name", () => {
    const db = makeDb();
    db.run(sql.raw("CREATE UNIQUE INDEX widgets_label_idx ON widgets (label)"));
    const row = (id: string) => ({ id, label: "A", ownerId: null, createdAt: now });
    db.run(insertManyViaJsonEach(widgets, [row("a")]));
    const again = (id: string) =>
      db.run(insertManyViaJsonEach(widgets, [row(id)], { onConflictDoNothing: [widgets.id] }));
    expect(rowsChanged(again("a"))).toBe(0);
    expect(() => again("b")).toThrow(/Failed query|UNIQUE/);
  });

  it("throws on an empty `onConflictDoNothing`, which names no index", () => {
    const row = { id: "a", label: "A", ownerId: null, createdAt: now };
    expect(() => insertManyViaJsonEach(widgets, [row], { onConflictDoNothing: [] })).toThrow(
      /insertManyViaJsonEach: onConflictDoNothing/,
    );
  });

  it("throws on an empty row set rather than emitting a no-op insert", () => {
    expect(() => insertManyViaJsonEach(widgets, [])).toThrow(/non-empty/);
  });

  it("throws on a key that isn't one of the table's columns, rather than silently dropping it", () => {
    expect(() =>
      insertManyViaJsonEach(widgets, [
        { id: "a", label: "A", ownerId: null, createdAt: now, bogus: 1 } as never,
      ]),
    ).toThrow(/not a column/);
  });

  for (const key of ["constructor", "toString", "hasOwnProperty", "valueOf", "__proto__"]) {
    it(`throws on a "${key}" key holding null, rather than naming a prototype member as a column`, () => {
      const row = JSON.parse(`{"id":"a","label":"A","${key}":null}`) as never;
      expect(() => insertManyViaJsonEach(guardTable, [row])).toThrow(/not a column/);
    });

    it(`throws on a "${key}" key holding a value, with the column refusal`, () => {
      const row = JSON.parse(`{"id":"a","label":"A","${key}":"x"}`) as never;
      expect(() => insertManyViaJsonEach(guardTable, [row])).toThrow(/not a column/);
    });
  }
});

describe("insertManyViaJsonEach guards", () => {
  it("throws when a row omits a key the first row has", () => {
    expect(() =>
      insertManyViaJsonEach(guardTable, [
        { id: "a", label: "one", count: 1 },
        { id: "b", label: "two" },
      ] as never),
    ).toThrow(/different key set from row 0/);
  });

  it("throws when a row carries a key the first row does not", () => {
    expect(() =>
      insertManyViaJsonEach(guardTable, [
        { id: "a", label: "one" },
        { id: "b", label: "two", count: 2 },
      ] as never),
    ).toThrow(/different key set from row 0/);
  });

  it("throws when a row swaps one key for another, same count", () => {
    expect(() =>
      insertManyViaJsonEach(guardTable, [
        { id: "a", label: "one" },
        { id: "b", count: 2 },
      ] as never),
    ).toThrow(/different key set from row 0/);
  });

  it("throws on an integer outside the safe range rather than truncating it", () => {
    expect(() =>
      insertManyViaJsonEach(guardTable, [
        { id: "a", label: "one", count: Number.MAX_SAFE_INTEGER + 2 },
      ] as never),
    ).toThrow(/outside ±2\^53/);
  });

  it("throws on a buffer blob column, which the JSON payload cannot carry", () => {
    expect(() =>
      insertManyViaJsonEach(blobTable, [{ id: "a", payload: Buffer.from([1, 2]) }]),
    ).toThrow(/is a blob column/);
  });

  it("accepts an integer at the edge of the safe range", () => {
    expect(() =>
      insertManyViaJsonEach(guardTable, [
        { id: "a", label: "one", count: Number.MAX_SAFE_INTEGER },
      ] as never),
    ).not.toThrow();
  });
});
