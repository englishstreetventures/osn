import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  "date-only.ts": `
vi.useFakeTimers({ toFake: ["Date"] });
`,
  "date-and-timers.ts": `
vi.useFakeTimers({ toFake: ["setTimeout", "Date", "clearTimeout"], now: 0 });
`,
  "quoted-key.ts": `
vi.useFakeTimers({ "toFake": ["Date"] });
`,
  "config.ts": `
export default { test: { fakeTimers: { toFake: ["Date", "setInterval"] } } };
`,
  "date-and-temporal.ts": `
vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
`,
  "timers-only.ts": `
vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
`,
  "default-fakes.ts": `
vi.useFakeTimers();
vi.setSystemTime(0);
`,
  "other-key.ts": `
export const list = { methods: ["Date"] };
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

describe("house/fake-temporal-with-date", () => {
  let diagnostics: Diagnostic[];

  beforeAll(() => {
    fixtureDirectory = mkdtempSync(join(tmpdir(), "house-fake-temporal-"));
    writeFileSync(
      join(fixtureDirectory, "oxlintrc.json"),
      JSON.stringify({
        plugins: [],
        categories: { correctness: "off" },
        rules: { "house/fake-temporal-with-date": "error" },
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

  it("reports every toFake list that fakes Date but not Temporal", () => {
    expect(diagnostics.map(fileOf).toSorted()).toEqual([
      "config.ts",
      "date-and-timers.ts",
      "date-only.ts",
      "quoted-key.ts",
    ]);
  });

  it("says to add Temporal, so Temporal.Now reads the same fake clock", () => {
    expect(diagnostics[0]?.message).toContain('"Temporal"');
  });
});

describe("house/fake-temporal-with-date, as the repository configures it", () => {
  const rootConfig = join(repoRoot, "oxlintrc.json");
  const newPath = "tools/oxlint/house/__house-fake-temporal-probe.ts";
  const probe = 'vi.useFakeTimers({ toFake: ["Date"] });\n';
  let hits: Diagnostic[] = [];

  beforeAll(() => {
    writeFileSync(join(repoRoot, newPath), probe);
    hits = lint(rootConfig, repoRoot, [newPath]).filter(
      (d) => d.code === "house(fake-temporal-with-date)",
    );
  }, 60_000);

  afterAll(() => {
    rmSync(join(repoRoot, newPath), { force: true });
  });

  it("refuses a list without Temporal in a path off the off-list", () => {
    expect(hits).toHaveLength(1);
  });
});
