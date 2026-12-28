#!/usr/bin/env bun

import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const REPO = "englishstreetventures/osn";
const FILES: ReadonlyMap<string, string> = new Map([
  ["agent-guard.ts", "scripts/agent-guard.ts"],
  ["stop-check.ts", "scripts/stop-check.ts"],
  ["check-bun-version.sh", "scripts/check-bun-version.sh"],
  ["agent-hooks.ts", "scripts/agent-hooks.ts"],
  ["pr-metrics/index.ts", "tools/pr-metrics/index.ts"],
  ["pr-metrics/format.ts", "tools/pr-metrics/format.ts"],
]);
const COMMIT = /^[0-9a-f]{40}$/;
const DAY = 24 * 60 * 60 * 1000;
const MAIN = "refs/remotes/origin/main";
const INSTALL = `command gh api -H 'Accept: application/vnd.github.raw' 'repos/${REPO}/contents/scripts/agent-hooks.ts?ref=refs/heads/main' | bun --no-env-file --no-install --config=/dev/null run - install`;

const fs = process.getBuiltinModule("node:fs");
const root = join(homedir(), "Library/Application Support/osn-agent-hooks");
const current = join(root, "current");

interface Output {
  readonly status: number | null;
  readonly out: Buffer;
  readonly err: string;
}

function run(command: string, args: readonly string[]): Output {
  const result = process.getBuiltinModule("node:child_process").spawnSync(command, [...args], {
    env: {
      ...process.env,
      GIT_NO_LAZY_FETCH: "1",
      GIT_NO_REPLACE_OBJECTS: "1",
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "core.fsmonitor",
      GIT_CONFIG_VALUE_0: "false",
      GIT_CONFIG_KEY_1: "core.hooksPath",
      GIT_CONFIG_VALUE_1: "/dev/null",
    },
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60_000,
  });
  return {
    status: result.status,
    out: result.stdout ?? Buffer.alloc(0),
    err: result.stderr?.toString().trim() ?? "",
  };
}

function fetched(path: string, commit: string): Buffer {
  const file = run("gh", [
    "api",
    "-H",
    "Accept: application/vnd.github.raw",
    `repos/${REPO}/contents/${path}?ref=${commit}`,
  ]);
  if (file.status !== 0 || file.out.length === 0) {
    throw new Error(`GitHub gave no ${path} at ${commit}. ${file.err}`);
  }
  return file.out;
}

function mainCommit(): string {
  const answer = run("gh", ["api", `repos/${REPO}/git/ref/heads/main`, "--jq", ".object.sha"]);
  const commit = answer.out.toString().trim();
  if (answer.status !== 0 || !COMMIT.test(commit)) {
    throw new Error(`GitHub did not name main's commit. ${answer.err}`);
  }
  return commit;
}

function installedFile(name: string): Buffer | null {
  try {
    return fs.readFileSync(join(current, name));
  } catch {
    return null;
  }
}

function removeOld(keep: string): void {
  for (const name of fs.readdirSync(root)) {
    if (name === "current" || name === keep) continue;
    const path = join(root, name);
    const at = fs.lstatSync(path, { throwIfNoEntry: false })?.mtimeMs;
    if (at !== undefined && Date.now() - at > DAY)
      fs.rmSync(path, { recursive: true, force: true });
  }
}

function install(): void {
  const commit = mainCommit();
  const files = new Map([...FILES].map(([name, path]) => [name, fetched(path, commit)]));
  const changed = [...files].filter(([name, text]) => !installedFile(name)?.equals(text));

  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const version = `${commit}-${randomBytes(6).toString("hex")}`;
  const link = join(root, `current-${version}`);
  try {
    for (const [name, text] of files) {
      const path = join(root, version, name);
      fs.mkdirSync(dirname(path), { recursive: true });
      fs.writeFileSync(path, text);
    }
    fs.writeFileSync(join(root, version, "bunfig.toml"), "");
    fs.writeFileSync(join(root, version, "tsconfig.json"), "{}\n");
    fs.writeFileSync(join(root, version, "commit"), `${commit}\n`);
    fs.symlinkSync(version, link);
    fs.renameSync(link, current);
  } catch (error) {
    fs.rmSync(link, { force: true });
    fs.rmSync(join(root, version), { recursive: true, force: true });
    throw error;
  }
  removeOld(version);
  const names = changed.map(([name]) => name).join(", ");
  process.stdout.write(
    `agent-hooks: installed main at ${commit} in ${root}\nchanged: ${names === "" ? "nothing" : names}\n`,
  );
}

const blobId = (text: Buffer): string =>
  createHash("sha1").update(`blob ${text.length}\0`).update(text).digest("hex");

function staleFiles(project: string): string[] {
  const listed = run("git", ["-C", project, "ls-tree", "-r", MAIN, "--", ...FILES.values()]);
  if (listed.status !== 0) return [];
  const main = new Map(
    listed.out
      .toString()
      .split("\n")
      .flatMap((line): [string, string][] => {
        const [, id, path] = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line) ?? [];
        return id === undefined || path === undefined ? [] : [[path, id]];
      }),
  );
  return [...FILES]
    .filter(([name, path]) => {
      const text = installedFile(name);
      return text === null || blobId(text) !== main.get(path);
    })
    .map(([name]) => name);
}

const advice = `Only the owner installs, in their own terminal; an agent must not:\n${INSTALL}\n`;

function check(project: string): void {
  const commit = installedFile("commit")?.toString().trim() ?? "";
  if (!COMMIT.test(commit)) {
    process.stdout.write(`The installed copy of the agent hooks names no commit. ${advice}`);
    return;
  }
  const stale = staleFiles(project);
  if (stale.length === 0) return;
  const isBehind =
    run("git", ["-C", project, "merge-base", "--is-ancestor", commit, MAIN]).status === 0;
  if (!isBehind) return;
  process.stdout.write(
    `The agent hooks run an installed copy, and main has moved past it in: ${stale.join(", ")}. ${advice}`,
  );
}

const [action, project] = process.argv.slice(2);
if (import.meta.main) {
  if (action === "install") {
    try {
      install();
    } catch (error) {
      process.stderr.write(
        `agent-hooks: nothing was installed. ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exit(1);
    }
  } else if (action === "check" && project !== undefined) {
    check(project);
  } else {
    process.stderr.write("usage: agent-hooks.ts install | check <project>\n");
    process.exit(1);
  }
}
