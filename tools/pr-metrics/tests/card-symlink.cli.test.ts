import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = new URL("../index.ts", import.meta.url).pathname;

let base = "";
let repo = "";
let outside = "";

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "pr-metrics-symlink-"));
  repo = join(base, "repo");
  outside = join(base, "outside");
  mkdirSync(repo);
  mkdirSync(outside);
  for (const args of [
    ["init", "-q", "-b", "feat/y"],
    ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"],
  ]) {
    const result = spawnSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: repo });
    if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed`);
  }
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function card(): { status: number | null; stderr: string } {
  const result = spawnSync("bun", [CLI, "--if-absent", "--sessions-dir", join(base, "none")], {
    cwd: repo,
    encoding: "utf8",
    env: { PATH: Bun.env.PATH ?? "", HOME: base },
  });
  return { status: result.status, stderr: result.stderr };
}

test("a card path that is a symlink is replaced, and the file it names is kept", () => {
  const victim = join(outside, "victim.txt");
  writeFileSync(victim, "keep\n");
  mkdirSync(join(repo, ".claude/metrics"), { recursive: true });
  const path = join(repo, ".claude/metrics/feat-y.json");
  symlinkSync(victim, path);
  expect(card().status).toBe(0);
  expect(readFileSync(victim, "utf8")).toBe("keep\n");
  expect(lstatSync(path).isSymbolicLink()).toBe(false);
  expect(readFileSync(path, "utf8")).toContain('"feat/y"');
  expect(readdirSync(join(repo, ".claude/metrics"))).toEqual(["feat-y.json"]);
});

test.each([".claude", ".claude/metrics"])("a symlinked %p is refused", (link) => {
  mkdirSync(join(outside, "metrics"));
  if (link !== ".claude") mkdirSync(join(repo, ".claude"));
  symlinkSync(outside, join(repo, link));
  const result = card();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("symlink");
  expect(readdirSync(outside)).toEqual(["metrics"]);
  expect(readdirSync(join(outside, "metrics"))).toEqual([]);
});

test("a folder swapped for a symlink while GitHub is asked is not written through", () => {
  const metrics = join(repo, ".claude/metrics");
  mkdirSync(metrics, { recursive: true });
  const victim = join(outside, "feat-y.json");
  writeFileSync(victim, "keep\n");
  const bin = join(base, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh\n[ -L "${metrics}" ] || { mv "${metrics}" "${metrics}.old"; ln -s "${outside}" "${metrics}"; }\nexit 1\n`,
    { mode: 0o755 },
  );
  const result = spawnSync(
    "bun",
    [CLI, "--if-absent", "--resolve-issue", "--sessions-dir", join(base, "none")],
    {
      cwd: repo,
      encoding: "utf8",
      env: { PATH: `${bin}:${Bun.env.PATH ?? ""}`, HOME: base },
    },
  );
  expect(lstatSync(metrics).isSymbolicLink()).toBe(true);
  expect(readFileSync(victim, "utf8")).toBe("keep\n");
  expect(readdirSync(outside)).toEqual(["feat-y.json"]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("symlink");
});

test("a .claude linked to an empty folder leaves that folder empty", () => {
  symlinkSync(outside, join(repo, ".claude"));
  expect(card().status).toBe(1);
  expect(readdirSync(outside)).toEqual([]);
});

test("a folder named with --out-dir may be reached through a symlink", () => {
  symlinkSync(outside, join(repo, "cards"));
  const result = spawnSync(
    "bun",
    [CLI, "--out-dir", "cards", "--sessions-dir", join(base, "none")],
    { cwd: repo, env: { PATH: Bun.env.PATH ?? "", HOME: base } },
  );
  expect(result.status).toBe(0);
  expect(readdirSync(outside)).toEqual(["feat-y.json"]);
});

test("a card that cannot be renamed into place leaves no temporary file", () => {
  mkdirSync(join(repo, ".claude/metrics/feat-y.json"), { recursive: true });
  expect(card().status).toBe(1);
  expect(readdirSync(join(repo, ".claude/metrics"))).toEqual(["feat-y.json"]);
});
