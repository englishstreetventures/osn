import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(here, "../../src");

const BANNED_PREFIXES = [
  "@effect/opentelemetry",
  "@opentelemetry/sdk-",
  "@opentelemetry/exporter-",
  "@opentelemetry/resources",
  "node:",
];

const BANNED_BARE = new Set([
  "fs",
  "path",
  "os",
  "crypto",
  "http",
  "https",
  "net",
  "tls",
  "stream",
  "zlib",
  "worker_threads",
  "perf_hooks",
  "child_process",
]);

const IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|\*(?:\s+as\s+\w+)?|\w+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+\w+))?)\s*from\s*["']([^"']+)["']/g;
const BARE_IMPORT_RE = /(?:^|\n)\s*import\s*["']([^"']+)["']/g;

const readSource = (file: string): { path: string; source: string } | undefined => {
  for (const candidate of [file, `${file}.ts`, `${file}/index.ts`]) {
    try {
      return { path: candidate, source: readFileSync(candidate, "utf8") };
    } catch {}
  }
  return undefined;
};

const collectImports = (entry: string): { found: Map<string, string>; visited: Set<string> } => {
  const found = new Map<string, string>();
  const visited = new Set<string>();
  const seen = new Set<string>();

  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const resolved = readSource(file);
    if (resolved === undefined) throw new Error(`workerd-safety: cannot read ${file}`);
    seen.add(resolved.path);
    visited.add(resolved.path.slice(srcRoot.length + 1));

    const specifiers: Array<string> = [];
    for (const match of resolved.source.matchAll(IMPORT_RE)) specifiers.push(match[1]!);
    for (const match of resolved.source.matchAll(BARE_IMPORT_RE)) specifiers.push(match[1]!);

    for (const specifier of specifiers) {
      if (specifier.startsWith(".")) {
        walk(resolve(dirname(resolved.path), specifier));
      } else if (!found.has(specifier)) {
        found.set(specifier, resolved.path);
      }
    }
  };

  walk(entry);
  return { found, visited };
};

const banned = (specifier: string): boolean =>
  BANNED_PREFIXES.some((prefix) => specifier.startsWith(prefix)) || BANNED_BARE.has(specifier);

describe("workerd import carve-out", () => {
  const workerEntries = {
    "@shared/observability/tracing": `${srcRoot}/tracing/index.ts`,
    "@shared/observability/logger": `${srcRoot}/logger/index.ts`,
    "@shared/observability/config": `${srcRoot}/config.ts`,
    "@shared/observability/metrics": `${srcRoot}/metrics/index.ts`,
  };

  for (const [subpath, entry] of Object.entries(workerEntries)) {
    it(`${subpath} imports nothing that fails to run on workerd`, () => {
      const offenders = [...collectImports(entry).found]
        .filter(([specifier]) => banned(specifier))
        .map(
          ([specifier, importer]) => `${specifier} (from ${importer.slice(srcRoot.length + 1)})`,
        );

      expect(offenders).toEqual([]);
    });
  }

  it("still finds the Node-only imports when they ARE reachable (guard is not vacuous)", () => {
    const offenders = [...collectImports(`${srcRoot}/index.ts`).found].filter(([specifier]) =>
      banned(specifier),
    );
    expect(offenders.length).toBeGreaterThan(0);
  });

  it("follows a multi-line re-export into the file it names", () => {
    expect([...collectImports(workerEntries["@shared/observability/tracing"]).visited]).toEqual(
      expect.arrayContaining(["tracing/workers.ts"]),
    );
    expect([...collectImports(workerEntries["@shared/observability/metrics"]).visited]).toEqual(
      expect.arrayContaining(["metrics/factory.ts", "metrics/http.ts"]),
    );
  });

  it("the tracing barrel does not re-export the NodeSdk layer module", () => {
    const barrel = readFileSync(`${srcRoot}/tracing/index.ts`, "utf8");
    expect(barrel).not.toMatch(/from\s*["']\.\/layer["']/);
  });
});
