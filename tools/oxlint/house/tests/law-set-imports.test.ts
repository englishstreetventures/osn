import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(dirname(dirname(packageDirectory)));

/** One oxlint diagnostic, cut down to the fields these tests assert on. */
type Diagnostic = {
  message: string;
  help?: string;
  code: string;
  severity: string;
  filename: string;
};

// A Bend law set (`<workspace>/laws/<topic>/`) ships in no build: the deploy
// map redeploys nothing for it and it needs no changeset. The root
// oxlintrc.json's `no-restricted-imports` override stops a workspace's `src/`
// importing one (scripts/tests/law-set-references.test.ts covers what oxlint
// does not read). A later override that sets the same rule for an overlapping
// glob replaces it silently, and a mistyped glob matches nothing, so these run
// oxlint with the repository's own config over probes in real workspaces.
describe("no-restricted-imports keeps law sets out of shipped code", () => {
  const PROBE = "__law-set-import-probe.ts";
  const probes = {
    osnSource: `osn/api/src/${PROBE}`,
    cireSource: `cire/api/src/${PROBE}`,
    pulseSource: `pulse/api/src/${PROBE}`,
    osnTests: `osn/api/tests/${PROBE}`,
  };
  // A side-effect import of a model that exists, so the probe type-checks if
  // a concurrent `tsc` happens to see it.
  const source = `import "../laws/account-deletion/model.mjs";\n`;

  let hits: Diagnostic[] = [];

  beforeAll(() => {
    for (const path of Object.values(probes)) writeFileSync(join(repoRoot, path), source);
    const result = Bun.spawnSync({
      cmd: [
        "bunx",
        "--bun",
        "oxlint",
        "-c",
        join(repoRoot, "oxlintrc.json"),
        // The probe's name is gitignored, so it stays out of git and turbo.
        "--no-ignore",
        "--format=json",
        ...Object.values(probes),
      ],
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
    });
    const parsed: { diagnostics?: Diagnostic[] } = JSON.parse(result.stdout.toString());
    hits = (parsed.diagnostics ?? []).filter((d) => d.code === "eslint(no-restricted-imports)");
  }, 60_000);

  afterAll(() => {
    for (const path of Object.values(probes)) rmSync(join(repoRoot, path), { force: true });
  });

  const inFile = (path: string) => hits.filter((d) => d.filename.endsWith(path));

  it("refuses a law-set import in osn-api's src/", () => {
    const found = inFile(probes.osnSource);
    expect(found.map((d) => d.severity)).toEqual(["error"]);
    expect(found[0]?.help).toContain("A Bend law set ships in nothing");
  });

  it("refuses it in another product's src/", () => {
    expect(inFile(probes.cireSource).map((d) => d.severity)).toEqual(["error"]);
  });

  it("refuses it in pulse-api's src/, whose own override repeats the pattern", () => {
    const found = inFile(probes.pulseSource);
    expect(found.map((d) => d.severity)).toEqual(["error"]);
    expect(found[0]?.help).toContain("A Bend law set ships in nothing");
  });

  it("allows the same import from tests/", () => {
    expect(inFile(probes.osnTests)).toEqual([]);
  });
});

// pulse-api reaches OSN over HTTP; of OSN's packages its `src/` imports only
// the display-name rule. The override that says so sits on the same rule as
// the law-set one above, so a probe per specifier shows both the refusal and
// the one import the negated pattern lets through.
describe("no-restricted-imports keeps pulse-api to OSN's display-name rule", () => {
  const PROBE = "__osn-import-probe.ts";
  const probes = {
    root: { path: `pulse/api/src/${PROBE}`, specifier: "@osn/db" },
    schema: { path: `pulse/api/src/lib/${PROBE}`, specifier: "@osn/db/schema" },
    api: { path: `pulse/api/src/services/${PROBE}`, specifier: "@osn/api" },
    rule: { path: `pulse/api/src/routes/${PROBE}`, specifier: "@osn/db/display-name" },
  };

  let hits: Diagnostic[] = [];

  beforeAll(() => {
    for (const { path, specifier } of Object.values(probes)) {
      writeFileSync(join(repoRoot, path), `import "${specifier}";\n`);
    }
    const result = Bun.spawnSync({
      cmd: [
        "bunx",
        "--bun",
        "oxlint",
        "-c",
        join(repoRoot, "oxlintrc.json"),
        // The probe's name is gitignored, so it stays out of git and turbo.
        "--no-ignore",
        "--format=json",
        ...Object.values(probes).map((p) => p.path),
      ],
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
    });
    const parsed: { diagnostics?: Diagnostic[] } = JSON.parse(result.stdout.toString());
    hits = (parsed.diagnostics ?? []).filter((d) => d.code === "eslint(no-restricted-imports)");
  }, 60_000);

  afterAll(() => {
    for (const { path } of Object.values(probes)) rmSync(join(repoRoot, path), { force: true });
  });

  const inFile = (path: string) => hits.filter((d) => d.filename.endsWith(path));

  it.each([
    ["@osn/db", probes.root.path],
    ["@osn/db/schema", probes.schema.path],
    ["@osn/api", probes.api.path],
  ])("refuses %s in pulse-api's src/", (_, path) => {
    const found = inFile(path);
    expect(found.map((d) => d.severity)).toEqual(["error"]);
    expect(found[0]?.help).toContain("pulse-api calls osn-api over HTTP");
  });

  it("allows @osn/db/display-name", () => {
    expect(inFile(probes.rule.path)).toEqual([]);
  });
});
