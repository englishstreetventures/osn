#!/usr/bin/env bun

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const ARTIFACT = /^([0-9a-f]{16})(?:[-.]|$)/i;

/**
 * Collects the active task hashes from every Turborepo `--summarize` JSON file
 * in `runsDir`. Malformed files are ignored so a partial write never aborts
 * cache pruning.
 */
export function activeHashesFromRuns(runsDir: string): ReadonlySet<string> {
  const hashes = new Set<string>();
  if (!existsSync(runsDir)) return hashes;
  for (const entry of readdirSync(runsDir)) {
    if (!entry.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(runsDir, entry), "utf8")) as {
        readonly tasks?: readonly { readonly hash?: unknown }[];
      };
      for (const task of parsed.tasks ?? []) {
        if (typeof task.hash === "string" && /^[0-9a-f]{16}$/i.test(task.hash)) {
          hashes.add(task.hash.toLowerCase());
        }
      }
    } catch {
      continue;
    }
  }
  return hashes;
}

/** Result of pruning a Turborepo cache directory. */
export interface PruneResult {
  readonly keptFiles: number;
  readonly removedFiles: number;
  readonly freedBytes: number;
  readonly skipped: boolean;
}

/**
 * Removes Turborepo cache artifacts in `cacheDir` whose hash is not in any run
 * summary under `runsDir`, then clears `runsDir` so summaries are not stored
 * inside the uploaded cache. When `runsDir` yields no active hashes, nothing is
 * deleted (fail-safe against wiping a cache if `--summarize` did not run).
 */
export function pruneTurboCache(cacheDir: string, runsDir: string): PruneResult {
  const active = activeHashesFromRuns(runsDir);
  if (active.size === 0) {
    return { keptFiles: 0, removedFiles: 0, freedBytes: 0, skipped: true };
  }
  let keptFiles = 0;
  let removedFiles = 0;
  let freedBytes = 0;
  if (existsSync(cacheDir)) {
    for (const entry of readdirSync(cacheDir)) {
      const match = ARTIFACT.exec(entry);
      if (match === null) continue;
      const hash = (match[1] ?? "").toLowerCase();
      if (active.has(hash)) {
        keptFiles += 1;
        continue;
      }
      const target = join(cacheDir, entry);
      try {
        const size = statSync(target).size;
        rmSync(target, { force: true });
        removedFiles += 1;
        freedBytes += size;
      } catch {
        continue;
      }
    }
  }
  rmSync(runsDir, { recursive: true, force: true });
  return { keptFiles, removedFiles, freedBytes, skipped: false };
}

if (import.meta.main) {
  const cacheDir = process.argv[2] ?? ".turbo/cache";
  const runsDir = process.argv[3] ?? ".turbo/runs";
  const result = pruneTurboCache(cacheDir, runsDir);
  if (result.skipped) {
    process.stdout.write(
      `prune-turbo-cache: no run summaries in ${runsDir}; left ${cacheDir} untouched\n`,
    );
  } else {
    const mb = (result.freedBytes / 1_000_000).toFixed(1);
    process.stdout.write(
      `prune-turbo-cache: kept ${result.keptFiles} files, removed ${result.removedFiles} stale files (${mb} MB) from ${cacheDir}\n`,
    );
  }
}
