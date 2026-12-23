import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
  const rootConfig = join(repoRoot, "oxlintrc.json");
  const newPath = "tools/oxlint/house/__house-no-date-probe.ts";
  const listedPath = "pulse/api/src/__house-no-date-probe.ts";
  const probe = "export const ms = Date.now();\n";
  let hits: Diagnostic[] = [];

  beforeAll(() => {
    for (const path of [newPath, listedPath]) writeFileSync(join(repoRoot, path), probe);
    hits = lint(rootConfig, repoRoot, [newPath, listedPath]).filter(
      (d) => d.code === "house(no-date)",
    );
  }, 60_000);

  afterAll(() => {
    for (const path of [newPath, listedPath]) rmSync(join(repoRoot, path), { force: true });
  });

  it("refuses a Date call in a path that has none today", () => {
    expect(hits.filter((d) => d.filename.endsWith(newPath))).toHaveLength(1);
  });

  it("leaves a path on the off-list alone until its code moves", () => {
    expect(hits.filter((d) => d.filename.endsWith(listedPath))).toEqual([]);
  });
});

describe("house/no-date, in the files that have moved inside a listed folder", () => {
  const stillListed = "cire/api/src/services/retention.ts";
  const configText = readFileSync(join(repoRoot, "oxlintrc.json"), "utf8");
  const config = Bun.JSONC.parse(configText) as {
    overrides: { files: string[]; rules?: Record<string, unknown> }[];
  };
  const moved = config.overrides
    .filter(({ rules }) => rules?.["house/no-date"] === "error")
    .flatMap(({ files }) => files);
  let tree = "";
  let hits: Diagnostic[] = [];

  beforeAll(() => {
    tree = realpathSync(mkdtempSync(join(tmpdir(), "house-no-date-moved-")));
    writeFileSync(join(tree, "oxlintrc.json"), configText);
    for (const shared of ["node_modules", "tools"]) {
      symlinkSync(join(repoRoot, shared), join(tree, shared));
    }
    for (const path of [...moved, stillListed]) {
      mkdirSync(dirname(join(tree, path)), { recursive: true });
      writeFileSync(join(tree, path), "export const ms = Date.now();\n");
    }
    hits = lint(join(tree, "oxlintrc.json"), tree, ["cire"]).filter(
      (d) => d.code === "house(no-date)",
    );
  }, 60_000);

  afterAll(() => {
    rmSync(tree, { recursive: true, force: true });
  });

  it("names only files the repository has", () => {
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.filter((path) => !existsSync(join(repoRoot, path)))).toEqual([]);
  });

  it("refuses a Date call in each of them, and in no other file of the folder", () => {
    expect(hits.map((d) => d.filename).toSorted()).toEqual(moved.toSorted());
  });
});
