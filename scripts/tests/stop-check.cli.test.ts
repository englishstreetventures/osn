import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO_ROOT = new URL("../..", import.meta.url).pathname;
const SCRIPT = join(REPO_ROOT, "scripts/stop-check.ts");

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

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "stop-check-"));
  repo = join(base, "osn");
  feature = join(base, "osn-feature");
  sh(base, ["mkdir", "-p", join(repo, "scripts"), join(repo, "pkg/tests")]);
  const git = (...args: string[]) =>
    sh(repo, ["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  git("init", "-q", "-b", "main");
  await writeFile(join(repo, ".gitignore"), "NEW-FEAT.md\n");
  await writeFile(join(repo, "scripts/stop-check.ts"), await readFile(SCRIPT, "utf8"));
  await writeFile(join(repo, "pkg/tests/a.test.ts"), "expect(1).toBe(1);\nexpect(2).toBe(2);\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("worktree", "add", "-q", "-b", "feat/x", feature);
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

async function run(
  event: "Stop" | "SubagentStop",
  input: Record<string, unknown>,
  env: Record<string, string> = {},
) {
  const tmp = await mkdtemp(join(base, "tmp-"));
  const result = spawnSync("/bin/sh", ["-c", await commands(event)], {
    input: JSON.stringify({
      hook_event_name: event,
      session_id: "s1",
      stop_hook_active: false,
      ...input,
    }),
    encoding: "utf8",
    cwd: repo,
    env: {
      PATH: Bun.env.PATH ?? "",
      HOME: Bun.env.HOME ?? "",
      TMPDIR: tmp,
      CLAUDE_PROJECT_DIR: repo,
      ...env,
    },
  });
  return { status: result.status, stdout: result.stdout.trim() };
}

describe("the Stop and SubagentStop hook commands", () => {
  test("a failing check blocks through the JSON decision, with exit 0", async () => {
    const lock = sh(feature, ["git", "rev-parse", "HEAD"]);
    await writeFile(
      join(feature, "NEW-FEAT.md"),
      `## Locked tests\n\nLocked tests: ${lock}\n- \`pkg/tests/a.test.ts\`\n`,
    );
    await writeFile(join(feature, "pkg/tests/a.test.ts"), "expect(1).toBe(1);\n");
    for (const [event, extra] of [
      ["Stop", {}],
      ["SubagentStop", { agent_type: "implementer", agent_id: "a1" }],
    ] as const) {
      const result = await run(event, { cwd: feature, ...extra });
      expect(result.status).toBe(0);
      const output = JSON.parse(result.stdout) as { decision: string; reason: string };
      expect(output.decision).toBe("block");
      expect(output.reason).toContain("locked tests");
    }
  });

  test("a read-only subagent, main, and a ref without the script all pass silently", async () => {
    expect(
      await run("SubagentStop", { cwd: feature, agent_type: "reviewer", agent_id: "r1" }),
    ).toEqual({ status: 0, stdout: "" });
    expect(await run("Stop", { cwd: repo })).toEqual({ status: 0, stdout: "" });
    expect(await run("Stop", { cwd: feature }, { AGENT_GUARD_REF: "refs/heads/nowhere" })).toEqual({
      status: 0,
      stdout: "",
    });
  });
});
