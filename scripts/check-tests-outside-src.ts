#!/usr/bin/env bun

import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const TEST_FILE = /[._](?:test|spec)\./i;

interface Violation {
  readonly path: string;
  readonly kind: "file" | "symlink";
}

async function findTestsUnderSrc(srcDir: string): Promise<readonly Violation[]> {
  async function walk(dir: string): Promise<Violation[]> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT" && dir === srcDir) return [];
      throw err;
    }

    const nested = await Promise.all(
      entries.map(async (entry): Promise<Violation[]> => {
        const path = join(dir, entry.name);
        if (entry.isSymbolicLink()) return [{ path, kind: "symlink" }];
        if (entry.isDirectory()) return walk(path);
        return TEST_FILE.test(entry.name) ? [{ path, kind: "file" }] : [];
      }),
    );
    return nested.flat();
  }

  return (await walk(srcDir)).toSorted((a, b) => a.path.localeCompare(b.path));
}

type Patterns =
  | { readonly ok: true; readonly patterns: readonly string[] }
  | { readonly ok: false };

function workspacePatterns(manifest: unknown): Patterns {
  const field = (manifest as { workspaces?: unknown } | null)?.workspaces;
  const list = Array.isArray(field) ? field : (field as { packages?: unknown } | null)?.packages;
  if (!Array.isArray(list) || !list.every((p) => typeof p === "string")) return { ok: false };
  return { ok: true, patterns: list };
}

function expandWorkspaces(root: string, patterns: readonly string[]): string[] {
  const dirs = new Set<string>();
  for (const pattern of patterns) {
    const glob = new Bun.Glob(`${pattern}/package.json`);
    for (const manifest of glob.scanSync({ cwd: root, onlyFiles: true })) {
      dirs.add(join(manifest, ".."));
    }
  }
  return [...dirs].toSorted();
}

function fail(message: string): never {
  process.stderr.write(`::error::check-tests-outside-src: ${message}\n`);
  process.exit(1);
}

if (import.meta.main) {
  const root = Bun.env.TESTS_OUTSIDE_SRC_ROOT || join(import.meta.dir, "..");

  const read = workspacePatterns(await Bun.file(join(root, "package.json")).json());
  if (!read.ok) {
    fail(
      `${join(root, "package.json")} has no "workspaces" list (or "workspaces.packages" list) of patterns to check.`,
    );
  }
  const negated = read.patterns.filter((p) => p.startsWith("!"));
  if (negated.length > 0) {
    fail(
      `negated workspace patterns (${negated.join(", ")}) are not supported: expanding one would match package.json files across the whole tree. Teach scripts/check-tests-outside-src.ts to subtract them before adding one.`,
    );
  }

  const workspaces = expandWorkspaces(root, read.patterns);
  if (workspaces.length === 0) {
    fail(
      `the workspace patterns (${read.patterns.join(", ")}) matched no directory holding a package.json. Checking zero workspaces and printing success would be a pass that proves nothing.`,
    );
  }

  const found = await Promise.all(
    workspaces.map((workspace) => findTestsUnderSrc(join(root, workspace, "src"))),
  );

  let failed = false;
  for (const [i, workspace] of workspaces.entries()) {
    const srcDir = join(root, workspace, "src");
    for (const { path, kind } of found[i] ?? []) {
      failed = true;
      const rel = relative(root, path);
      const message =
        kind === "symlink"
          ? `${rel} is a symlink under src/. This check does not follow links, so it cannot see whether a test sits behind one. Replace the link with what it points at.`
          : `${rel} is a test file under src/. Tests live in tests/ at the package root, mirroring src/: move it to ${join(workspace, "tests", relative(srcDir, path))}.`;
      process.stderr.write(`::error file=${rel}::${message}\n`);
    }
  }

  if (failed) process.exit(1);
  process.stdout.write(
    `check-tests-outside-src: no test or spec file under src/ in ${workspaces.length} workspaces.\n`,
  );
}
