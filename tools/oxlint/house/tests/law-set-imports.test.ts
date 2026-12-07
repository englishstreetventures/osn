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
const LAW_PROBE = "__law-set-import-probe.ts";
// A side-effect import of a model that exists, so the probe type-checks if
// a concurrent `tsc` happens to see it.
const lawImport = `import "../laws/account-deletion/model.mjs";\n`;
const lawProbes = {
  osnSource: `osn/api/src/${LAW_PROBE}`,
  cireSource: `cire/api/src/${LAW_PROBE}`,
  pulseSource: `pulse/api/src/${LAW_PROBE}`,
  osnTests: `osn/api/tests/${LAW_PROBE}`,
};

// pulse-api reaches OSN over HTTP; of OSN's packages its `src/` imports only
// the display-name rule. The override that says so sits on the same rule as
// the law-set one, so a probe per specifier shows both the refusal and the
// one import the negated pattern lets through.
const OSN_PROBE = "__osn-import-probe.ts";
const osnProbes = {
  root: { path: `pulse/api/src/${OSN_PROBE}`, specifier: "@osn/db" },
  schema: { path: `pulse/api/src/lib/${OSN_PROBE}`, specifier: "@osn/db/schema" },
  api: { path: `pulse/api/src/services/${OSN_PROBE}`, specifier: "@osn/api" },
  rule: { path: `pulse/api/src/routes/${OSN_PROBE}`, specifier: "@osn/db/display-name" },
};

const probeFiles: [path: string, source: string][] = [
  ...Object.values(lawProbes).map((path): [string, string] => [path, lawImport]),
  ...Object.values(osnProbes).map(({ path, specifier }): [string, string] => [
    path,
    `import "${specifier}";\n`,
  ]),
];

let hits: Diagnostic[] = [];

// One oxlint run over every probe; each `describe` reads its own files' hits.
beforeAll(() => {
  for (const [path, source] of probeFiles) writeFileSync(join(repoRoot, path), source);
  const result = Bun.spawnSync({
    cmd: [
      "bunx",
      "--bun",
      "oxlint",
      "-c",
      join(repoRoot, "oxlintrc.json"),
      // The probes' names are gitignored, so they stay out of git and turbo.
      "--no-ignore",
      "--format=json",
      ...probeFiles.map(([path]) => path),
    ],
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  const parsed: { diagnostics?: Diagnostic[] } = JSON.parse(result.stdout.toString());
  hits = (parsed.diagnostics ?? []).filter((d) => d.code === "eslint(no-restricted-imports)");
}, 60_000);

afterAll(() => {
  for (const [path] of probeFiles) rmSync(join(repoRoot, path), { force: true });
});

const inFile = (path: string) => hits.filter((d) => d.filename.endsWith(path));

describe("no-restricted-imports keeps law sets out of shipped code", () => {
  it("refuses a law-set import in osn-api's src/", () => {
    const found = inFile(lawProbes.osnSource);
    expect(found.map((d) => d.severity)).toEqual(["error"]);
    expect(found[0]?.help).toContain("A Bend law set ships in nothing");
  });

  it("refuses it in another product's src/", () => {
    expect(inFile(lawProbes.cireSource).map((d) => d.severity)).toEqual(["error"]);
  });

  it("refuses it in pulse-api's src/, whose own override repeats the pattern", () => {
    const found = inFile(lawProbes.pulseSource);
    expect(found.map((d) => d.severity)).toEqual(["error"]);
    expect(found[0]?.help).toContain("A Bend law set ships in nothing");
  });

  it("allows the same import from tests/", () => {
    expect(inFile(lawProbes.osnTests)).toEqual([]);
  });
});

describe("no-restricted-imports keeps pulse-api to OSN's display-name rule", () => {
  it.each([
    ["@osn/db", osnProbes.root.path],
    ["@osn/db/schema", osnProbes.schema.path],
    ["@osn/api", osnProbes.api.path],
  ])("refuses %s in pulse-api's src/", (_, path) => {
    const found = inFile(path);
    expect(found.map((d) => d.severity)).toEqual(["error"]);
    expect(found[0]?.help).toContain("pulse-api calls osn-api over HTTP");
  });

  it("allows @osn/db/display-name", () => {
    expect(inFile(osnProbes.rule.path)).toEqual([]);
  });
});
