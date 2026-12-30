import { expect, test } from "bun:test";

import { run } from "@stricli/core";

import { app, type MutationContext } from "../src/app.ts";

const ROOT = "/repo";

function harness(
  options: {
    cwd?: string;
    config?: boolean;
    git?: Record<string, string | undefined>;
    turn?: boolean;
    exit?: number;
  } = {},
) {
  const out = { stdout: "", stderr: "" };
  const spawned: { cmd: readonly string[]; cwd: string }[] = [];
  const context: MutationContext = {
    process: {
      stdout: { write: (s: string) => void (out.stdout += s) },
      stderr: { write: (s: string) => void (out.stderr += s) },
      exitCode: undefined,
    },
    cwd: options.cwd ?? "/repo/cire/host",
    repoRoot: ROOT,
    args: [],
    turn: options.turn ?? true,
    exists: (path) => (options.config ?? true) && path.endsWith("/stryker/config.mjs"),
    git: (args) => options.git?.[args[0] ?? ""],
    spawn: async (cmd, cwd) => {
      spawned.push({ cmd, cwd });
      return options.exit ?? 3;
    },
  };
  return {
    context,
    out,
    spawned,
    go: async (argv: string[]) => {
      const own = { ...context, args: argv };
      await run(app, argv, own);
    },
  };
}

const STRYKER = ["/repo/node_modules/.bin/stryker", "run", "cire/host/stryker/config.mjs"];

test("runs the package's config from the repo root and passes Stryker's exit code on", async () => {
  const h = harness();
  await h.go([]);
  expect(h.spawned).toEqual([{ cmd: STRYKER, cwd: ROOT }]);
  expect(h.context.process.exitCode).toBe(3);
});

test("roots every --mutate entry and joins them for Stryker", async () => {
  const h = harness();
  await h.go(["--mutate", "src/a.ts,/repo/cire/host/src/b.ts:1-4", "--mutate", " src/c.ts "]);
  expect(h.spawned[0]?.cmd).toEqual([
    ...STRYKER,
    "--mutate",
    "cire/host/src/a.ts,cire/host/src/b.ts:1-4,cire/host/src/c.ts",
  ]);
});

test("refuses an empty --mutate entry instead of mutating nothing", async () => {
  const h = harness();
  await h.go(["--mutate", "src/a.ts,,"]);
  expect(h.spawned).toEqual([]);
  expect(h.context.process.exitCode).not.toBe(0);
});

test("maps its own flags to Stryker's and passes anything after -- through", async () => {
  const h = harness();
  await h.go(["--incremental", "--dry-run", "--concurrency", "2", "--", "--logLevel", "debug"]);
  expect(h.spawned[0]?.cmd).toEqual([
    ...STRYKER,
    "--incremental",
    "--dryRunOnly",
    "--concurrency",
    "2",
    "--logLevel",
    "debug",
  ]);
});

test("--changed mutates the changed lines since the merge base", async () => {
  const h = harness({
    git: {
      "merge-base": "abc123\n",
      diff: "+++ b/cire/host/src/lib/a.ts\n@@ -3 +3,2 @@\n",
      "ls-files": "cire/host/src/lib/new.ts\n",
    },
  });
  await h.go(["--changed"]);
  expect(h.spawned[0]?.cmd).toEqual([
    ...STRYKER,
    "--mutate",
    "cire/host/src/lib/a.ts:3-4,cire/host/src/lib/new.ts",
  ]);
});

test("--changed with nothing changed says so and runs nothing", async () => {
  const h = harness({ git: { "merge-base": "abc123\n", diff: "", "ls-files": "" } });
  await h.go(["--base", "feat/parent"]);
  expect(h.spawned).toEqual([]);
  expect(h.out.stdout).toContain("no changed source lines under cire/host/src since feat/parent");
  expect(h.context.process.exitCode ?? 0).toBe(0);
});

test("--changed fails when there is no merge base", async () => {
  const h = harness({ git: {} });
  await h.go(["--changed"]);
  expect(h.spawned).toEqual([]);
  expect(h.context.process.exitCode).not.toBe(0);
});

test("--changed and --mutate together are refused", async () => {
  const h = harness();
  await h.go(["--changed", "--mutate", "src/a.ts"]);
  expect(h.spawned).toEqual([]);
  expect(h.context.process.exitCode).not.toBe(0);
});

test("refuses a directory outside cire/", async () => {
  const h = harness({ cwd: "/repo/osn/api" });
  await h.go([]);
  expect(h.spawned).toEqual([]);
  expect(h.out.stderr).toContain("run from a cire package");
});

test("refuses a cire package with no stryker/config.mjs", async () => {
  const h = harness({ config: false });
  await h.go([]);
  expect(h.spawned).toEqual([]);
  expect(h.out.stderr).toContain("run from a cire package");
});

const QUEUED = [
  "bash",
  "/repo/scripts/heavy.sh",
  "--low",
  "env",
  "OSN_MUTATION_TURN=1",
  "bun",
  "/repo/tools/stryker/src/cli.ts",
];

test("S1: outside a turn it queues itself, with its own arguments, instead of starting Stryker", async () => {
  const h = harness({ turn: false });
  const args = ["--mutate", "src/a.ts:1-4", "--concurrency", "2", "--", "--logLevel", "debug"];
  await h.go(args);
  expect(h.spawned).toEqual([{ cmd: [...QUEUED, ...args], cwd: "/repo/cire/host" }]);
  expect(h.context.process.exitCode).toBe(3);
});

test("S3: a run with nothing to mutate never queues, and a changed one leaves its lines to its turn", async () => {
  const none = harness({ turn: false, git: { "merge-base": "abc\n", diff: "", "ls-files": "" } });
  await none.go(["--changed"]);
  expect(none.spawned).toEqual([]);
  const some = harness({
    turn: false,
    git: { "merge-base": "abc\n", diff: "", "ls-files": "cire/host/src/new.ts\n" },
  });
  await some.go(["--changed"]);
  expect(some.spawned[0]?.cmd).toEqual([...QUEUED, "--changed"]);
});

const MARKUP =
  "puts solidMutants() before Solid's plugin, and that no component is given its ref as an arrow";

test("a failed run on a component says what in the markup can fail it", async () => {
  const h = harness({ exit: 1 });
  await h.go(["--mutate", "src/components/A.tsx"]);
  expect(h.out.stderr).toContain(MARKUP);
  expect(h.context.process.exitCode).toBe(1);
});

test("says nothing of markup when the run passes, is interrupted, or holds no component", async () => {
  const passed = harness({ exit: 0 });
  await passed.go(["--mutate", "src/components/A.tsx"]);
  const interrupted = harness({ exit: 130 });
  await interrupted.go(["--mutate", "src/components/A.tsx"]);
  const plain = harness({ exit: 1 });
  await plain.go(["--mutate", "src/a.ts,!src/components/A.tsx"]);
  expect(passed.out.stderr + interrupted.out.stderr + plain.out.stderr).toBe("");
});
