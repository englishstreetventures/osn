import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DIR = resolve(import.meta.dirname, "../../../../e2e-artifacts/musubi-ai-connect");

const TIME = /(?:^|_)at$|At$|^day$/;

interface Database {
  prepare(sql: string): { all(): Promise<{ readonly results: readonly unknown[] }> };
}

/** Which rows of a database hold an id, in any column. */
export interface Trace {
  /** Every table looked in. */
  readonly searched: readonly string[];
  /** Of those, each that holds the id, with how many of its rows do. */
  readonly found: Readonly<Record<string, number>>;
}

/** Looks for `id` in every row of every table of `db`. */
export async function traceOf(db: Database, id: string): Promise<Trace> {
  const { results } = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY name",
    )
    .all();
  const searched = results.map((table) => (table as { readonly name: string }).name);
  const counts = await Promise.all(
    searched.map(async (name): Promise<readonly [string, number]> => {
      const rows = await db.prepare(`SELECT * FROM "${name}"`).all();
      return [name, rows.results.filter((row) => JSON.stringify(row).includes(id)).length];
    }),
  );
  return { searched, found: Object.fromEntries(counts.filter(([, count]) => count > 0)) };
}

/** `value` with each id in `names` replaced by its name, and each time left out. */
export function scrubbed(value: unknown, names: Readonly<Record<string, string>>): unknown {
  const text = Object.entries(names).reduce(
    (held, [id, name]) => held.replaceAll(id, `<${name}>`),
    JSON.stringify(value),
  );
  return JSON.parse(text, (key, held: unknown) =>
    TIME.test(key) && typeof held === "number" ? "<time>" : held,
  );
}

/** Writes one product's proof to `e2e-artifacts/musubi-ai-connect/<file>`, whose bytes a rerun repeats. */
export function writeProof(file: "osn.json" | "cire.json", proof: unknown): void {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, file), `${JSON.stringify(proof, null, 2)}\n`);
}
