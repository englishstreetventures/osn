import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, symlinkSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO_ROOT = new URL("../..", import.meta.url).pathname;
const SCRIPT = join(REPO_ROOT, "scripts/stop-check.ts");
const VENDORED = "tools/oxlint/anti-slop";

interface Hook {
  readonly command: string;
}

async function commands(event: "Stop" | "SubagentStop"): Promise<string> {
  const settings = JSON.parse(await readFile(join(REPO_ROOT, ".claude/settings.json"), "utf8")) as {
    hooks: Record<string, readonly { readonly hooks: readonly Hook[] }[] | undefined>;
  };
  const found = new Set(
    (settings.hooks[event] ?? []).flatMap((g) => g.hooks.map((h) => h.command)),
  );
  const [command] = found;
  if (found.size !== 1 || command === undefined || !command.includes("scripts/stop-check.ts")) {
    throw new Error(`expected one ${event} hook running scripts/stop-check.ts`);
  }
  return command;
}

function sh(cwd: string, args: readonly string[]): string {
  const result = spawnSync(args[0] ?? "", args.slice(1), { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

let base = "";
let repo = "";
let feature = "";

const git = (dir: string, ...args: string[]) =>
  sh(dir, [
    "git",
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "-c",
    "commit.gpgsign=false",
    ...args,
  ]);

async function worktree(name: string): Promise<string> {
  const dir = join(base, `osn-${name}`);
  git(repo, "worktree", "add", "-q", "-b", `feat/${name}`, dir, "main");
  return dir;
}

const OXLINT_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] !== "-c" || args[1] !== "oxlintrc.json" || args[2] !== "--") {
  console.log("stub: unexpected arguments " + JSON.stringify(args));
  process.exit(2);
}
let failed = false;
for (const file of args.slice(3)) {
  if (fs.readFileSync(file, "utf8").includes("debugger")) {
    console.log(file + ":1:1: error eslint(no-debugger): debugger statement");
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
`;

async function breakLock(dir: string): Promise<void> {
  const lock = git(dir, "rev-parse", "HEAD");
  await writeFile(
    join(dir, "NEW-FEAT.md"),
    `## Locked tests\n\nLocked tests: ${lock}\n- \`pkg/tests/a.test.ts\`\n`,
  );
  await writeFile(join(dir, "pkg/tests/a.test.ts"), "expect(1).toBe(1);\n");
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "stop-check-"));
  repo = join(base, "osn");
  feature = join(base, "osn-feature");
  await mkdir(join(repo, "scripts"), { recursive: true });
  await mkdir(join(repo, "pkg/tests"), { recursive: true });
  await mkdir(join(repo, VENDORED), { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  await writeFile(join(repo, ".gitignore"), "NEW-FEAT.md\nnode_modules\n");
  await writeFile(join(repo, "scripts/stop-check.ts"), await readFile(SCRIPT, "utf8"));
  await writeFile(
    join(repo, "scripts/verify-vendored.sh"),
    await readFile(join(REPO_ROOT, "scripts/verify-vendored.sh"), "utf8"),
  );
  const plugin = "export default {};\n";
  await writeFile(join(repo, VENDORED, "index.js"), plugin);
  await writeFile(
    join(repo, VENDORED, "SHA256SUMS"),
    `${createHash("sha256").update(plugin).digest("hex")}  index.js\n`,
  );
  await writeFile(join(repo, "oxlintrc.json"), '{ "rules": { "no-debugger": "error" } }\n');
  await writeFile(join(repo, "pkg/tests/a.test.ts"), "expect(1).toBe(1);\nexpect(2).toBe(2);\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "first");
  git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(repo, "worktree", "add", "-q", "-b", "feat/x", feature);
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

interface RunOptions {
  readonly env?: Record<string, string>;
  readonly tmp?: string;
}

async function run(
  event: "Stop" | "SubagentStop",
  input: Record<string, unknown>,
  options: RunOptions = {},
) {
  const tmp = options.tmp ?? (await mkdtemp(join(base, "tmp-")));
  const result = spawnSync("/bin/sh", ["-c", await commands(event)], {
    input: JSON.stringify({
      hook_event_name: event,
      session_id: "s1",
      stop_hook_active: false,
      transcript_path: join(tmp, "s1.jsonl"),
      agent_transcript_path: join(tmp, "agent-a1.jsonl"),
      ...input,
    }),
    encoding: "utf8",
    cwd: repo,
    env: {
      PATH: Bun.env.PATH ?? "",
      HOME: join(base, "no-home"),
      TMPDIR: tmp,
      CLAUDE_PROJECT_DIR: repo,
      ...options.env,
    },
  });
  return { status: result.status, stdout: result.stdout.trim(), tmp };
}

function reason(stdout: string): string {
  const output = JSON.parse(stdout) as { decision: string; reason: string };
  expect(output.decision).toBe("block");
  return output.reason;
}

describe("the Stop and SubagentStop hook commands", () => {
  test("a failing check blocks through the JSON decision, with exit 0", async () => {
    await breakLock(feature);
    for (const [event, extra] of [
      ["Stop", {}],
      ["SubagentStop", { agent_type: "implementer", agent_id: "a1" }],
    ] as const) {
      const result = await run(event, { cwd: feature, ...extra });
      expect(result.status).toBe(0);
      expect(reason(result.stdout)).toContain("locked tests");
    }
  });

  test("a read-only subagent, main, and a ref without the script all pass silently", async () => {
    await breakLock(feature);
    const silent = { status: 0, stdout: "" };
    const reviewer = await run("SubagentStop", {
      cwd: feature,
      agent_type: "reviewer",
      agent_id: "r1",
    });
    expect({ status: reviewer.status, stdout: reviewer.stdout }).toEqual(silent);
    const main = await run("Stop", { cwd: repo });
    expect({ status: main.status, stdout: main.stdout }).toEqual(silent);
    const nowhere = await run(
      "Stop",
      { cwd: feature },
      { env: { AGENT_GUARD_REF: "refs/heads/nowhere" } },
    );
    expect({ status: nowhere.status, stdout: nowhere.stdout }).toEqual(silent);
  });
});

describe("lint", () => {
  test("a changed file that fails a configured rule blocks; fixed, the stop passes", async () => {
    const dir = await worktree("lint");
    await mkdir(join(dir, "node_modules/.bin"), { recursive: true });
    await writeFile(join(dir, "node_modules/.bin/oxlint"), OXLINT_STUB, { mode: 0o755 });
    await mkdir(join(dir, "pkg/src"), { recursive: true });
    await writeFile(join(dir, "pkg/src/bad.ts"), "debugger;\n");
    const failed = reason((await run("Stop", { cwd: dir })).stdout);
    expect(failed).toContain("lint:");
    expect(failed).toContain("bad.ts");
    expect(failed).toContain("no-debugger");

    await writeFile(join(dir, "pkg/src/bad.ts"), "export const a = 1;\n");
    expect((await run("Stop", { cwd: dir })).stdout).toBe("");
  });
});

describe("state", () => {
  test("it lives beside the transcript and caps retries across runs", async () => {
    const dir = await worktree("state");
    await breakLock(dir);
    const tmp = await mkdtemp(join(base, "tmp-"));
    const first = await run("Stop", { cwd: dir }, { tmp });
    expect(reason(first.stdout)).toContain("locked tests");
    const state = join(tmp, "s1.jsonl.stop-check.json");
    expect(JSON.parse(await readFile(state, "utf8"))).toMatchObject({ streak: 1, blocked: true });
    expect(existsSync(join(tmp, "claude-stop-check"))).toBe(false);

    for (const k of [2, 3]) {
      await writeFile(join(dir, `note-${k}.md`), "x\n");
      const retry = await run("Stop", { cwd: dir, stop_hook_active: true }, { tmp });
      expect(reason(retry.stdout)).toContain("locked tests");
    }
    await writeFile(join(dir, "note-4.md"), "x\n");
    const tired = await run("Stop", { cwd: dir, stop_hook_active: true }, { tmp });
    expect((JSON.parse(tired.stdout) as { systemMessage: string }).systemMessage).toContain(
      "gave up",
    );
    expect((await run("Stop", { cwd: dir }, { tmp })).stdout).toBe("");
  });

  test("a transcript in a directory that does not exist lets the stop through", async () => {
    const dir = await worktree("no-dir");
    await breakLock(dir);
    const tmp = await mkdtemp(join(base, "tmp-"));
    const result = await run(
      "Stop",
      { cwd: dir, transcript_path: join(tmp, "gone/s1.jsonl") },
      { tmp },
    );
    expect(result.stdout).toBe("");
  });

  test("paths git cannot hash still fingerprint, so an unchanged tree is not checked twice", async () => {
    const dir = await worktree("unhashable");
    await breakLock(dir);
    await mkdir(join(dir, "real"), { recursive: true });
    symlinkSync(join(dir, "real"), join(dir, "linked"));
    await mkdir(join(dir, "nested"), { recursive: true });
    sh(join(dir, "nested"), ["git", "init", "-q"]);
    const tmp = await mkdtemp(join(base, "tmp-"));
    expect(reason((await run("Stop", { cwd: dir }, { tmp })).stdout)).toContain("locked tests");
    expect((await run("Stop", { cwd: dir }, { tmp })).stdout).toBe("");
  });

  test("a corrupt state file counts as none, so the checks run", async () => {
    const dir = await worktree("corrupt");
    await breakLock(dir);
    const tmp = await mkdtemp(join(base, "tmp-"));
    await writeFile(join(tmp, "s1.jsonl.stop-check.json"), "not json");
    expect(reason((await run("Stop", { cwd: dir }, { tmp })).stdout)).toContain("locked tests");
  });

  test("a symlink planted at the state path is replaced, never followed", async () => {
    const dir = await worktree("symlink");
    await breakLock(dir);
    const tmp = await mkdtemp(join(base, "tmp-"));
    const victim = join(base, "victim.txt");
    await writeFile(victim, "keep\n");
    const state = join(tmp, "s1.jsonl.stop-check.json");
    symlinkSync(victim, state);
    expect(reason((await run("Stop", { cwd: dir }, { tmp })).stdout)).toContain("locked tests");
    expect(await readFile(victim, "utf8")).toBe("keep\n");
    expect(lstatSync(state).isSymbolicLink()).toBe(false);
    expect(JSON.parse(await readFile(state, "utf8"))).toMatchObject({ blocked: true });
  });
});

describe("locked tests", () => {
  test("a lock that names no commit, or a path the commit lacks, is reported", async () => {
    const dir = await worktree("locks");
    await writeFile(
      join(dir, "NEW-FEAT.md"),
      "## Locked tests\n\nLocked tests: deadbeef\n- `pkg/tests/a.test.ts`\n",
    );
    expect(reason((await run("Stop", { cwd: dir })).stdout)).toContain("is not a commit");

    const head = git(dir, "rev-parse", "HEAD");
    await writeFile(
      join(dir, "NEW-FEAT.md"),
      `## Locked tests\n\nLocked tests: ${head}\n- \`pkg/tests/a.test.ts\`\n- \`pkg/tests/typo.test.ts\`\n`,
    );
    expect(reason((await run("Stop", { cwd: dir })).stdout)).toContain("pkg/tests/typo.test.ts");
  });

  test("a second lock line holds its own paths: a changed assertion under it blocks", async () => {
    const dir = await worktree("two-locks");
    const first = git(dir, "rev-parse", "HEAD");
    await writeFile(join(dir, "pkg/tests/b.test.ts"), "expect(3).toBe(3);\n");
    git(dir, "add", "pkg/tests/b.test.ts");
    git(dir, "commit", "-q", "-m", "second lock");
    const second = git(dir, "rev-parse", "HEAD");
    await writeFile(
      join(dir, "NEW-FEAT.md"),
      `## Locked tests\n\nLocked tests: ${first}\n- \`pkg/tests/a.test.ts\`\n\nLocked tests: ${second}\n- \`pkg/tests/b.test.ts\`\n`,
    );
    await writeFile(join(dir, "pkg/tests/b.test.ts"), "expect(3).toBe(4);\n");
    const text = reason((await run("Stop", { cwd: dir })).stdout);
    expect(text).toContain(`since ${second}`);
    expect(text).not.toContain(`since ${first}`);
  });

  test("the first of two lock lines holds its own paths: a changed assertion under it blocks", async () => {
    const dir = await worktree("two-locks-first");
    const first = git(dir, "rev-parse", "HEAD");
    await writeFile(join(dir, "pkg/tests/b.test.ts"), "expect(3).toBe(3);\n");
    git(dir, "add", "pkg/tests/b.test.ts");
    git(dir, "commit", "-q", "-m", "second lock");
    const second = git(dir, "rev-parse", "HEAD");
    await writeFile(
      join(dir, "NEW-FEAT.md"),
      `## Locked tests\n\nLocked tests: ${first}\n- \`pkg/tests/a.test.ts\`\n\nLocked tests: ${second}\n- \`pkg/tests/b.test.ts\`\n`,
    );
    await writeFile(join(dir, "pkg/tests/a.test.ts"), "expect(1).toBe(1);\n");
    const text = reason((await run("Stop", { cwd: dir })).stdout);
    expect(text).toContain(`since ${first}`);
    expect(text).toContain("-expect(2).toBe(2);");
    expect(text).not.toContain(`since ${second}`);
  });

  test("with no origin/main the locked tests are still checked, with a note", async () => {
    const dir = await worktree("no-origin");
    await breakLock(dir);
    const origin = git(repo, "rev-parse", "refs/remotes/origin/main");
    git(repo, "update-ref", "-d", "refs/remotes/origin/main");
    try {
      const result = await run(
        "Stop",
        { cwd: dir },
        { env: { AGENT_GUARD_REF: "refs/heads/main" } },
      );
      const text = reason(result.stdout);
      expect(text).toContain("locked tests");
      expect(text).toContain("origin/main");
    } finally {
      git(repo, "update-ref", "refs/remotes/origin/main", origin);
    }
  });
});
