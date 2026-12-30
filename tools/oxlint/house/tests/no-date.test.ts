import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(dirname(dirname(packageDirectory)));
const pluginEntry = join(packageDirectory, "index.ts");

type Diagnostic = {
  message: string;
  code: string;
  filename: string;
};

const fixtures = {
  "new-date.ts": `
export const now = new Date();
`,
  "new-date-from.ts": `
export const at = (iso: string) => new Date(iso);
`,
  "date-call.ts": `
export const stamp = Date();
`,
  "date-now.ts": `
export const ms = Date.now();
`,
  "date-parse.ts": `
export const ms = Date.parse("2026-12-17T00:00:00Z");
`,
  "date-utc.ts": `
export const ms = Date.UTC(2026, 11, 17);
`,
  "date-now-reference.ts": `
export const clock = { now: Date.now };
`,
  "global-this-new.ts": `
export const now = new globalThis.Date();
`,
  "global-this-now.ts": `
export const ms = globalThis.Date.now();
`,
  "window-now.ts": `
export const ms = window.Date.now();
`,
  "optional-now.ts": `
export const ms = Date?.now();
`,
  "self-now.ts": `
export const ms = self.Date.now();
`,
  "self-new.ts": `
export const now = new self.Date();
`,
  "destructured-now.ts": `
const { now } = Date;
export const ms = now();
`,
  "destructured-renamed-parse.ts": `
export let read: (text: string) => number;
({ parse: read } = globalThis.Date);
`,
  "default-parameter-now.ts": `
export const ms = ({ now } = Date) => now();
`,
  "reflect-apply.ts": `
export const stamp = Reflect.apply(Date, undefined, []);
`,
  "reflect-construct.ts": `
export const now = Reflect.construct(Date, []);
`,
  "date-type.ts": `
export let at: Date | undefined;
export const isDate = (value: unknown): value is Date => value instanceof Date;
`,
  "instance-method.ts": `
export const ms = (value: { getTime(): number }) => value.getTime();
`,
  "local-binding.ts": `
const Date = { now: () => 0 };
export const ms = Date.now();
export const made = new (class Date {})();
`,
  "other-now.ts": `
export const ms = performance.now();
`,
  "local-self.ts": `
const self = { Date: { now: () => 0 } };
export const ms = self.Date.now();
`,
  "other-destructured.ts": `
const { prototype } = Date;
export const proto = prototype;
export const made = Reflect.construct(Map, []);
`,
} as const;

let fixtureDirectory: string;

function lint(configPath: string, cwd: string, targets: readonly string[]): Diagnostic[] {
  const result = Bun.spawnSync({
    cmd: ["bunx", "--bun", "oxlint", "-c", configPath, "--format=json", ...targets],
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const parsed: { diagnostics?: Diagnostic[] } = JSON.parse(result.stdout.toString());
  return parsed.diagnostics ?? [];
}

const fileOf = (d: Diagnostic): string => d.filename.split("/").at(-1) ?? "";

describe("house/no-date", () => {
  let diagnostics: Diagnostic[];

  beforeAll(() => {
    fixtureDirectory = mkdtempSync(join(tmpdir(), "house-no-date-"));
    writeFileSync(
      join(fixtureDirectory, "oxlintrc.json"),
      JSON.stringify({
        plugins: [],
        categories: { correctness: "off" },
        rules: { "house/no-date": "error" },
        jsPlugins: [{ name: "house", specifier: pluginEntry }],
      }),
    );
    for (const [name, source] of Object.entries(fixtures)) {
      writeFileSync(join(fixtureDirectory, name), source);
    }
    diagnostics = lint(join(fixtureDirectory, "oxlintrc.json"), fixtureDirectory, ["."]);
  });

  afterAll(() => {
    rmSync(fixtureDirectory, { recursive: true, force: true });
  });

  it("reports every way of making a Date or reading the clock through Date, once each", () => {
    expect(diagnostics.map(fileOf).toSorted()).toEqual([
      "date-call.ts",
      "date-now-reference.ts",
      "date-now.ts",
      "date-parse.ts",
      "date-utc.ts",
      "default-parameter-now.ts",
      "destructured-now.ts",
      "destructured-renamed-parse.ts",
      "global-this-new.ts",
      "global-this-now.ts",
      "new-date-from.ts",
      "new-date.ts",
      "optional-now.ts",
      "reflect-apply.ts",
      "reflect-construct.ts",
      "self-new.ts",
      "self-now.ts",
      "window-now.ts",
    ]);
  });

  it("leaves the Date type, instanceof, instance methods and local bindings named Date or self alone", () => {
    const reported = new Set(diagnostics.map(fileOf));
    for (const name of [
      "date-type.ts",
      "instance-method.ts",
      "local-binding.ts",
      "local-self.ts",
      "other-destructured.ts",
      "other-now.ts",
    ]) {
      expect(reported.has(name)).toBe(false);
    }
  });

  it("names the Temporal call to use instead", () => {
    const message = (name: string) => diagnostics.find((d) => fileOf(d) === name)?.message ?? "";
    expect(message("new-date.ts")).toContain("Temporal.Now.instant()");
    expect(message("date-now.ts")).toContain("Temporal.Now.instant().epochMilliseconds");
    expect(message("date-parse.ts")).toContain("Temporal.Instant.from");
    expect(message("new-date.ts")).toContain("@shared/temporal");
  });
});

describe("house/no-date, as the repository configures it", () => {
  const refusedPaths = [
    "tools/stryker/__house-no-date-probe.ts",
    "cire/api/src/__house-no-date-probe.ts",
    "cire/api/scripts/__house-no-date-probe.ts",
    "cire/api/tests/__house-no-date-probe.ts",
    "cire/db/tests/__house-no-date-probe.ts",
    "cire/build-tools/__house-no-date-probe.ts",
    "cire/host/__house-no-date-probe.ts",
    "cire/infra/__house-no-date-probe.ts",
    "cire/invites/__house-no-date-probe.ts",
    "cire/ui/__house-no-date-probe.ts",
    "cire/vendor/__house-no-date-probe.ts",
    "pulse/api/src/__house-no-date-probe.ts",
    "pulse/db/src/__house-no-date-probe.ts",
    "pulse/web/src/__house-no-date-probe.ts",
  ];
  const listedPath = "zap/api/src/__house-no-date-probe.ts";
  const probe = "export const ms = Date.now();\n";
  let tree = "";
  let hits: Diagnostic[] = [];

  beforeAll(() => {
    tree = realpathSync(mkdtempSync(join(tmpdir(), "house-no-date-configured-")));
    cpSync(join(repoRoot, "oxlintrc.json"), join(tree, "oxlintrc.json"));
    mkdirSync(join(tree, "tools"));
    for (const shared of ["node_modules", "tools/oxlint"]) {
      symlinkSync(join(repoRoot, shared), join(tree, shared));
    }
    for (const path of [...refusedPaths, listedPath]) {
      mkdirSync(dirname(join(tree, path)), { recursive: true });
      writeFileSync(join(tree, path), probe);
    }
    hits = lint(join(tree, "oxlintrc.json"), tree, [...refusedPaths, listedPath]).filter(
      (d) => d.code === "house(no-date)",
    );
  }, 60_000);

  afterAll(() => {
    rmSync(tree, { recursive: true, force: true });
  });

  it.each(refusedPaths)("refuses a Date call in %s, a path off the off-list", (path) => {
    expect(hits.filter((d) => d.filename.endsWith(path))).toHaveLength(1);
  });

  it("leaves a path on the off-list alone until its code moves", () => {
    expect(hits.filter((d) => d.filename.endsWith(listedPath))).toEqual([]);
  });
});
