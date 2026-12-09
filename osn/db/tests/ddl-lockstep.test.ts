import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { listMigrations, migrationStatements } from "../../../scripts/migration-files";
import { createSchemaSql } from "../src/testing";

const MIGRATIONS_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "..", "drizzle");

interface ColumnShape {
  type: string;
  notNull: boolean;
  default: string | null;
  pk: number;
}
interface IndexShape {
  unique: boolean;
  columns: string[];
  where: string | null;
}
interface ForeignKeyShape {
  columns: string[];
  references: string;
  refColumns: string[];
  onUpdate: string;
  onDelete: string;
}
interface TableShape {
  columns: Record<string, ColumnShape>;
  foreignKeys: ForeignKeyShape[];
  indexes: IndexShape[];
}

function migrationFiles(): string[] {
  return listMigrations(MIGRATIONS_DIR);
}

function migratedDb(): Database {
  const db = new Database(":memory:");
  for (const file of migrationFiles()) {
    for (const stmt of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
      db.exec(stmt);
    }
  }
  return db;
}

function emittedDb(): Database {
  const db = new Database(":memory:");
  for (const stmt of createSchemaSql()) db.run(stmt);
  return db;
}

function normaliseDefault(value: string | null): string | null {
  if (value === "false") return "0";
  if (value === "true") return "1";
  return value;
}

const normaliseExpr = (raw: string): string =>
  raw.replaceAll(/[`"]/g, "").replaceAll(/\s+/g, " ").trim().replace(/;$/, "").toLowerCase();

function checkClauses(tableSql: string): string[] {
  const out: string[] = [];
  const start = /(?:CONSTRAINT\s+([`"]?)(\w+)\1\s+)?CHECK\s*\(/gi;
  for (let match = start.exec(tableSql); match; match = start.exec(tableSql)) {
    let depth = 1;
    let end = start.lastIndex;
    while (end < tableSql.length && depth > 0) {
      if (tableSql[end] === "(") depth += 1;
      else if (tableSql[end] === ")") depth -= 1;
      end += 1;
    }
    const expr = tableSql.slice(start.lastIndex, end - 1);
    out.push(normaliseExpr(`${match[2] ?? ""} check(${expr})`));
    start.lastIndex = end;
  }
  return out;
}

const sortByJson = <T>(items: T[]): T[] =>
  items.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

function snapshot(db: Database): Record<string, TableShape> {
  const tables = db
    .query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;

  const out: Record<string, TableShape> = {};
  for (const { name } of tables) {
    if (name === "__drizzle_migrations") continue;

    const cols = db.query(`PRAGMA table_info("${name}")`).all() as Array<{
      name: string;
      type: string;
      notnull: number;
      dflt_value: string | null;
      pk: number;
    }>;

    const columns: Record<string, ColumnShape> = {};
    for (const c of cols) {
      columns[c.name] = {
        type: c.type.toUpperCase(),
        notNull: c.notnull === 1 || c.pk > 0,
        default: normaliseDefault(c.dflt_value),
        pk: c.pk,
      };
    }

    const fkRows = db.query(`PRAGMA foreign_key_list("${name}")`).all() as Array<{
      id: number;
      seq: number;
      table: string;
      from: string;
      to: string | null;
      on_update: string;
      on_delete: string;
    }>;
    const fksById = new Map<number, ForeignKeyShape>();
    for (const row of fkRows.toSorted((a, b) => a.id - b.id || a.seq - b.seq)) {
      const fk = fksById.get(row.id) ?? {
        columns: [],
        references: row.table,
        refColumns: [],
        onUpdate: row.on_update.toLowerCase(),
        onDelete: row.on_delete.toLowerCase(),
      };
      fk.columns.push(row.from);
      fk.refColumns.push(row.to ?? "<implicit-pk>");
      fksById.set(row.id, fk);
    }

    const idxList = db.query(`PRAGMA index_list("${name}")`).all() as Array<{
      name: string;
      unique: number;
      origin: string;
      partial: number;
    }>;
    const indexes: IndexShape[] = [];
    for (const i of idxList) {
      if (i.origin === "pk") continue;
      const indexCols = (
        db.query(`PRAGMA index_info("${i.name}")`).all() as Array<{
          seqno: number;
          name: string | null;
        }>
      )
        .toSorted((a, b) => a.seqno - b.seqno)
        .map((c) => c.name ?? "<expr>");
      let where: string | null = null;
      if (i.partial === 1) {
        const row = db
          .query("SELECT sql FROM sqlite_master WHERE type='index' AND name = ?")
          .get(i.name) as { sql: string | null } | null;
        const match = row?.sql?.match(/\bWHERE\b([\s\S]+)$/i);
        where = match?.[1] === undefined ? null : normaliseExpr(match[1]);
      }
      indexes.push({ unique: i.unique === 1, columns: indexCols, where });
    }

    out[name] = {
      columns,
      foreignKeys: sortByJson([...fksById.values()]),
      indexes: sortByJson(indexes),
    };
  }
  return out;
}

const UNDECLARED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  // DEFER: `sessions.ip_hash` stays excused until englishstreetventures/osn#2431 lands.
  sessions: ["ip_hash"],
};

function withoutUndeclared(table: string, shape: TableShape): TableShape {
  const gone = new Set(UNDECLARED_COLUMNS[table] ?? []);
  const kept = (columns: readonly string[]) => !columns.some((c) => gone.has(c));
  return {
    columns: Object.fromEntries(Object.entries(shape.columns).filter(([c]) => !gone.has(c))),
    foreignKeys: shape.foreignKeys.filter((fk) => kept(fk.columns)),
    indexes: shape.indexes.filter((idx) => kept(idx.columns)),
  };
}

describe("OSN DDL lockstep", () => {
  it("holds flat .sql migrations and nothing wrangler would skip", () => {
    const others = readdirSync(MIGRATIONS_DIR, { withFileTypes: true }).filter(
      (entry) => !(entry.isFile() && entry.name.endsWith(".sql")),
    );
    expect(others.map((entry) => entry.name)).toEqual([]);
  });

  const chain = snapshot(migratedDb());
  const migrated = Object.fromEntries(
    Object.entries(chain).map(([table, shape]) => [table, withoutUndeclared(table, shape)]),
  );
  const emitted = snapshot(emittedDb());

  it("excuses only columns the migrated database still holds, each nullable or with a default", () => {
    for (const [table, columns] of Object.entries(UNDECLARED_COLUMNS)) {
      for (const column of columns) {
        const shape = chain[table]?.columns[column];
        expect({
          table,
          column,
          present: shape !== undefined,
          insertableWithout: shape !== undefined && (!shape.notNull || shape.default !== null),
        }).toEqual({ table, column, present: true, insertableWithout: true });
      }
    }
  });

  it("covers the same set of tables", () => {
    expect(Object.keys(emitted).toSorted()).toEqual(Object.keys(migrated).toSorted());
  });

  it.each(Object.keys(migrated).toSorted())("table %s has matching columns", (table) => {
    expect(emitted[table]?.columns).toEqual(migrated[table].columns);
  });

  it.each(Object.keys(migrated).toSorted())(
    "table %s has matching indexes and constraints",
    (table) => {
      expect(emitted[table]?.indexes).toEqual(migrated[table].indexes);
    },
  );

  it.each(Object.keys(migrated).toSorted())("table %s has matching foreign keys", (table) => {
    expect(emitted[table]?.foreignKeys).toEqual(migrated[table].foreignKeys);
  });

  it("has the same CHECK constraints, triggers and views on both surfaces", () => {
    const nonTableObjects = (db: Database): string[] =>
      (
        db
          .query(
            "SELECT sql FROM sqlite_master WHERE type IN ('trigger','view') AND sql IS NOT NULL",
          )
          .all() as Array<{ sql: string }>
      )
        .map((r) => normaliseExpr(r.sql))
        .toSorted();
    const checks = (db: Database): string[] =>
      (
        db
          .query("SELECT name, sql FROM sqlite_master WHERE type='table' AND sql IS NOT NULL")
          .all() as Array<{ name: string; sql: string }>
      )
        .flatMap((r) => checkClauses(r.sql).map((clause) => `${r.name}: ${clause}`))
        .toSorted();

    expect(nonTableObjects(emittedDb())).toEqual(nonTableObjects(migratedDb()));
    expect(checks(emittedDb())).toEqual(checks(migratedDb()));
  });
});
