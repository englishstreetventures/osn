import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO_ROOT = new URL("../..", import.meta.url).pathname;

let base = "";
let repo = "";
let marker = "";

function git(dir: string, ...args: string[]): string {
  const result = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
    { cwd: dir, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function script(name: string, input: unknown): string {
  const result = spawnSync("bun", [join(REPO_ROOT, "scripts", name)], {
    cwd: base,
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { PATH: Bun.env.PATH ?? "", HOME: base, CLAUDE_PROJECT_DIR: repo },
  });
  expect(result.status).toBe(0);
  return result.stdout;
}

const stop = () =>
  script("stop-check.ts", {
    hook_event_name: "Stop",
    transcript_path: join(base, "s1.jsonl"),
    cwd: repo,
  });

const reset = () =>
  script("agent-guard.ts", {
    tool_name: "Bash",
    tool_input: { command: "git reset --hard" },
    cwd: repo,
  });

const touches = () => `sh -c 'touch "${marker}"; cat'`;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "hook-git-config-")));
  repo = join(base, "osn");
  marker = join(base, "ran");
  mkdirSync(join(repo, "tests"), { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, ".gitignore"), "NEW-FEAT.md\n");
  writeFileSync(join(repo, "tests/a.test.ts"), "expect(1).toBe(1);\nexpect(2).toBe(2);\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "first");
  git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(repo, "switch", "-q", "-c", "feat/x");
  writeFileSync(
    join(repo, "NEW-FEAT.md"),
    `Locked tests: ${git(repo, "rev-parse", "HEAD")}\n- \`tests/a.test.ts\`\n`,
  );
  writeFileSync(join(repo, "tests/a.test.ts"), "expect(1).toBe(1);\n");
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function bothAnswerAndRunNothing(): void {
  expect(stop()).toContain("locked tests");
  expect(reset()).toContain("would discard uncommitted work");
  expect(existsSync(marker)).toBe(false);
}

test("a configured fsmonitor does not run", () => {
  git(repo, "config", "core.fsmonitor", touches());
  bothAnswerAndRunNothing();
});

test.each(["x", "x=y", "X.y z"])("a configured clean filter named %p does not run", (name) => {
  writeFileSync(join(repo, ".git/info/attributes"), `* filter=${name.split(" ")[0]}\n`);
  for (const key of [name, name.split(" ")[0] ?? ""]) {
    git(repo, "config", `filter.${key}.clean`, touches());
    git(repo, "config", `filter.${key}.required`, "true");
  }
  bothAnswerAndRunNothing();
});

test("a configured filter process does not run", () => {
  writeFileSync(join(repo, ".git/info/attributes"), "* filter=x\n");
  git(repo, "config", "filter.x.process", touches());
  bothAnswerAndRunNothing();
});

test("a configured textconv or external diff does not run", () => {
  writeFileSync(join(repo, ".git/info/attributes"), "* diff=y\n");
  git(repo, "config", "diff.y.textconv", touches());
  git(repo, "config", "diff.y.command", touches());
  git(repo, "config", "diff.external", touches());
  bothAnswerAndRunNothing();
});

test("a nested repository's filter does not run", () => {
  const nested = join(repo, "nested");
  mkdirSync(nested);
  git(nested, "init", "-q", "-b", "main");
  writeFileSync(join(nested, "f.txt"), "a\n");
  git(nested, "add", ".");
  git(nested, "commit", "-q", "-m", "nested");
  git(repo, "add", "nested");
  git(repo, "commit", "-q", "-m", "gitlink");
  writeFileSync(join(nested, ".git/info/attributes"), "* filter=x\n");
  git(nested, "config", "filter.x.clean", touches());
  writeFileSync(join(nested, "f.txt"), "b\n");
  bothAnswerAndRunNothing();
});

test("a missing object is not fetched from a configured remote", () => {
  const blob = git(repo, "rev-parse", "HEAD:tests/a.test.ts");
  rmSync(join(repo, ".git/objects", blob.slice(0, 2), blob.slice(2)));
  git(repo, "config", "core.repositoryformatversion", "1");
  git(repo, "config", "extensions.partialClone", "x");
  git(repo, "config", "remote.x.promisor", "true");
  git(repo, "config", "remote.x.url", join(base, "none"));
  git(repo, "config", "remote.x.uploadpack", `touch "${marker}";`);
  expect(stop()).toContain("locked tests");
  reset();
  expect(existsSync(marker)).toBe(false);
});

test("a filter listed after a megabyte of other settings does not run", () => {
  writeFileSync(join(repo, ".git/info/attributes"), "* filter=x\n");
  const padding = Array.from(
    { length: 1300 },
    (_, k) => `[filter "${k}${"p".repeat(1000)}"]\n\tunused = 1\n`,
  );
  writeFileSync(join(base, "padding"), padding.join(""));
  git(repo, "config", "include.path", join(base, "padding"));
  git(repo, "config", "filter.x.clean", touches());
  stop();
  reset();
  expect(existsSync(marker)).toBe(false);
});

test("a filter whose name is not valid UTF-8 does not run", () => {
  const name = Buffer.from([0x78, 0xff]);
  writeFileSync(
    join(repo, ".git/info/attributes"),
    Buffer.concat([Buffer.from("* filter="), name, Buffer.from("\n")]),
  );
  writeFileSync(
    join(base, "filter"),
    Buffer.concat([
      Buffer.from('[filter "'),
      name,
      Buffer.from(`"]\n\tclean = "sh -c 'touch ${marker}; cat'"\n`),
    ]),
  );
  git(repo, "config", "include.path", join(base, "filter"));
  spawnSync("git", ["diff"], { cwd: repo });
  expect(existsSync(marker)).toBe(true);
  rmSync(marker);
  stop();
  reset();
  expect(existsSync(marker)).toBe(false);
});
