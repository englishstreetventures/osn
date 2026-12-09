import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const pluginEntry = join(packageDirectory, "index.ts");

type Diagnostic = {
  message: string;
  code: string;
  filename: string;
  labels: { span: { line: number } }[];
};

const fixtures = {
  "peek-function-declaration.ts": `
const cache = new Map();
export function peekCachedTasks(weddingId) {
	return cache.get(weddingId)?.tasks() ?? null;
}
`,
  "peek-arrow-const.ts": `
const cache = new Map();
export const peekCachedTasks = (weddingId) => cache.get(weddingId)?.tasks() ?? null;
`,
  "has-cached.ts": `
const cache = new Map();
export function hasCachedTasks(weddingId) {
	return cache.get(weddingId)?.tasks() != null;
}
`,
  "peek-nested-callback.ts": `
const cache = new Map();
export function peekCachedTaskLists(weddingIds) {
	return weddingIds.map((weddingId) => cache.get(weddingId)?.tasks() ?? null);
}
`,
  "subscribing-form.ts": `
const cache = new Map();
function entryFor(weddingId) {
	let entry = cache.get(weddingId);
	if (!entry) {
		entry = { tasks: () => null };
		cache.set(weddingId, entry);
	}
	return entry;
}
export function tasksAccessor(weddingId) {
	return entryFor(weddingId).tasks;
}
`,
  "different-map-name.ts": `
const otherMap = new Map();
export function readSomething(weddingId) {
	return otherMap.get(weddingId)?.tasks() ?? null;
}
`,
  "broken-reader.ts": `
const cache = new Map();
export function openTaskCount(weddingId) {
	const rows = cache.get(weddingId)?.tasks() ?? null;
	if (rows == null) return null;
	return rows.filter((t) => t.status === "open").length;
}
`,
  "broken-nested-callback.ts": `
const cache = new Map();
export function summarize(weddingIds) {
	return weddingIds.map((weddingId) => cache.get(weddingId)?.tasks() ?? null);
}
`,
  "intermediate-variable-broken.ts": `
const cache = new Map();
export function openTaskCount(weddingId) {
	const entry = cache.get(weddingId);
	return entry?.tasks() ?? null;
}
`,
  "guarded-non-optional-broken.ts": `
const cache = new Map();
export function readAfterGuard(weddingId) {
	const entry = cache.get(weddingId);
	if (!entry) return null;
	return entry.tasks();
}
`,
  "intermediate-variable-guarded-setter.ts": `
const cache = new Map();
export function patchCachedEvent(weddingId, patch) {
	const entry = cache.get(weddingId);
	if (!entry) return;
	entry.setEvents((rows) => (rows == null ? rows : patch(rows)));
}
`,
  "nested-peek-arrow-broken.ts": `
const cache = new Map();
export function openTaskCount(weddingId) {
	const peekCachedRows = () => cache.get(weddingId)?.tasks();
	return peekCachedRows()?.length ?? null;
}
`,
  "peek-cached-reactively-name-heuristic.ts": `
const cache = new Map();
export function peekCachedTasksReactively(weddingId) {
	return cache.get(weddingId)?.tasks() ?? null;
}
`,
  "known-limit-aliased-cache.ts": `
const cache = new Map();
export function readViaAlias(weddingId) {
	const c = cache;
	return c.get(weddingId)?.tasks() ?? null;
}
`,
  "known-limit-computed-accessor.ts": `
const cache = new Map();
export function readViaComputedAccessor(weddingId) {
	return cache.get(weddingId)?.["tasks"]() ?? null;
}
`,
} as const;

let fixtureDirectory: string;

function lintFixtures(): Diagnostic[] {
  const result = Bun.spawnSync({
    cmd: [
      "bunx",
      "--bun",
      "oxlint",
      "-c",
      join(fixtureDirectory, "oxlintrc.json"),
      "--format=json",
      ".",
    ],
    cwd: fixtureDirectory,
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = result.stdout.toString();
  const parsed: { diagnostics?: Diagnostic[] } = JSON.parse(stdout);
  return parsed.diagnostics ?? [];
}

function reportedFiles(diagnostics: Diagnostic[]): string[] {
  return [...new Set(diagnostics.map((d) => d.filename.split("/").at(-1) ?? ""))].toSorted();
}

function diagnosticFor(diagnostics: Diagnostic[], filename: string): Diagnostic | undefined {
  return diagnostics.find((d) => d.filename.endsWith(filename));
}

describe("house/no-non-subscribing-store-read", () => {
  let diagnostics: Diagnostic[];

  beforeAll(() => {
    fixtureDirectory = mkdtempSync(join(tmpdir(), "house-store-read-"));
    writeFileSync(
      join(fixtureDirectory, "oxlintrc.json"),
      JSON.stringify({
        plugins: [],
        categories: { correctness: "off" },
        rules: { "house/no-non-subscribing-store-read": "error" },
        jsPlugins: [{ name: "house", specifier: pluginEntry }],
      }),
    );
    for (const [name, source] of Object.entries(fixtures)) {
      writeFileSync(join(fixtureDirectory, name), source);
    }
    diagnostics = lintFixtures();
  });

  afterAll(() => {
    rmSync(fixtureDirectory, { recursive: true, force: true });
  });

  it("reports exactly the broken fixtures, one diagnostic each", () => {
    expect(diagnostics.length).toBe(5);
    expect(reportedFiles(diagnostics)).toEqual([
      "broken-nested-callback.ts",
      "broken-reader.ts",
      "guarded-non-optional-broken.ts",
      "intermediate-variable-broken.ts",
      "nested-peek-arrow-broken.ts",
    ]);
  });

  it("stays silent on every deliberate, exempt, or known-limit fixture", () => {
    const silent = [
      "peek-function-declaration.ts",
      "peek-arrow-const.ts",
      "has-cached.ts",
      "peek-nested-callback.ts",
      "subscribing-form.ts",
      "different-map-name.ts",
      "intermediate-variable-guarded-setter.ts",
      "peek-cached-reactively-name-heuristic.ts",
      "known-limit-aliased-cache.ts",
      "known-limit-computed-accessor.ts",
    ];
    for (const filename of silent) {
      expect(diagnosticFor(diagnostics, filename)).toBeUndefined();
    }
  });

  it("reports the direct-chain broken readers at the read, not the declaration", () => {
    expect(diagnosticFor(diagnostics, "broken-reader.ts")?.labels[0]?.span.line).toBe(4);
    expect(diagnosticFor(diagnostics, "broken-nested-callback.ts")?.labels[0]?.span.line).toBe(4);
  });

  it("reports the intermediate-variable escape (item 1) at the split read", () => {
    expect(
      diagnosticFor(diagnostics, "intermediate-variable-broken.ts")?.labels[0]?.span.line,
    ).toBe(5);
  });

  it("reports the guarded non-optional read at the guarded call", () => {
    expect(diagnosticFor(diagnostics, "guarded-non-optional-broken.ts")?.labels[0]?.span.line).toBe(
      6,
    );
  });

  it("reports the nested-local-function escape (item 3) at the read, not the declaration", () => {
    expect(diagnosticFor(diagnostics, "nested-peek-arrow-broken.ts")?.labels[0]?.span.line).toBe(4);
  });

  it("names the accessor and points at the subscribing entryFor(...) form", () => {
    const message = diagnosticFor(diagnostics, "broken-reader.ts")?.message;
    expect(message).toContain("cache.get(weddingId)?.tasks()");
    expect(message).toContain("entryFor(weddingId).tasks()");
    expect(message).toContain("peekCached*");
    expect(message).toContain("hasCached*");
  });
});
