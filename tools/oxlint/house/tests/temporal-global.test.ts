import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(dirname(dirname(packageDirectory)));

type Diagnostic = {
  message: string;
  help?: string;
  code: string;
  filename: string;
};

const probeAt = (kind: string): string => `tools/oxlint/house/__temporal-global-probe-${kind}.ts`;
const probes = {
  bare: { path: probeAt("bare"), source: "export const now = Temporal.Now.instant();\n" },
  globalThis: { path: probeAt("global-this"), source: "export const T = globalThis.Temporal;\n" },
  window: { path: probeAt("window"), source: "export const T = window.Temporal;\n" },
  self: { path: probeAt("self"), source: "export const T = self.Temporal;\n" },
  imported: {
    path: probeAt("imported"),
    source:
      'import { Temporal } from "@shared/temporal";\nexport const now = Temporal.Now.instant();\n',
  },
};

let hits: Diagnostic[] = [];

beforeAll(() => {
  for (const { path, source } of Object.values(probes)) writeFileSync(join(repoRoot, path), source);
  const result = Bun.spawnSync({
    cmd: [
      "bunx",
      "--bun",
      "oxlint",
      "-c",
      join(repoRoot, "oxlintrc.json"),
      "--format=json",
      ...Object.values(probes).map(({ path }) => path),
    ],
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  const parsed: { diagnostics?: Diagnostic[] } = JSON.parse(result.stdout.toString());
  hits = (parsed.diagnostics ?? []).filter(
    (d) =>
      d.code === "eslint(no-restricted-globals)" || d.code === "eslint(no-restricted-properties)",
  );
}, 60_000);

afterAll(() => {
  for (const { path } of Object.values(probes)) rmSync(join(repoRoot, path), { force: true });
});

const inFile = (path: string) => hits.filter((d) => d.filename.endsWith(path));

describe("the global Temporal is refused outside @shared/temporal", () => {
  it("refuses a bare Temporal and points at the package", () => {
    const found = inFile(probes.bare.path);
    expect(found.map((d) => d.code)).toEqual(["eslint(no-restricted-globals)"]);
    expect(`${found[0]?.message} ${found[0]?.help ?? ""}`).toContain("@shared/temporal");
  });

  it("refuses globalThis.Temporal, window.Temporal and self.Temporal", () => {
    for (const probe of [probes.globalThis, probes.window, probes.self]) {
      expect(inFile(probe.path).map((d) => d.code)).toEqual(["eslint(no-restricted-properties)"]);
    }
  });

  it("accepts Temporal imported from @shared/temporal", () => {
    expect(inFile(probes.imported.path)).toEqual([]);
  });
});
