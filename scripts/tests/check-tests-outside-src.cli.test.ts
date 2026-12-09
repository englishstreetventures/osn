import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPT = new URL("../check-tests-outside-src.ts", import.meta.url).pathname;
const SUCCESS_LINE = "check-tests-outside-src: no test or spec file under src/";

async function runCli(
  root: string | undefined,
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const env = { ...Bun.env };
  delete env.TESTS_OUTSIDE_SRC_ROOT;
  if (root !== undefined) env.TESTS_OUTSIDE_SRC_ROOT = root;
  const proc = Bun.spawn([process.execPath, "run", SCRIPT], {
    stdout: "pipe",
    stderr: "pipe",
    env,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

async function withFixtureRoot(
  files: Readonly<Record<string, string>>,
  run: (root: string) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "tests-outside-src-cli-"));
  try {
    for (const [path, contents] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), contents);
    }
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const WORKSPACES = {
  "package.json": JSON.stringify({ name: "fixture", workspaces: ["pkgs/*", "tools/one"] }),
  "pkgs/a/package.json": JSON.stringify({ name: "a" }),
  "pkgs/b/package.json": JSON.stringify({ name: "b" }),
  "tools/one/package.json": JSON.stringify({ name: "one" }),
};

test("exits non-zero naming each test file under a workspace's src/", async () => {
  await withFixtureRoot(
    {
      ...WORKSPACES,
      "pkgs/a/src/x.test.ts": "",
      "tools/one/src/lib/Panel.browser.test.tsx": "",
      "pkgs/b/src/util_test.ts": "",
      "pkgs/a/src/deep/Thing.spec.tsx": "",
    },
    async (root) => {
      const { exitCode, stdout, stderr } = await runCli(root);
      expect(stderr).toContain("pkgs/a/src/x.test.ts");
      expect(stderr).toContain("tools/one/src/lib/Panel.browser.test.tsx");
      expect(stderr).toContain("pkgs/b/src/util_test.ts");
      expect(stderr).toContain("pkgs/a/src/deep/Thing.spec.tsx");
      expect(stdout).not.toContain(SUCCESS_LINE);
      expect(exitCode).not.toBe(0);
    },
  );
});

test("exits 0 when tests sit in tests/ and src/ holds only source", async () => {
  await withFixtureRoot(
    {
      ...WORKSPACES,
      "pkgs/a/src/index.ts": "",
      "pkgs/a/src/latest.ts": "",
      "pkgs/a/tests/x.test.ts": "",
      "tools/one/src/lib/util.ts": "",
    },
    async (root) => {
      const { exitCode, stdout, stderr } = await runCli(root);
      expect(stderr).toBe("");
      expect(stdout).toContain(`${SUCCESS_LINE} in 3 workspaces`);
      expect(exitCode).toBe(0);
    },
  );
});

test.each([
  ["a pattern that matches no workspace", { workspaces: ["nothing/*"] }],
  ["a workspaces value that is not a list", { workspaces: "pkgs/*" }],
  ["a negated pattern", { workspaces: ["pkgs/*", "!pkgs/b"] }],
])("exits non-zero on %s", async (_label, manifest) => {
  await withFixtureRoot(
    { ...WORKSPACES, "package.json": JSON.stringify({ name: "fixture", ...manifest }) },
    async (root) => {
      const { exitCode, stdout, stderr } = await runCli(root);
      expect(stderr).toContain("::error::check-tests-outside-src");
      expect(stdout).not.toContain(SUCCESS_LINE);
      expect(exitCode).not.toBe(0);
    },
  );
});

test("exits non-zero when a workspace's src/ cannot be read", async () => {
  await withFixtureRoot({ ...WORKSPACES, "pkgs/b/src": "" }, async (root) => {
    const { exitCode, stdout } = await runCli(root);
    expect(stdout).not.toContain(SUCCESS_LINE);
    expect(exitCode).not.toBe(0);
  });
});

test("exits non-zero on a symlinked directory under src/", async () => {
  await withFixtureRoot({ ...WORKSPACES, "pkgs/a/elsewhere/x.test.ts": "" }, async (root) => {
    await mkdir(join(root, "pkgs/a/src"), { recursive: true });
    await symlink(join(root, "pkgs/a/elsewhere"), join(root, "pkgs/a/src/linked"));
    const { exitCode, stderr } = await runCli(root);
    expect(stderr).toContain("pkgs/a/src/linked");
    expect(stderr).toContain("symlink");
    expect(exitCode).not.toBe(0);
  });
});

test("exits 0 on this repository with no override set", async () => {
  const { exitCode, stdout, stderr } = await runCli(undefined);
  expect(stderr).toBe("");
  expect(stdout).toContain(SUCCESS_LINE);
  expect(exitCode).toBe(0);
});
