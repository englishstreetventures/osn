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

/**
 * The chain that runs `<timestamp>_<name>.sql` as its own file, as paths in order,
 * and that file's path. It is the live chain until a squash moves the file to
 * `migrations-archive/long-lived/`; then it is what dev and production run, the
 * long-lived chain and the live migrations after the baseline.
 */
export function chainRunning(name: string): { chain: readonly string[]; path: string } {
  const live = listMigrations(MIGRATIONS_DIR).map((file) => join(MIGRATIONS_DIR, file));
  const runs = (path: string) => path.endsWith(`_${name}.sql`);
  const longLived = join(MIGRATIONS_DIR, "..", "migrations-archive", "long-lived");
  const chain = live.some(runs)
    ? live
    : [...listMigrations(longLived).map((file) => join(longLived, file)), ...live.slice(1)];
  const path = chain.find(runs);
  if (path === undefined) throw new Error(`no migration ${name}`);
  return { chain, path };
}
