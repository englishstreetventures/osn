import type { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

/** cire/db/migrations: the live chain, its baseline and every migration since. */
export const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");

/** The live migration `<timestamp>_<name>.sql`. */
export function fileNamed(name: string): string {
  const file = listMigrations(MIGRATIONS_DIR).find((f) => f.endsWith(`_${name}.sql`));
  if (file === undefined) throw new Error(`no migration ${name}`);
  return file;
}

/** Run one live migration against `db`, a statement at a time. */
export function applyMigration(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}
