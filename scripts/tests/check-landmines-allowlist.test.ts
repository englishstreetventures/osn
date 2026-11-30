import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { addedDisables, compareConfigs } from "../check-landmines-allowlist";

const SCRIPT = new URL("../check-landmines-allowlist.ts", import.meta.url).pathname;
const REPO_ROOT = new URL("../../", import.meta.url).pathname;

// Built from parts so this file never holds the comment the guard refuses.
const DISABLE = ["oxlint", "disable"].join("-");
const ESLINT_DISABLE = ["eslint", "disable"].join("-");

const BASE = `{
  // A comment, as oxlintrc.json has hundreds.
  "rules": {
    "eqeqeq": "error",
    "landmines-testing/no-fixed-sleep": [
      "error",
      { "allow": { "a/tests/one.test.ts": 2, "a/tests/two.test.ts": 1 } }
    ],
    "landmines-testing/no-unsignaled-poll": "error",
    "landmines-testing/no-test-doubles": "off"
  },
  "overrides": [{ "files": ["**/tests/**"], "rules": { "eqeqeq": "off" } }],
  "jsPlugins": [{ "name": "landmines-testing", "specifier": "@interfere/landmines/testing" }]
}`;

const NO_RENAMES: ReadonlyMap<string, string> = new Map();

// A git hook exports these; a child git that inherited them would act on the
// real repository instead of the fixture.
const CLEAN_ENV = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"].includes(key),
  ),
);

function problems(base: string, head: string): readonly string[] {
  return compareConfigs(base, head, NO_RENAMES).map((finding) => finding.problem);
}

test("passes a base with no landmines rule at all, whatever the head adds", () => {
  const base = `{ "rules": { "eqeqeq": "error" } }`;
  expect(problems(base, BASE)).toEqual([]);
});

test("refuses a rule the base sets and the head removes", () => {
  const head = BASE.replace(`"landmines-testing/no-unsignaled-poll": "error",`, "");
  expect(problems(BASE, head)).toEqual([
    "landmines-testing/no-unsignaled-poll is set on the base and missing here",
  ]);
});

test("refuses a rule the base sets and the head turns off", () => {
  const head = BASE.replace(
    `"landmines-testing/no-unsignaled-poll": "error"`,
    `"landmines-testing/no-unsignaled-poll": "off"`,
  );
  expect(problems(BASE, head)).toEqual([
    "landmines-testing/no-unsignaled-poll is error on the base and off here",
  ]);
});

test("refuses a rule the base sets and the head lowers to warn", () => {
  const head = BASE.replace(
    `[
      "error",
      { "allow"`,
    `[
      "warn",
      { "allow"`,
  );
  expect(problems(BASE, head)).toEqual([
    "landmines-testing/no-fixed-sleep is error on the base and warn here",
  ]);
});

test("refuses a renamed plugin alias, which renames every key", () => {
  const head = BASE.replaceAll("landmines-testing", "lm-testing");
  expect(problems(BASE, head)).toEqual([
    "landmines-testing/no-fixed-sleep is set on the base and missing here",
    "landmines-testing/no-unsignaled-poll is set on the base and missing here",
    "landmines-testing/no-test-doubles is set on the base and missing here",
  ]);
});

test("refuses a raised count", () => {
  const head = BASE.replace(`"a/tests/one.test.ts": 2`, `"a/tests/one.test.ts": 3`);
  expect(problems(BASE, head)).toEqual([
    "landmines-testing/no-fixed-sleep: a/tests/one.test.ts is allowed 3, up from 2 on the base",
  ]);
});

test.each([["deny"], [2]])(
  "reads a base severity written as %p and still refuses a raised count",
  (level) => {
    const written = BASE.replace(
      `"landmines-testing/no-fixed-sleep": [
      "error",`,
      `"landmines-testing/no-fixed-sleep": [
      ${JSON.stringify(level)},`,
    );
    const head = written.replace(`"a/tests/one.test.ts": 2`, `"a/tests/one.test.ts": 3`);
    expect(problems(written, head)).toEqual([
      "landmines-testing/no-fixed-sleep: a/tests/one.test.ts is allowed 3, up from 2 on the base",
    ]);
  },
);

test("refuses a key the base does not have, on a rule with an allow map", () => {
  const head = BASE.replace(
    `"a/tests/two.test.ts": 1`,
    `"a/tests/two.test.ts": 1, "a/tests/new.test.ts": 1`,
  );
  expect(problems(BASE, head)).toEqual([
    "landmines-testing/no-fixed-sleep: a/tests/new.test.ts is not on the base's allow map",
  ]);
});

test("refuses an allow map added to a rule the base sets with none", () => {
  const head = BASE.replace(
    `"landmines-testing/no-unsignaled-poll": "error"`,
    `"landmines-testing/no-unsignaled-poll": ["error", { "allow": { "a/tests/one.test.ts": 1 } }]`,
  );
  expect(problems(BASE, head)).toEqual([
    "landmines-testing/no-unsignaled-poll: a/tests/one.test.ts is not on the base's allow map",
  ]);
});

test("carries a renamed file's count to its new key", () => {
  const head = BASE.replace(`"a/tests/one.test.ts": 2`, `"a/tests/moved.test.ts": 2`);
  const renamed = new Map([["a/tests/moved.test.ts", "a/tests/one.test.ts"]]);
  expect(compareConfigs(BASE, head, renamed)).toEqual([]);
  const raised = BASE.replace(`"a/tests/one.test.ts": 2`, `"a/tests/moved.test.ts": 3`);
  expect(compareConfigs(BASE, raised, renamed).map((finding) => finding.problem)).toEqual([
    "landmines-testing/no-fixed-sleep: a/tests/moved.test.ts is allowed 3, up from 2 on the base",
  ]);
});

test("refuses a landmines key added in an override", () => {
  const head = BASE.replace(
    `"rules": { "eqeqeq": "off" }`,
    `"rules": { "eqeqeq": "off", "landmines-testing/no-fixed-sleep": "off" }`,
  );
  expect(problems(BASE, head)).toEqual([
    'an override for ["**/tests/**"] sets landmines-testing/no-fixed-sleep to "off", which the base does not',
  ]);
});

test("refuses a landmines key in an override that the base has and the head drops", () => {
  const base = BASE.replace(
    `"rules": { "eqeqeq": "off" }`,
    `"rules": { "eqeqeq": "off", "landmines-testing/no-test-doubles": "error" }`,
  );
  expect(problems(base, BASE)).toEqual([
    'the base\'s override for ["**/tests/**"] sets landmines-testing/no-test-doubles to "error", and no override here does',
  ]);
});

test("reads comments anywhere in the file", () => {
  const head = BASE.replace(`"eqeqeq": "error",`, `"eqeqeq": "error", /* inline */\n    // a line`);
  expect(problems(BASE, head)).toEqual([]);
});

test("reads trailing commas", () => {
  const head = BASE.replace(`"a/tests/two.test.ts": 1 }`, `"a/tests/two.test.ts": 1, }`).replace(
    `"landmines-testing/no-test-doubles": "off"`,
    `"landmines-testing/no-test-doubles": "off",`,
  );
  expect(problems(BASE, head)).toEqual([]);
});

test("passes a lowered count and a removed key", () => {
  const head = BASE.replace(
    `"a/tests/one.test.ts": 2, "a/tests/two.test.ts": 1`,
    `"a/tests/one.test.ts": 1`,
  );
  expect(problems(BASE, head)).toEqual([]);
});

test("holds a rename target to its source's count, even where the base had that key", () => {
  const head = BASE.replace(
    `"a/tests/one.test.ts": 2, "a/tests/two.test.ts": 1`,
    `"a/tests/one.test.ts": 2`,
  );
  const renamed = new Map([["a/tests/one.test.ts", "a/tests/two.test.ts"]]);
  expect(compareConfigs(BASE, head, renamed).map((finding) => finding.problem)).toEqual([
    "landmines-testing/no-fixed-sleep: a/tests/one.test.ts is allowed 2, up from 1 on the base",
  ]);
});

test("refuses a changed landmines value in an override", () => {
  const base = BASE.replace(
    `"rules": { "eqeqeq": "off" }`,
    `"rules": { "eqeqeq": "off", "landmines-testing/no-test-doubles": "error" }`,
  );
  const head = BASE.replace(
    `"rules": { "eqeqeq": "off" }`,
    `"rules": { "eqeqeq": "off", "landmines-testing/no-test-doubles": "warn" }`,
  );
  expect(problems(base, head)).toEqual([
    'an override for ["**/tests/**"] sets landmines-testing/no-test-doubles to "warn", which the base does not',
    'the base\'s override for ["**/tests/**"] sets landmines-testing/no-test-doubles to "error", and no override here does',
  ]);
});

test("refuses an extends list the base does not have", () => {
  const head = BASE.replace(`"rules": {`, `"extends": ["./more.json"],\n  "rules": {`);
  expect(problems(BASE, head)).toEqual(['extends is ["./more.json"] here and null on the base']);
});

test("finds a disable comment that spans two lines", () => {
  const head = `/* ${DISABLE}\n   landmines-testing/no-fixed-sleep */\nexport {};\n`;
  expect(addedDisables("export {};\n", head)).toEqual([
    `/* ${DISABLE} landmines-testing/no-fixed-sleep */`,
  ]);
});

test("passes a disable comment for another rule, and one the base already had", () => {
  const house = `// ${DISABLE}-next-line house/no-tracker-ref-in-comment\n`;
  const landmines = `// ${DISABLE}-next-line landmines-testing/no-fixed-sleep\n`;
  expect(addedDisables("", house)).toEqual([]);
  expect(addedDisables(landmines, landmines)).toEqual([]);
  expect(addedDisables(landmines + landmines, landmines)).toEqual([]);
  expect(addedDisables(landmines, landmines + landmines)).toEqual([
    `// ${DISABLE}-next-line landmines-testing/no-fixed-sleep`,
  ]);
});

test("throws on a file it cannot parse, rather than reading it as empty", () => {
  expect(() => compareConfigs("{ not json", BASE, NO_RENAMES)).toThrow();
  expect(() => compareConfigs(BASE, "[]", NO_RENAMES)).toThrow();
});

// The CLI: base and head as two commits in a throwaway repository, which is
// how CI sees a pull request (its merge commit against HEAD^1).

type Run = { readonly exitCode: number; readonly output: string };

function repository(files: Readonly<Record<string, string>>) {
  const root = mkdtempSync(join(tmpdir(), "landmines-allowlist-"));
  const git = (...args: string[]): string => {
    const result = Bun.spawnSync(
      [
        "git",
        "-c",
        "user.email=o@t",
        "-c",
        "user.name=o",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: root, env: CLEAN_ENV, stdout: "pipe", stderr: "pipe" },
    );
    if (!result.success) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    return result.stdout.toString().trim();
  };
  const put = (path: string, contents: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  };
  for (const [path, contents] of Object.entries(files)) put(path, contents);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");
  const commit = (): void => {
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "pull request");
  };
  // `null` runs it with no --base at all.
  const run = (
    ref: string | null = base,
    command: readonly string[] = ["bun", "run", SCRIPT],
  ): Run => {
    const result = Bun.spawnSync([...command, ...(ref === null ? [] : ["--base", ref])], {
      cwd: root,
      env: CLEAN_ENV,
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      exitCode: result.exitCode,
      output: result.stdout.toString() + result.stderr.toString(),
    };
  };
  const remove = (): void => rmSync(root, { recursive: true, force: true });
  return { root, git, put, commit, run, remove };
}

function lines(line: (n: number) => string): string {
  return Array.from({ length: 40 }, (_, n) => `${line(n)}\n`).join("");
}

const TRACKED = {
  "oxlintrc.json": BASE,
  "a/tests/one.test.ts": "export {};\n",
  "a/tests/two.test.ts": "export {};\n",
};

test("the CLI carries a count across a file git sees as renamed", () => {
  const repo = repository(TRACKED);
  try {
    repo.git("mv", "a/tests/one.test.ts", "a/tests/moved.test.ts");
    repo.put(
      "oxlintrc.json",
      BASE.replace(`"a/tests/one.test.ts": 2`, `"a/tests/moved.test.ts": 2`),
    );
    repo.commit();
    const { exitCode, output } = repo.run();
    expect(output).toContain("passes");
    expect(exitCode).toBe(0);
  } finally {
    repo.remove();
  }
});

test("the CLI refuses an allow key that matches no tracked file", () => {
  const repo = repository(TRACKED);
  try {
    repo.git("rm", "-q", "a/tests/two.test.ts");
    repo.commit();
    const { exitCode, output } = repo.run();
    expect(output).toContain(
      "landmines-testing/no-fixed-sleep: a/tests/two.test.ts matches no tracked file",
    );
    expect(exitCode).toBe(1);
  } finally {
    repo.remove();
  }
});

test("the CLI refuses an added comment that disables a landmines rule", () => {
  const repo = repository(TRACKED);
  try {
    repo.put(
      "a/tests/one.test.ts",
      `// ${DISABLE} landmines-testing/no-fixed-sleep\n// ${ESLINT_DISABLE}-next-line landmines-testing/no-fixed-sleep\nexport {};\n`,
    );
    repo.commit();
    const { exitCode, output } = repo.run();
    expect(output).toContain(
      `a/tests/one.test.ts adds "// ${DISABLE} landmines-testing/no-fixed-sleep"`,
    );
    expect(output).toContain(
      `a/tests/one.test.ts adds "// ${ESLINT_DISABLE}-next-line landmines-testing/no-fixed-sleep"`,
    );
    expect(exitCode).toBe(1);
  } finally {
    repo.remove();
  }
});

test("the CLI exits 2 when the base has no oxlintrc.json, or one it cannot parse", () => {
  const repo = repository({ "a/tests/one.test.ts": "export {};\n" });
  try {
    repo.put("oxlintrc.json", BASE);
    repo.commit();
    const missing = repo.run();
    expect(missing.output).toContain("cannot read oxlintrc.json at");
    expect(missing.exitCode).toBe(2);

    const unparsable = repository({ "oxlintrc.json": "{ not json" });
    try {
      unparsable.put("oxlintrc.json", BASE);
      unparsable.commit();
      const broken = unparsable.run();
      expect(broken.output).toContain("cannot parse oxlintrc.json at");
      expect(broken.exitCode).toBe(2);
    } finally {
      unparsable.remove();
    }

    const noRef = repo.run("no-such-ref");
    expect(noRef.exitCode).toBe(2);
  } finally {
    repo.remove();
  }
});

test("the CLI refuses a two-line disable comment that a -diff attribute hides from git diff", () => {
  const repo = repository(TRACKED);
  try {
    repo.put(".gitattributes", "*.ts -diff\n");
    repo.put(
      "a/tests/one.test.ts",
      `/* ${DISABLE}\n   landmines-testing/no-fixed-sleep */\nexport {};\n`,
    );
    repo.commit();
    const { exitCode, output } = repo.run();
    expect(output).toContain(
      `a/tests/one.test.ts adds "/* ${DISABLE} landmines-testing/no-fixed-sleep */"`,
    );
    expect(exitCode).toBe(1);
  } finally {
    repo.remove();
  }
});

test("the CLI carries no budget to a file moved over a deleted one", () => {
  const big = BASE.replace(`"a/tests/two.test.ts": 1`, `"a/tests/two.test.ts": 16`).replace(
    `"a/tests/one.test.ts": 2`,
    `"a/tests/one.test.ts": 1`,
  );
  const repo = repository({
    "oxlintrc.json": big,
    // Over git's 400-byte floor for breaking a rewritten file into a rename.
    "a/tests/one.test.ts": lines((n) => `export const one${n} = "the first file's body";`),
    "a/tests/two.test.ts": lines((n) => `export const two${n} = "a second file, other words";`),
  });
  try {
    repo.git("rm", "-q", "a/tests/two.test.ts");
    repo.git("mv", "a/tests/one.test.ts", "a/tests/two.test.ts");
    repo.put("oxlintrc.json", big.replace(`"a/tests/one.test.ts": 1, `, ""));
    repo.commit();
    const { exitCode, output } = repo.run();
    expect(output).toContain(
      "landmines-testing/no-fixed-sleep: a/tests/two.test.ts is allowed 16, up from 1 on the base",
    );
    expect(exitCode).toBe(1);
  } finally {
    repo.remove();
  }
});

test("the CLI exits 2 with no --base, and on a working-tree oxlintrc.json it cannot parse", () => {
  const repo = repository(TRACKED);
  try {
    const noBase = repo.run(null);
    expect(noBase.output).toContain("usage:");
    expect(noBase.exitCode).toBe(2);
    repo.put("oxlintrc.json", "{ not json");
    const broken = repo.run();
    expect(broken.output).toContain("cannot parse oxlintrc.json in the working tree");
    expect(broken.exitCode).toBe(2);
  } finally {
    repo.remove();
  }
});

test("the CLI matches an allow key to a tracked file by its path suffix", () => {
  const repo = repository(TRACKED);
  try {
    repo.put("oxlintrc.json", BASE.replace(`"a/tests/two.test.ts": 1`, `"tests/two.test.ts": 1`));
    repo.commit();
    const { output } = repo.run();
    expect(output).not.toContain("matches no tracked file");
  } finally {
    repo.remove();
  }
});

// CI runs a copy of the base's script from a temporary directory, with an
// empty bunfig.toml and no .env, inside a checkout the pull request controls.
test("the CI form runs from outside the repository and ignores the checkout's .env and bunfig.toml", () => {
  const repo = repository(TRACKED);
  const outside = mkdtempSync(join(tmpdir(), "landmines-allowlist-ci-"));
  try {
    const marker = join(outside, "preload-ran");
    const decoy = repository({ "oxlintrc.json": "{}" });
    try {
      repo.put(".env", `GIT_DIR=${join(decoy.root, ".git")}\n`);
      repo.put("preload.ts", `await Bun.write(${JSON.stringify(marker)}, "");\n`);
      repo.put("bunfig.toml", `preload = ["./preload.ts"]\n`);
      repo.put(
        "oxlintrc.json",
        BASE.replace(`"a/tests/one.test.ts": 2`, `"a/tests/one.test.ts": 3`),
      );
      repo.commit();
      const copy = join(outside, "check-landmines-allowlist.ts");
      writeFileSync(copy, readFileSync(SCRIPT));
      const empty = join(outside, "empty-bunfig.toml");
      writeFileSync(empty, "");
      const { exitCode, output } = repo.run(null, [
        "bun",
        "--no-env-file",
        `--config=${empty}`,
        "run",
        copy,
        "--base",
        "HEAD^1",
      ]);
      expect(output).toContain("a/tests/one.test.ts is allowed 3, up from 2 on the base");
      expect(exitCode).toBe(1);
      expect(existsSync(marker)).toBe(false);
    } finally {
      decoy.remove();
    }
  } finally {
    rmSync(outside, { recursive: true, force: true });
    repo.remove();
  }
});

test("the real CLI passes this repository's own oxlintrc.json against its last commit", () => {
  const result = Bun.spawnSync(["bun", "run", SCRIPT, "--base", "HEAD"], {
    cwd: REPO_ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  const output = result.stdout.toString() + result.stderr.toString();
  expect(output).toContain("passes");
  expect(result.exitCode).toBe(0);
});
