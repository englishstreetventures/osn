import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { statSync } from "node:fs";

import { lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { integer, sqliteTable } from "drizzle-orm/sqlite-core";

import { instant, toEpochSeconds } from "../src/instant";

const codes = sqliteTable("codes", { id: integer("id"), expiresAt: instant("expires_at") });

const notInstants: [string, unknown][] = [
  ["a Date", statSync(import.meta.path).mtime],
  ["seconds", 1_700_000_000],
  ["text", "2026-12-23T04:05:06Z"],
  ["an empty object", {}],
];

function open() {
  const client = new Database(":memory:");
  client.run("CREATE TABLE codes (id integer, expires_at integer)");
  return { client, db: drizzle({ client }) };
}

describe("an instant column given what is no Instant", () => {
  it.each(notInstants)("refuses to store %s, and writes no row", (_label, value) => {
    const { client, db } = open();
    expect(() =>
      db
        .insert(codes)
        .values({ id: 1, expiresAt: value as never })
        .run(),
    ).toThrow();
    expect(client.query("SELECT * FROM codes").all()).toEqual([]);
  });

  it.each(notInstants)("refuses to compare with %s", (_label, value) => {
    const { db } = open();
    expect(() =>
      db
        .select()
        .from(codes)
        .where(lte(codes.expiresAt, value as never))
        .all(),
    ).toThrow();
  });

  it("still stores null, which is no time at all", () => {
    const { client, db } = open();
    db.insert(codes).values({ id: 1, expiresAt: null }).run();
    expect(client.query("SELECT * FROM codes").all()).toEqual([{ id: 1, expires_at: null }]);
  });
});

describe("toEpochSeconds given what is no Instant", () => {
  it.each(notInstants)(
    "throws for %s, which a raw fragment would bind as NULL",
    (_label, value) => {
      expect(() => toEpochSeconds(value as never)).toThrow(TypeError);
    },
  );
});
