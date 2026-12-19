import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import * as cireSchema from "@cire/db";
import { is } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { getTableConfig, SQLiteDialect, SQLiteTable } from "drizzle-orm/sqlite-core";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import { DDL } from "../../src/db/setup";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");
const ARCHIVE_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations-archive");
const LONG_LIVED_DIR = join(ARCHIVE_DIR, "long-lived");

type ColumnShape = {
  type: string;
  notNull: boolean;
  default: string | null;
  pk: number;
};
type ForeignKeyShape = {
  columns: string[];
  references: string;
  refColumns: string[];
  onUpdate: string;
  onDelete: string;
};
type IndexShape = { unique: boolean; columns: string[]; where: string | null };
type TableShape = {
  columns: Record<string, ColumnShape>;
  foreignKeys: ForeignKeyShape[];
  indexes: IndexShape[];
  checks: string[];
};
type SchemaSnapshot = {
  tables: Record<string, TableShape>;
  nonTableObjects: Array<{ type: string; name: string; sql: string }>;
};

const normalizeExpr = (raw: string): string =>
  raw.replaceAll(/[`"]/g, "").replaceAll(/\s+/g, " ").trim().replace(/;$/, "").toLowerCase();

const sortByJson = <T>(items: T[]): T[] =>
  items.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

const checkEntry = (name: string | undefined, expr: string): string =>
  `${name ?? "<unnamed>"}: ${normalizeExpr(expr)}`;

function extractChecks(tableSql: string): string[] {
  const checks: string[] = [];
  const re = /(?:\bCONSTRAINT\s+[`"]?(\w+)[`"]?\s+)?\bCHECK\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tableSql))) {
    let depth = 1;
    let i = match.index + match[0].length;
    const start = i;
    while (i < tableSql.length && depth > 0) {
      if (tableSql[i] === "(") depth += 1;
      else if (tableSql[i] === ")") depth -= 1;
      i += 1;
    }
    checks.push(checkEntry(match[1], tableSql.slice(start, i - 1)));
  }
  return checks.toSorted();
}

function snapshotSchema(db: Database): SchemaSnapshot {
  const tables = db
    .query(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all() as Array<{ name: string; sql: string }>;

  const snapshot: Record<string, TableShape> = {};
  for (const table of tables) {
    const columns: Record<string, ColumnShape> = {};
    const columnRows = db.query(`PRAGMA table_info("${table.name}")`).all() as Array<{
      name: string;
      type: string;
      notnull: number;
      dflt_value: string | number | null;
      pk: number;
    }>;
    for (const col of columnRows) {
      columns[col.name] = {
        type: col.type.toLowerCase(),
        notNull: col.notnull === 1 || col.pk > 0,
        default: col.dflt_value === null ? null : normalizeExpr(String(col.dflt_value)),
        pk: col.pk,
      };
    }

    const fkRows = db.query(`PRAGMA foreign_key_list("${table.name}")`).all() as Array<{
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

    const indexRows = db.query(`PRAGMA index_list("${table.name}")`).all() as Array<{
      name: string;
      unique: number;
      origin: string;
      partial: number;
    }>;
    const indexes: IndexShape[] = [];
    for (const idx of indexRows) {
      if (idx.origin === "pk") continue;
      const cols = (
        db.query(`PRAGMA index_info("${idx.name}")`).all() as Array<{
          seqno: number;
          name: string | null;
        }>
      )
        .toSorted((a, b) => a.seqno - b.seqno)
        .map((c) => c.name ?? "<expr>");
      let where: string | null = null;
      if (idx.partial === 1) {
        const row = db
          .query("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?")
          .get(idx.name) as { sql: string } | null;
        const whereMatch = row?.sql.match(/\bWHERE\b([\s\S]+)$/i);
        where = whereMatch?.[1] === undefined ? null : normalizeExpr(whereMatch[1]);
      }
      indexes.push({ unique: idx.unique === 1, columns: cols, where });
    }

    snapshot[table.name] = {
      columns,
      foreignKeys: sortByJson([...fksById.values()]),
      indexes: sortByJson(indexes),
      checks: extractChecks(table.sql),
    };
  }

  const nonTableObjects = (
    db
      .query(
        "SELECT type, name, sql FROM sqlite_master WHERE type IN ('trigger', 'view') ORDER BY type, name",
      )
      .all() as Array<{ type: string; name: string; sql: string }>
  ).map((o) => ({ type: o.type, name: o.name, sql: normalizeExpr(o.sql) }));

  return { tables: snapshot, nonTableObjects };
}

const migrationFiles = (): string[] => listMigrations(MIGRATIONS_DIR);
const archiveFiles = (): string[] => listMigrations(ARCHIVE_DIR);
const longLivedFiles = (): string[] => listMigrations(LONG_LIVED_DIR);
const numberOf = (file: string): number => Number.parseInt(file.split("_")[0]!, 10);

function applyChain(dir: string, files: readonly string[]): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of files) {
    try {
      for (const statement of migrationStatements(readFileSync(join(dir, file), "utf8"))) {
        db.exec(statement);
      }
    } catch (cause) {
      throw new Error(`migration ${file} failed to apply cleanly on sqlite`, { cause });
    }
  }
  return db;
}

const applyMigrations = (): Database => applyChain(MIGRATIONS_DIR, migrationFiles());

function storedSchema(db: Database): string[] {
  try {
    return (
      db
        .query(
          "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'",
        )
        .all() as Array<{ type: string; name: string; sql: string }>
    )
      .map((o) => `${o.type} ${o.name}: ${o.sql}`)
      .toSorted();
  } finally {
    db.close();
  }
}

function applyMirrorDdl(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(DDL);
  return db;
}

const dialect = new SQLiteDialect();

const sqlLiteral = (value: unknown): string => {
  if (typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  return dialect.sqlToQuery(value as SQL).sql;
};

function snapshotDrizzleTable(table: SQLiteTable): { name: string; shape: TableShape } {
  const config = getTableConfig(table);

  const pkOrdinal = new Map<string, number>();
  const compositePk = config.primaryKeys[0];
  if (compositePk) {
    compositePk.columns.forEach((col, i) => pkOrdinal.set(col.name, i + 1));
  }
  for (const col of config.columns) {
    if (col.primary) pkOrdinal.set(col.name, 1);
  }

  const columns: Record<string, ColumnShape> = {};
  const indexes: IndexShape[] = [];
  for (const col of config.columns) {
    columns[col.name] = {
      type: col.getSQLType().toLowerCase(),
      notNull: col.notNull || (pkOrdinal.get(col.name) ?? 0) > 0,
      default:
        col.hasDefault && col.default !== undefined ? normalizeExpr(sqlLiteral(col.default)) : null,
      pk: pkOrdinal.get(col.name) ?? 0,
    };
    if (col.isUnique) indexes.push({ unique: true, columns: [col.name], where: null });
  }

  for (const idx of config.indexes) {
    indexes.push({
      unique: idx.config.unique,
      columns: idx.config.columns.map((c) =>
        "name" in c ? (c as { name: string }).name : "<expr>",
      ),
      where: idx.config.where ? normalizeExpr(dialect.sqlToQuery(idx.config.where).sql) : null,
    });
  }

  const foreignKeys: ForeignKeyShape[] = config.foreignKeys.map((fk) => {
    const ref = fk.reference();
    return {
      columns: ref.columns.map((c) => c.name),
      references: getTableConfig(ref.foreignTable).name,
      refColumns: ref.foreignColumns.map((c) => c.name),
      onUpdate: fk.onUpdate ?? "no action",
      onDelete: fk.onDelete ?? "no action",
    };
  });

  return {
    name: config.name,
    shape: {
      columns,
      foreignKeys: sortByJson(foreignKeys),
      indexes: sortByJson(indexes),
      checks: config.checks
        .map((c) => checkEntry(c.name, dialect.sqlToQuery(c.value).sql))
        .toSorted(),
    },
  };
}

function asDrizzleTable(v: unknown): SQLiteTable | undefined {
  return is(v, SQLiteTable) ? v : undefined;
}
const drizzleTables = Object.values(cireSchema)
  .map(asDrizzleTable)
  .filter((v): v is SQLiteTable => v !== undefined);

function snapshotAndClose(db: Database): SchemaSnapshot {
  try {
    return snapshotSchema(db);
  } finally {
    db.close();
  }
}

const migrated = snapshotAndClose(applyMigrations());

describe("lockstep: migrations chain", () => {
  it("holds flat .sql migrations and nothing wrangler would skip", () => {
    const others = readdirSync(MIGRATIONS_DIR, { withFileTypes: true }).filter(
      (entry) => !(entry.isFile() && entry.name.endsWith(".sql")),
    );
    expect(others.map((entry) => entry.name)).toEqual([]);
  });

  it("gives every migration a statement to run", () => {
    const empty = migrationFiles().filter(
      (file) => migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8")).length === 0,
    );
    expect(empty).toEqual([]);
  });

  it("leaves no __keep_* snapshot tables behind (rebuild recovery cleanup)", () => {
    expect(Object.keys(migrated.tables).filter((t) => t.startsWith("__keep_"))).toEqual([]);
  });

  it("keeps the squash baseline named 0001_initial.sql", () => {
    expect(migrationFiles()[0]).toBe("0001_initial.sql");
  });

  it("archives the original chain, numbered 0001 to 0081", () => {
    expect(archiveFiles().map(numberOf)).toEqual(Array.from({ length: 81 }, (_, i) => i + 1));
  });

  it("archives the long-lived chain: the previous baseline, 0082 to 0091, then timestamped files", () => {
    const files = longLivedFiles();
    expect(files[0]).toBe("0001_initial.sql");
    const numbered = files.slice(1).filter((f) => !/^\d{14}_/.test(f));
    expect(numbered.map(numberOf)).toEqual(Array.from({ length: 10 }, (_, i) => i + 82));
    expect(files.slice(1 + numbered.length).every((f) => /^\d{14}_/.test(f))).toBe(true);
  });

  it("reuses no migration number or name either archive already spent", () => {
    const spent = new Set([...archiveFiles(), ...longLivedFiles()].map(numberOf));
    const held = new Set(longLivedFiles());
    const reused = migrationFiles()
      .slice(1)
      .filter((f) => spent.has(numberOf(f)) || held.has(f));
    expect(reused).toEqual([]);
  });
});

describe("lockstep: the baseline ↔ the archived chains", () => {
  it("builds exactly what the long-lived chain builds, as dev built it", () => {
    expect(storedSchema(applyChain(MIGRATIONS_DIR, ["0001_initial.sql"]))).toEqual(
      storedSchema(applyChain(LONG_LIVED_DIR, longLivedFiles())),
    );
  });

  it("builds exactly what the original chain and then the long-lived migrations build, as production built it", () => {
    const db = applyChain(ARCHIVE_DIR, archiveFiles());
    for (const file of longLivedFiles().slice(1)) {
      for (const statement of migrationStatements(
        readFileSync(join(LONG_LIVED_DIR, file), "utf8"),
      )) {
        db.exec(statement);
      }
    }
    expect(storedSchema(applyChain(MIGRATIONS_DIR, ["0001_initial.sql"]))).toEqual(
      storedSchema(db),
    );
  });

  it("keeps a previous baseline that builds exactly what the original chain builds", () => {
    expect(storedSchema(applyChain(LONG_LIVED_DIR, ["0001_initial.sql"]))).toEqual(
      storedSchema(applyChain(ARCHIVE_DIR, archiveFiles())),
    );
  });
});

describe("lockstep: setup.ts test DDL ↔ migrated D1 shape", () => {
  const mirror = snapshotAndClose(applyMirrorDdl());

  it("declares the same set of tables", () => {
    expect(Object.keys(mirror.tables).toSorted()).toEqual(Object.keys(migrated.tables).toSorted());
  });

  it("declares the same triggers and views", () => {
    expect(mirror.nonTableObjects).toEqual(migrated.nonTableObjects);
  });

  for (const tableName of Object.keys(migrated.tables).toSorted()) {
    it(`mirrors "${tableName}" exactly`, () => {
      expect({ table: tableName, ...mirror.tables[tableName] }).toEqual({
        table: tableName,
        ...migrated.tables[tableName],
      });
    });
  }
});

const UNDECLARED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  guests: ["email_confirm_after"],
  tasks: ["assigned_host_id"],
};

const UNDECLARED_TABLES: readonly string[] = ["email_confirmations"];

function withoutUndeclared(table: string, shape: TableShape): TableShape {
  const gone = new Set(UNDECLARED_COLUMNS[table] ?? []);
  const kept = (columns: readonly string[]) => !columns.some((c) => gone.has(c));
  return {
    columns: Object.fromEntries(Object.entries(shape.columns).filter(([c]) => !gone.has(c))),
    foreignKeys: shape.foreignKeys.filter((fk) => kept(fk.columns)),
    indexes: shape.indexes.filter((idx) => kept(idx.columns)),
    checks: shape.checks,
  };
}

describe("lockstep: Drizzle schema.ts ↔ migrated D1 shape", () => {
  it("declares the same set of tables", () => {
    expect(
      [...drizzleTables.map((t) => getTableConfig(t).name), ...UNDECLARED_TABLES].toSorted(),
    ).toEqual(Object.keys(migrated.tables).toSorted());
  });

  for (const table of drizzleTables) {
    const { name, shape } = snapshotDrizzleTable(table);
    it(`mirrors "${name}" exactly`, () => {
      const expected = migrated.tables[name];
      expect({ table: name, ...shape }).toEqual({
        table: name,
        ...(expected && withoutUndeclared(name, expected)),
      });
    });
  }

  it("excuses only tables the migrated database still holds and nothing declares", () => {
    const declared = new Set(drizzleTables.map((t) => getTableConfig(t).name));
    for (const table of UNDECLARED_TABLES) {
      expect({
        table,
        present: migrated.tables[table] !== undefined,
        declared: declared.has(table),
      }).toEqual({ table, present: true, declared: false });
    }
  });

  it("excuses only columns the migrated database still holds, each nullable or with a default", () => {
    for (const [table, columns] of Object.entries(UNDECLARED_COLUMNS)) {
      for (const column of columns) {
        const shape = migrated.tables[table]?.columns[column];
        expect({
          table,
          column,
          present: shape !== undefined,
          insertableWithout: shape !== undefined && (!shape.notNull || shape.default !== null),
        }).toEqual({ table, column, present: true, insertableWithout: true });
      }
    }
  });
});

describe("migration 0037: rsvps gains consent_source", () => {
  it("adds consent_source (NOT NULL DEFAULT 'guest') to rsvps after the full chain", () => {
    const col = migrated.tables.rsvps?.columns.consent_source;
    expect(col).toBeDefined();
    expect(col?.type).toBe("text");
    expect(col?.notNull).toBe(true);
    expect(col?.default).toBe("'guest'");
  });

  it("back-fills legacy rsvps rows as 'guest' (the guest form was the only pre-0037 writer)", () => {
    const files = archiveFiles();
    const cut = files.indexOf("0037_rsvp_consent_source.sql");
    expect(cut).toBeGreaterThan(0);

    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    for (const file of files.slice(0, cut)) {
      db.exec(readFileSync(join(ARCHIVE_DIR, file), "utf8"));
    }
    db.exec(
      "INSERT INTO weddings (id, slug, display_name, owner_osn_profile_id, created_at, updated_at)" +
        " VALUES ('wed_r', 'r', 'R', 'usr_o', 0, 0);",
    );
    db.exec(
      "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at)" +
        " VALUES ('fam_r', 'wed_r', 'RRR-AAA-0000', 'R', 0, 0);",
    );
    db.exec(
      "INSERT INTO guests (id, family_id, first_name, sort_order, created_at, updated_at)" +
        " VALUES ('g_r', 'fam_r', 'Rae', 0, 0, 0);",
    );
    db.exec(
      "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, sort_order)" +
        " VALUES ('e_r', 'wed_r', 'e', 'E', '2027-01-01T00:00:00+00:00', '2027-01-01T02:00:00+00:00', 'Australia/Sydney', 0);",
    );
    db.exec(
      "INSERT INTO rsvps (id, guest_id, event_id, status, created_at)" +
        " VALUES ('r_legacy', 'g_r', 'e_r', 'attending', 0);",
    );

    db.exec(readFileSync(join(ARCHIVE_DIR, "0037_rsvp_consent_source.sql"), "utf8"));

    const row = db.query("SELECT consent_source FROM rsvps WHERE id = 'r_legacy'").get() as {
      consent_source: string;
    } | null;
    db.close();
    expect(row?.consent_source).toBe("guest");
  });
});

describe("data migration 0031: wedding_hosts role 'host' → 'editor'", () => {
  it("rewrites pre-0031 seats to editor and leaves editor/viewer untouched", () => {
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    const files = archiveFiles();
    const cut = files.indexOf("0031_wedding_host_roles.sql");
    expect(cut).toBeGreaterThan(0);

    for (const file of files.slice(0, cut)) {
      db.exec(readFileSync(join(ARCHIVE_DIR, file), "utf8"));
    }
    db.exec(
      "INSERT INTO weddings (id, slug, display_name, owner_osn_profile_id, created_at, updated_at)" +
        " VALUES ('wed_m', 'm', 'M', 'usr_o', 0, 0);",
    );
    db.exec(
      "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, created_at)" +
        " VALUES ('whost_legacy', 'wed_m', 'usr_a', 'usr_o', 0);",
    );
    db.exec(
      "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at)" +
        " VALUES ('whost_v', 'wed_m', 'usr_b', 'usr_o', 'viewer', 0);",
    );

    for (const file of files.slice(cut)) {
      db.exec(readFileSync(join(ARCHIVE_DIR, file), "utf8"));
    }
    const roles = db
      .query(
        "SELECT id, role FROM wedding_hosts WHERE id IN ('whost_legacy', 'whost_v') ORDER BY id",
      )
      .all() as Array<{
      id: string;
      role: string;
    }>;
    db.close();
    expect(roles).toEqual([
      { id: "whost_legacy", role: "editor" },
      { id: "whost_v", role: "viewer" },
    ]);
  });
});
