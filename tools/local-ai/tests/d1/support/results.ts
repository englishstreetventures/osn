import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../../../src/bundle";

const DIR = join(REPO_ROOT, "e2e-artifacts/musubi-ai");
const FILE = join(DIR, "results.json");

const RANDOM_IDS: ReadonlySet<string> = new Set([
  "attempt",
  "call_id",
  "fund",
  "fund_id",
  "id",
  "permission",
  "permission_id",
]);

const TIMES: ReadonlySet<string> = new Set([
  "asOf",
  "as_of",
  "at",
  "createdAt",
  "created_at",
  "day",
  "endedAt",
  "ended_at",
  "endsAt",
  "ends_at",
  "startsAt",
  "starts_at",
]);

function scrub(value: unknown): unknown {
  const names = new Map<string, string>();
  const nameOf = (id: string) => {
    const name = names.get(id) ?? `<id ${names.size + 1}>`;
    names.set(id, name);
    return name;
  };
  return JSON.parse(
    JSON.stringify(value, (key, held: unknown) => {
      if (held === null) return null;
      if (TIMES.has(key)) return "<time>";
      return RANDOM_IDS.has(key) && typeof held === "string" ? nameOf(held) : held;
    }),
  );
}

const caseNumber = (name: string) => Number.parseInt(name.slice(1), 10);

rmSync(FILE, { force: true });
const written = new Map<string, unknown>();

/**
 * Writes one case's record into `e2e-artifacts/musubi-ai/results.json` under
 * its name, with ids replaced by their order of appearance and times left
 * out, so two runs write the same bytes. The file holds the cases of this run
 * alone, so none that was renamed or removed stays in it.
 */
export function writeResult(name: string, record: unknown): void {
  written.set(name, scrub(record));
  const all = [...written].toSorted(
    ([a], [b]) => caseNumber(a) - caseNumber(b) || (a < b ? -1 : 1),
  );
  mkdirSync(DIR, { recursive: true });
  writeFileSync(FILE, `${JSON.stringify(Object.fromEntries(all), null, 2)}\n`);
}
