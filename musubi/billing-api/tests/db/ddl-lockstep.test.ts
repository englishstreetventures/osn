import { Database } from "bun:sqlite";

import { generateDrizzleJson, generateMigration } from "drizzle-kit/payload/sqlite";
import { describe, expect, it } from "vitest";

import * as schema from "../../src/db/schema";
import { migrationStatements } from "../support/migrations";

/**
 * The migrations and the Drizzle schema the Worker queries through must
 * describe one database. A schema change with no migration passes every
 * bun:sqlite test and fails on D1, so this builds one database from the
 * migrations and another from what drizzle-kit's generator writes for the
 * schema today, and compares their shape: tables, columns with their
 * defaults, CHECK constraints, foreign keys and indexes. Column order and
 * index names are ignored.
 */

interface Shape {
  readonly columns: Record<
    string,
    { type: string; notNull: boolean; pk: number; default: string | null }
  >;
  readonly checks: string[];
  readonly foreignKeys: string[];
  readonly indexes: string[];
}

/** `DEFAULT false` and `DEFAULT 0` are one value; the migrations write the second. */
const normaliseDefault = (value: string | null): string | null =>
  value === "false" ? "0" : value === "true" ? "1" : value;

/** The body of every `CHECK (…)` in a `CREATE TABLE`, balanced parentheses and all. */
function checksOf(createTable: string): string[] {
  const checks: string[] = [];
  const keyword = /\bCHECK\s*\(/gi;
  for (let match = keyword.exec(createTable); match; match = keyword.exec(createTable)) {
    let depth = 1;
    let end = keyword.lastIndex;
    while (depth > 0 && end < createTable.length) {
      if (createTable[end] === "(") depth += 1;
      if (createTable[end] === ")") depth -= 1;
      end += 1;
    }
    checks.push(createTable.slice(keyword.lastIndex, end - 1).trim());
  }
  return checks.toSorted();
}

function shapeOf(db: Database): Record<string, Shape> {
  const tables = db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map((row) => row.name);
  return Object.fromEntries(
    tables.map((table) => {
      const columns = db
        .query<
          { name: string; type: string; notnull: number; pk: number; dflt_value: string | null },
          []
        >(`PRAGMA table_info("${table}")`)
        .all();
      const createTable =
        db
          .query<{ sql: string }, []>(
            `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${table}'`,
          )
          .get()?.sql ?? "";
      const foreignKeys = db
        .query<{ table: string; from: string; to: string }, []>(
          `PRAGMA foreign_key_list("${table}")`,
        )
        .all()
        .map((fk) => `${fk.from} -> ${fk.table}.${fk.to}`)
        .toSorted();
      const indexes = db
        .query<{ name: string; unique: number; partial: number }, []>(
          `PRAGMA index_list("${table}")`,
        )
        .all()
        .map((index) => {
          const cols = db
            .query<{ name: string }, []>(`PRAGMA index_info("${index.name}")`)
            .all()
            .map((col) => col.name);
          const where =
            index.partial === 1
              ? (db
                  .query<{ sql: string }, []>(
                    `SELECT sql FROM sqlite_master WHERE type = 'index' AND name = '${index.name}'`,
                  )
                  .get()
                  ?.sql.replace(/^[\s\S]*\bWHERE\b/i, "")
                  .trim() ?? "")
              : "";
          return `${index.unique === 1 ? "unique " : ""}(${cols.join(", ")})${where === "" ? "" : ` WHERE ${where}`}`;
        })
        .toSorted();
      return [
        table,
        {
          columns: Object.fromEntries(
            columns.map((column) => [
              column.name,
              {
                type: column.type.toLowerCase(),
                notNull: column.notnull === 1 || column.pk > 0,
                pk: column.pk,
                default: normaliseDefault(column.dflt_value),
              },
            ]),
          ),
          checks: checksOf(createTable),
          foreignKeys,
          indexes,
        },
      ];
    }),
  );
}

function build(statements: readonly string[]): Database {
  const db = new Database(":memory:");
  for (const statement of statements) db.run(statement);
  return db;
}

describe("the D1 schema", () => {
  it("is what the migrations build: the four billing tables, as the schema declares them", async () => {
    const fromSchema = generateMigration(
      await generateDrizzleJson({}),
      await generateDrizzleJson({ ...schema }),
    );
    const migrated = shapeOf(build(migrationStatements()));
    expect(Object.keys(migrated)).toEqual([
      "billing_customers",
      "billing_grants",
      "billing_subscriptions",
      "billing_webhook_events",
    ]);
    expect(migrated).toEqual(shapeOf(build(await fromSchema)));
  });
});
