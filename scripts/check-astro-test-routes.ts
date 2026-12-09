#!/usr/bin/env bun

import { readdir, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative } from "node:path";

const TEST_ROUTE = /\.(?:test|spec)\.|fixture/i;
const TEST_OR_SPEC = /\.(?:test|spec)\./i;

export interface TestRoute {
  readonly path: string;
  readonly kind: "file" | "directory" | "symlink";
}

export async function findTestRoutes(pagesDir: string): Promise<readonly TestRoute[]> {
  async function walk(dir: string): Promise<TestRoute[]> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }

    const nested = await Promise.all(
      entries.map(async (entry): Promise<TestRoute[]> => {
        if (entry.name.startsWith("_")) return [];

        const path = join(dir, entry.name);
        if (entry.isSymbolicLink()) return [{ path, kind: "symlink" }];
        if (entry.isDirectory()) {
          return TEST_ROUTE.test(entry.name) ? [{ path, kind: "directory" }] : walk(path);
        }
        return entry.isFile() && TEST_ROUTE.test(entry.name) ? [{ path, kind: "file" }] : [];
      }),
    );
    return nested.flat();
  }

  return (await walk(pagesDir)).toSorted((a, b) => a.path.localeCompare(b.path));
}

const DEFAULT_ASTRO_APPS = [
  "cire/invites",
  "cire/host",
  "cire/vendor",
  "cire/landing",
  "musubi/landing",
  "pulse/landing",
] as const;

const ASTRO_APPS = Bun.env.ASTRO_TEST_ROUTE_APPS?.split(",").filter(Boolean) ?? DEFAULT_ASTRO_APPS;

function resolvePagesDir(app: string): string {
  return isAbsolute(app)
    ? join(app, "src/pages")
    : new URL(`../${app}/src/pages`, import.meta.url).pathname;
}

async function pagesDirIsMissing(pagesDir: string): Promise<boolean> {
  try {
    return !(await stat(pagesDir)).isDirectory();
  } catch {
    return true;
  }
}

if (import.meta.main) {
  if (ASTRO_APPS.length === 0) {
    process.stderr.write(
      "::error::check-astro-test-routes: ASTRO_APPS resolved to an empty list — checking zero apps and printing success would be a vacuous pass, not a clean run.\n",
    );
    process.exit(1);
  }

  const results = await Promise.all(
    ASTRO_APPS.map(async (app) => {
      const pagesDir = resolvePagesDir(app);
      const violations = (await pagesDirIsMissing(pagesDir))
        ? undefined
        : await findTestRoutes(pagesDir);
      return { app, pagesDir, violations };
    }),
  );

  let failed = false;

  for (const { app, pagesDir, violations } of results) {
    if (violations === undefined) {
      failed = true;
      process.stderr.write(
        `::error::check-astro-test-routes: ${app}'s src/pages does not exist at ${pagesDir} — every configured Astro app must have one. If ${app} was renamed, removed, or scripts/ itself moved, fix ASTRO_APPS in scripts/check-astro-test-routes.ts rather than let this pass silently.\n`,
      );
      continue;
    }

    for (const { path, kind } of violations) {
      failed = true;
      const rel = relative(pagesDir, path) + (kind === "directory" ? "/" : "");
      const routed =
        "Astro routes page and endpoint files under src/pages as live routes and ships them in the deployed bundle (a routed test cost cire/invites' Worker 119 KB gzip).";
      const message =
        kind === "symlink"
          ? "is a symlink with no `_` prefix. Astro follows it and routes whatever it points at, which this check cannot see. Replace it with the file or directory it points at. A `_` prefix does not help: check-tests-outside-src.ts refuses any symlink under src/."
          : kind === "file" && TEST_OR_SPEC.test(basename(path))
            ? `is named like a test or spec file and has no \`_\` prefix. ${routed} Rename it if it is a real page; otherwise move it to the package's tests/ directory, mirroring src/. A \`_\` prefix does not help: check-tests-outside-src.ts refuses a test file anywhere under src/.`
            : `is named like a test, spec or fixture ${kind} and has no \`_\` prefix. ${routed} Rename it if it is a real page, prefix it (or an ancestor directory) with \`_\` to exclude it from routing, or move it out of src/pages.`;
      process.stderr.write(`::error::${app}/src/pages/${rel} ${message}\n`);
    }
  }

  if (failed) process.exit(1);
  process.stdout.write(
    "✅ check-astro-test-routes: no test, spec or fixture files routed under any app's src/pages.\n",
  );
}
