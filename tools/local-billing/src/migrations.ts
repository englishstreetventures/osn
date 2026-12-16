import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Miniflare } from "miniflare";

import { listMigrations, migrationStatements } from "../../../scripts/migration-files";

type D1 = Awaited<ReturnType<Miniflare["getD1Database"]>>;

/** A migration file D1 refused; nothing of it, and no ledger row for it, was kept. */
export class MigrationFailed extends Error {
  constructor(
    readonly file: string,
    cause: unknown,
  ) {
    super(`migration ${file} failed: ${cause instanceof Error ? cause.message : String(cause)}`, {
      cause,
    });
    this.name = "MigrationFailed";
  }
}

const LEDGER = `CREATE TABLE IF NOT EXISTS d1_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
)`;

/**
 * Applies each `.sql` file in `dir` that `d1_migrations` does not name, in
 * the order wrangler applies them: one D1 batch per file, its ledger row in
 * the same batch, so a file lands whole or not at all. Answers the files it
 * applied.
 */
export async function applyMigrations(db: D1, dir: string): Promise<string[]> {
  await db.prepare(LEDGER).run();
  const done = new Set(
    (
      (await db.prepare("SELECT name FROM d1_migrations").all<{ name: string }>()).results ?? []
    ).map((row) => row.name),
  );
  const applied: string[] = [];
  for (const file of listMigrations(dir)) {
    if (done.has(file)) continue;
    const statements = migrationStatements(readFileSync(join(dir, file), "utf8"));
    try {
      // oxlint-disable-next-line no-await-in-loop -- each file applies after the one before it, as wrangler applies them
      await db.batch([
        ...statements.map((statement) => db.prepare(statement)),
        db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").bind(file),
      ]);
    } catch (error) {
      throw new MigrationFailed(file, error);
    }
    applied.push(file);
  }
  return applied;
}
