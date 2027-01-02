import { Database } from "bun:sqlite";

import { generateDrizzleJson, generateMigration } from "drizzle-kit/payload/sqlite";
import { describe, expect, it } from "vitest";

import * as schema from "../../src/db/schema";
import { migrationStatements } from "../support/migrations";

interface Shape {
  readonly columns: Record<
    string,
    { type: string; notNull: boolean; pk: number; default: string | null }
  >;
  readonly autoIncrement: boolean;
  readonly checks: string[];
  readonly foreignKeys: string[];
  readonly indexes: string[];
}

const normaliseDefault = (value: string | null): string | null =>
  value === "false" ? "0" : value === "true" ? "1" : value;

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
        .query<{ table: string; from: string; to: string; on_delete: string }, []>(
          `PRAGMA foreign_key_list("${table}")`,
        )
        .all()
        .map((fk) => `${fk.from} -> ${fk.table}.${fk.to} on delete ${fk.on_delete}`)
        .toSorted();
      const indexes = db
        .query<{ name: string; unique: number; partial: number }, []>(
          `PRAGMA index_list("${table}")`,
        )
        .all()
        .map((index) => {
          const createIndex =
            db
              .query<{ sql: string | null }, []>(
                `SELECT sql FROM sqlite_master WHERE type = 'index' AND name = '${index.name}'`,
              )
              .get()?.sql ?? "";
          const cols = db
            .query<{ name: string | null }, []>(`PRAGMA index_info("${index.name}")`)
            .all()
            .map((col) => col.name ?? createIndex.replace(/^[^(]*/, ""));
          const where =
            index.partial === 1 ? createIndex.replace(/^[\s\S]*\bWHERE\b/i, "").trim() : "";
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
          autoIncrement: /\bAUTOINCREMENT\b/i.test(createTable),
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
  it("is what the migrations build: the four tables, as the schema declares them", async () => {
    const fromSchema = generateMigration(
      await generateDrizzleJson({}),
      await generateDrizzleJson({ ...schema }),
    );
    const migrated = shapeOf(build(migrationStatements()));
    expect(Object.keys(migrated)).toEqual(["limits", "messages", "outbox", "tickets"]);
    expect(migrated).toEqual(shapeOf(build(await fromSchema)));
  });
});
