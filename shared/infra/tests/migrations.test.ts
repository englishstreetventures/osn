import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import * as BunServices from "@effect/platform-bun/BunServices";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";

import {
  archivedPlaceholder,
  FREEZE_MIGRATION,
  flattenMigrations,
  migrationFiles,
  migrationHash,
  MigrationsSourceError,
} from "../src/migrations";
import { cloudflareDir } from "./support/cloudflare-dir";

const FIRST = "CREATE TABLE a (id INTEGER);\r\n-- café\r\n";
const SECOND = "CREATE TABLE b (id INTEGER);\n--> statement-breakpoint\n";

function fixture(): { readonly source: string; readonly target: string } {
  const root = mkdtempSync(join(tmpdir(), "migrations-"));
  const source = join(root, "drizzle");
  const files: Readonly<Record<string, string>> = {
    "0001_a.sql": FIRST,
    "0002_b.sql": SECOND,
    "meta/_journal.json": "{}",
    "meta/0001_snapshot.json": "{}",
    "nested/0003_c.sql": "CREATE TABLE c (id INTEGER);\n",
    "README.md": "# migrations\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  const target = join(root, ".generated", "migrations", "cire-db");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "0000_stale.sql"), "DROP TABLE a;\n");
  return { source, target };
}

const listing = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).toSorted();

describe("flattenMigrations", () => {
  test("M1: leaves out meta/_journal.json and every file that is not .sql", () => {
    const { source, target } = fixture();
    flattenMigrations({ source, target });
    const out = listing(target);
    expect(out.filter((path) => path.startsWith("meta") || !path.endsWith(".sql"))).toEqual([]);
  });

  test("M2: leaves out a .sql file in a subdirectory", () => {
    const { source, target } = fixture();
    flattenMigrations({ source, target });
    expect(listing(target)).not.toContain(join("nested", "0003_c.sql"));
    expect(listing(target)).not.toContain("nested");
  });

  test("M3: copies each top-level .sql file under its own name, byte for byte", () => {
    const { source, target } = fixture();
    expect(flattenMigrations({ source, target })).toBe(target);
    expect(listing(target)).toEqual(["0001_a.sql", "0002_b.sql"]);
    for (const name of ["0001_a.sql", "0002_b.sql"]) {
      expect(readFileSync(join(target, name)).equals(readFileSync(join(source, name)))).toBe(true);
    }
  });

  test("M4: removes a file an earlier run left in the target", () => {
    const { source, target } = fixture();
    flattenMigrations({ source, target });
    expect(listing(target)).not.toContain("0000_stale.sql");
  });

  test("M5: refuses a source with no .sql file, or no directory at all", () => {
    const empty = mkdtempSync(join(tmpdir(), "migrations-"));
    writeFileSync(join(empty, "README.md"), "# nothing here\n");
    mkdirSync(join(empty, "meta"));
    writeFileSync(join(empty, "meta", "_journal.json"), "{}");
    const target = join(mkdtempSync(join(tmpdir(), "migrations-")), "out");
    expect(() => flattenMigrations({ source: empty, target })).toThrow(MigrationsSourceError);
    expect(() => flattenMigrations({ source: join(empty, "missing"), target })).toThrow(
      MigrationsSourceError,
    );
  });

  test("M6: refuses a target that overlaps the source or the archive, which emptying it would delete", () => {
    const { source } = fixture();
    for (const target of [join(source, "flat"), source, dirname(source)]) {
      expect(() => flattenMigrations({ source, target })).toThrow(MigrationsSourceError);
    }
    expect(listing(source)).toContain("0001_a.sql");
    const cire = archived();
    for (const target of [join(cire.archive, "flat"), cire.archive]) {
      expect(() =>
        flattenMigrations({ source: cire.source, archive: cire.archive, target }),
      ).toThrow(MigrationsSourceError);
    }
    expect(listing(cire.archive)).toContain("0002_two.sql");
  });
});

function archived(): {
  readonly source: string;
  readonly archive: string;
  readonly target: string;
} {
  const root = mkdtempSync(join(tmpdir(), "migrations-archive-"));
  const source = join(root, "migrations");
  const archive = join(root, "migrations-archive");
  mkdirSync(source);
  mkdirSync(archive);
  writeFileSync(join(source, "0001_initial.sql"), "CREATE TABLE baseline (id INTEGER);\n");
  writeFileSync(join(source, "0082_live.sql"), "﻿ALTER TABLE baseline ADD COLUMN b TEXT;\r\n");
  writeFileSync(join(source, "20261021132850_late.sql"), "CREATE INDEX i ON baseline (b);\n");
  writeFileSync(join(archive, "0001_initial.sql"), "CREATE TABLE original (id INTEGER);\n");
  writeFileSync(join(archive, "0002_two.sql"), "DELETE FROM original;\n");
  writeFileSync(join(archive, "0010_ten.sql"), "DROP TABLE original;\n");
  writeFileSync(join(archive, "README.md"), "# archive\n");
  return { source, archive, target: join(root, ".generated", "migrations", "cire-db") };
}

interface SqlFileModule {
  readonly listSqlFiles: (
    dir: string,
  ) => Effect.Effect<readonly { readonly id: string; readonly hash: string }[], unknown, unknown>;
}

const alchemyListing = async (dir: string) => {
  const path = createRequire(join(cloudflareDir(), "package.json")).resolve(
    "@alchemy.run/sql/SqlFile",
  );
  const { listSqlFiles } = (await import(/* @vite-ignore */ path)) as SqlFileModule;
  return Effect.runPromise(
    listSqlFiles(dir).pipe(Effect.provide(BunServices.layer)) as Effect.Effect<
      readonly { readonly id: string; readonly hash: string }[]
    >,
  );
};

describe("production's migrations: the archive and the freeze", () => {
  test("M7: an archived name the live directory lacks becomes a refusing placeholder, byte for byte", () => {
    const { source, archive, target } = archived();
    flattenMigrations({ source, archive, target });
    for (const name of ["0002_two.sql", "0010_ten.sql"]) {
      expect(readFileSync(join(target, name), "utf8")).toBe(
        `-- ${name} is archived in cire/db/migrations-archive/. Production applied it before Alchemy\n` +
          "-- migrated this database, so its ledger names it and nothing runs this file. Running it\n" +
          "-- means this database's ledger lacks it: refuse, never record it.\n" +
          `SELECT * FROM "${name} was never applied to this database: see cire/db/migrations-archive/README.md";\n`,
      );
      expect(archivedPlaceholder(name)).toBe(readFileSync(join(target, name), "utf8"));
    }
    expect(readFileSync(join(target, "0002_two.sql"), "utf8")).not.toContain("DELETE");
    expect(readFileSync(join(target, "0010_ten.sql"), "utf8")).not.toContain("DROP");
  });

  test("M8: a name both directories hold keeps the live file's bytes", () => {
    const { source, archive, target } = archived();
    flattenMigrations({ source, archive, target });
    expect(readFileSync(join(target, "0001_initial.sql"), "utf8")).toBe(
      "CREATE TABLE baseline (id INTEGER);\n",
    );
    expect(listing(target)).not.toContain("README.md");
  });

  test("M9: migrationFiles lists the flattened directory in Alchemy's order, with Alchemy's hashes", async () => {
    const { source, archive, target } = archived();
    flattenMigrations({ source, archive, freeze: true, target });
    const files = migrationFiles({ source, archive, freeze: true });
    const alchemy = await alchemyListing(target);
    expect(files.map((file) => file.name)).toEqual(alchemy.map((file) => file.id));
    expect(files.map((file) => migrationHash(file.sql))).toEqual(alchemy.map((file) => file.hash));
    expect(Object.fromEntries(files.map((file) => [file.name, file.kind]))).toEqual({
      "0001_initial.sql": "live",
      "0002_two.sql": "archived",
      "0010_ten.sql": "archived",
      "0082_live.sql": "live",
      "20261021132850_late.sql": "live",
      [FREEZE_MIGRATION.name]: "generated",
    });
  });

  test("M10: a missing archive directory is refused before the target is touched", () => {
    const { source, target } = archived();
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "kept.sql"), "SELECT 1;\n");
    const nowhere = join(source, "..", "nowhere");
    expect(() => flattenMigrations({ source, archive: nowhere, target })).toThrow(
      MigrationsSourceError,
    );
    expect(() => migrationFiles({ source, archive: nowhere })).toThrow(MigrationsSourceError);
    expect(listing(target)).toEqual(["kept.sql"]);
  });

  test("M11: freeze writes the one generated file that stops Wrangler writing its ledger; without it, none", () => {
    const { source, target } = archived();
    flattenMigrations({ source, target });
    expect(listing(target)).not.toContain(FREEZE_MIGRATION.name);
    flattenMigrations({ source, freeze: true, target });
    expect(FREEZE_MIGRATION.name).toBe("1000_freeze_wrangler_ledger.sql");
    const files = migrationFiles({ source, freeze: true }).map((file) => file.name);
    expect(files).toEqual([
      "0001_initial.sql",
      "0082_live.sql",
      FREEZE_MIGRATION.name,
      "20261021132850_late.sql",
    ]);
    expect(readFileSync(join(target, FREEZE_MIGRATION.name), "utf8")).toBe(
      "-- Production only: Alchemy migrates this database, so Wrangler's ledger takes no new row.\n" +
        "-- Any wrangler d1 migrations apply against it fails on its ledger INSERT and rolls back.\n" +
        'CREATE TRIGGER IF NOT EXISTS "d1_migrations_frozen" BEFORE INSERT ON "d1_migrations"\n' +
        "BEGIN\n" +
        "  SELECT RAISE(ABORT, 'd1_migrations is frozen: the Alchemy stack migrates this database');\n" +
        "END;\n",
    );
  });
});

function squashed(): {
  readonly source: string;
  readonly longLived: string;
  readonly archive: string;
  readonly target: string;
} {
  const { source, archive, target } = archived();
  const longLived = join(archive, "long-lived");
  mkdirSync(longLived);
  for (const name of ["0001_initial.sql", "0082_live.sql", "20261021132850_late.sql"]) {
    writeFileSync(join(longLived, name), readFileSync(join(source, name)));
  }
  writeFileSync(join(source, "0001_initial.sql"), "CREATE TABLE baseline (id INTEGER, b TEXT);\n");
  for (const name of ["0082_live.sql", "20261021132850_late.sql"]) rmSync(join(source, name));
  writeFileSync(
    join(source, "20261201000000_after.sql"),
    "ALTER TABLE baseline ADD COLUMN c TEXT;\n",
  );
  return { source, longLived, archive, target };
}

const byName = (files: readonly { readonly name: string; readonly sql: string }[]) =>
  Object.fromEntries(files.map((file) => [file.name, file.sql]));

describe("a long-lived database's migrations after a squash", () => {
  test("M12: each long-lived file is handed over byte for byte, the previous baseline in place of the new one; later live files follow", async () => {
    const { source, longLived, target } = squashed();
    flattenMigrations({ source, longLived, target });
    expect(listing(target)).toEqual([
      "0001_initial.sql",
      "0082_live.sql",
      "20261021132850_late.sql",
      "20261201000000_after.sql",
    ]);
    for (const name of ["0001_initial.sql", "0082_live.sql", "20261021132850_late.sql"]) {
      expect(readFileSync(join(target, name)).equals(readFileSync(join(longLived, name)))).toBe(
        true,
      );
    }
    const files = migrationFiles({ source, longLived });
    const alchemy = await alchemyListing(target);
    expect(files.map((file) => file.name)).toEqual(alchemy.map((file) => file.id));
    expect(files.map((file) => migrationHash(file.sql))).toEqual(alchemy.map((file) => file.hash));
    expect(files.every((file) => file.kind === "live")).toBe(true);
  });

  test("M13: production's directory keeps every name and byte it held before the squash, placeholders only for names neither chain holds", () => {
    const { source, longLived, archive } = squashed();
    const before = byName(migrationFiles({ source: longLived, archive, freeze: true }));
    const after = byName(migrationFiles({ source, longLived, archive, freeze: true }));
    for (const [name, sql] of Object.entries(before))
      expect({ name, sql: after[name] }).toEqual({ name, sql });
    expect(Object.keys(after).filter((name) => !(name in before))).toEqual([
      "20261201000000_after.sql",
    ]);
    expect(after["0002_two.sql"]).toBe(archivedPlaceholder("0002_two.sql"));
    expect(after["0001_initial.sql"]).toBe(
      readFileSync(join(longLived, "0001_initial.sql"), "utf8"),
    );
  });

  test("M14: a name both chains hold other than the live directory's first file is refused before the target is touched", () => {
    const { source, longLived, target } = squashed();
    writeFileSync(join(source, "0082_live.sql"), "ALTER TABLE baseline ADD COLUMN b TEXT;\n");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "kept.sql"), "SELECT 1;\n");
    expect(() => migrationFiles({ source, longLived })).toThrow(MigrationsSourceError);
    expect(() => flattenMigrations({ source, longLived, target })).toThrow(/0082_live\.sql/);
    expect(listing(target)).toEqual(["kept.sql"]);
  });

  test("M16: a live directory whose baseline is not named as the long-lived chain's first file is refused, so the baseline never reaches a long-lived database as a new migration", () => {
    const { source, longLived, target } = squashed();
    rmSync(join(source, "0001_initial.sql"));
    writeFileSync(
      join(source, "0002_baseline.sql"),
      "CREATE TABLE baseline (id INTEGER, b TEXT);\n",
    );
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "kept.sql"), "SELECT 1;\n");
    expect(() => migrationFiles({ source, longLived })).toThrow(/0002_baseline\.sql/);
    expect(() => flattenMigrations({ source, longLived, target })).toThrow(MigrationsSourceError);
    expect(listing(target)).toEqual(["kept.sql"]);
  });

  test("M15: a missing long-lived directory, or a target overlapping it, is refused", () => {
    const { source, longLived, archive } = squashed();
    const target = join(mkdtempSync(join(tmpdir(), "migrations-")), "out");
    expect(() =>
      flattenMigrations({ source, longLived: join(archive, "nowhere"), target }),
    ).toThrow(MigrationsSourceError);
    for (const overlap of [join(longLived, "flat"), longLived]) {
      expect(() => flattenMigrations({ source, longLived, target: overlap })).toThrow(
        MigrationsSourceError,
      );
    }
    expect(listing(longLived)).toContain("0082_live.sql");
  });
});
