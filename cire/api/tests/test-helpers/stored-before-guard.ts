import type { Changes, Database } from "bun:sqlite";

/**
 * Run `write` as a Worker before the value guard `guard` could: with the pair of
 * triggers `<guard>` and `<guard>_update` off, and back on after it. For a test of
 * what reads or edits a row that holds a value the guard now refuses. `write` is
 * synchronous: the pair is back before anything it left pending could run.
 */
export function storedBeforeGuard(
  client: Database,
  guard: string,
  write: () => Changes | void,
): void {
  const pair = client
    .query<{ name: string; sql: string }, [string, string]>(
      "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN (?, ?)",
    )
    .all(guard, `${guard}_update`);
  if (pair.length !== 2) throw new Error(`no trigger pair ${guard}`);
  for (const { name } of pair) client.exec(`DROP TRIGGER ${name}`);
  try {
    write();
  } finally {
    for (const { sql } of pair) client.exec(sql);
  }
}
