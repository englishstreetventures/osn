import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "changed-test-files.sh");
const scratch = mkdtempSync(join(tmpdir(), "changed-test-files-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const list = (input: string) => {
  const result = Bun.spawnSync(["bash", SCRIPT], { stdin: Buffer.from(input) });
  return { exitCode: result.exitCode, output: result.stdout.toString() };
};
const files = (...fields: string[]) => {
  const { exitCode, output } = list(fields.map((field) => `${field}\0`).join(""));
  expect(exitCode).toBe(0);
  return JSON.parse(output) as unknown;
};

describe("changed-test-files.sh", () => {
  test("sorts added and modified test files into their tiers", () => {
    expect(
      files(
        "A",
        "cire/api/tests/a.test.ts",
        "M",
        "cire/host/tests/components/B.dom.test.tsx",
        "M",
        "cire/host/tests/components/C.browser.test.tsx",
        "A",
        "tools/e2e/tests/flows/d.flow.ts",
        "M",
        "scripts/tests/e.cli.test.ts",
      ),
    ).toEqual({
      unit: [
        "cire/api/tests/a.test.ts",
        "cire/host/tests/components/B.dom.test.tsx",
        "scripts/tests/e.cli.test.ts",
      ],
      browser: ["cire/host/tests/components/C.browser.test.tsx"],
      e2e: ["tools/e2e/tests/flows/d.flow.ts"],
    });
  });

  test("leaves out a deleted test, a pure rename, a helper, source, and a test some other command runs", () => {
    expect(
      files(
        "D",
        "cire/api/tests/gone.test.ts",
        "R100",
        "cire/api/tests/old.test.ts",
        "cire/api/tests/moved.test.ts",
        "M",
        "cire/api/tests/test-helpers/db.ts",
        "M",
        "cire/api/src/app.ts",
        "M",
        "scripts/tests/a.test.sh",
        "M",
        "scripts/tests/a-vitest.e2e.ts",
        "M",
        "scripts/tests/a.slow.ts",
        "M",
        "tools/e2e/tests/perf/a.flow.ts",
      ),
    ).toEqual({});
  });

  test("names a renamed and edited test by its new path", () => {
    expect(files("R087", "cire/api/tests/old.test.ts", "cire/api/tests/new.test.ts")).toEqual({
      unit: ["cire/api/tests/new.test.ts"],
    });
  });

  test("reads git's own -z output, a name with a space and an accent included", () => {
    const git = (...args: string[]) => {
      const result = Bun.spawnSync(
        [
          "git",
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          "-c",
          "commit.gpgsign=false",
          ...args,
        ],
        { cwd: scratch },
      );
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout.toString();
    };
    const name = "pkg/tests/café menu.test.ts";
    mkdirSync(dirname(join(scratch, name)), { recursive: true });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "--no-verify", "-m", "one");
    writeFileSync(join(scratch, name), "");
    git("add", ".");
    git("commit", "-q", "--no-verify", "-m", "two");
    const { exitCode, output } = list(git("diff", "-M", "-z", "--name-status", "HEAD^1", "HEAD"));
    expect({ exitCode, files: JSON.parse(output) as unknown }).toEqual({
      exitCode: 0,
      files: { unit: [name] },
    });
  });

  test("lists a path that starts with a dash as a path, never as an option", () => {
    expect(
      files("A", "-Lx/tests/a.test.ts", "A", "--h/tests/b.test.ts", "A", "c/tests/c.test.ts"),
    ).toEqual({
      unit: ["-Lx/tests/a.test.ts", "--h/tests/b.test.ts", "c/tests/c.test.ts"],
    });
  });

  test("prints an empty object for no input, and fails on a status with no path", () => {
    expect(list("")).toEqual({ exitCode: 0, output: "{}\n" });
    expect(list("M\0").exitCode).not.toBe(0);
    expect(list("M\ta/tests/b.test.ts\n").exitCode).not.toBe(0);
  });
});
