import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { changedFiles, deployReason, isAncestor, surface } from "../deploy-surfaces";
import { contentDiff } from "../version-bump";

const SCRIPT = new URL("../deploy-surfaces.ts", import.meta.url).pathname;
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };

async function run(command: string[], cwd: string, env: Record<string, string> = {}) {
  const proc = Bun.spawn(command, {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...GIT_ENV, GITHUB_OUTPUT: "", ...env },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { exitCode, stdout, stderr } = await run(
    ["git", "-c", "user.email=t@example.com", "-c", "user.name=T", ...args],
    cwd,
  );
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  return stdout.trim();
}

async function commit(repo: string, files: Record<string, string>): Promise<string> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), content);
  }
  await git(repo, "add", "-A");
  await git(repo, "commit", "-m", "change");
  return git(repo, "rev-parse", "HEAD");
}

async function withRepo(body: (repo: string, output: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "deploy-surfaces-cli-"));
  try {
    const repo = join(dir, "repo");
    await mkdir(repo);
    await git(repo, "init", "--initial-branch=main", ".");
    await body(repo, join(dir, "github-output"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function parseOutput(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => line.split("=") as [string, string]),
  );
}

const DEV_KEYS = [
  "cire_api",
  "cire_invites",
  "cire_billing",
  "cire_host",
  "cire_vendor",
  "cire_landing",
  "osn_api",
  "musubi_ai",
  "musubi_support",
  "osn_social",
  "musubi_landing",
  "zap_api",
  "pulse_landing",
  "stack_musubi",
  "stack_cire",
  "stack_zap",
  "stack_pulse",
  "any_stack",
];

test("a push deploys the dev surfaces its diff touches, then writes one line per stack", async () => {
  await withRepo(async (repo, output) => {
    const before = await commit(repo, {
      "cire/api/src/a.ts": "1",
      "cire/landing/src/a.astro": "1",
    });
    await commit(repo, { "cire/landing/src/a.astro": "2", "zap/api/src/a.ts": "1" });

    const { exitCode, stdout } = await run(
      ["bun", "run", SCRIPT, "--event", "push", "--base", before],
      repo,
      { GITHUB_OUTPUT: output },
    );

    expect(exitCode).toBe(0);
    expect(stdout).toContain("cire/landing/src/a.astro");
    const written = parseOutput(await readFile(output, "utf8"));
    expect(Object.keys(written)).toEqual(DEV_KEYS);
    expect(written.cire_landing).toBe("true");
    expect(written.cire_api).toBe("false");
    expect(written.zap_api).toBe("true");
    expect(written.stack_cire).toBe("true");
    expect(written.stack_zap).toBe("true");
    expect(written.stack_musubi).toBe("false");
    expect(written.stack_pulse).toBe("false");
    expect(written.any_stack).toBe("true");
  });
});

test("a version-bump-only push sets every stack and any_stack to false", async () => {
  await withRepo(async (repo, output) => {
    const before = await commit(repo, {
      "bun.lock": JSON.stringify(
        { workspaces: { "cire/api": { name: "@cire/api", version: "0.1.0" } } },
        null,
        2,
      ),
      "cire/api/package.json": JSON.stringify({ name: "@cire/api", version: "0.1.0" }, null, 2),
      "cire/api/CHANGELOG.md": "# @cire/api\n",
      ".changeset/note.md": '---\n"@cire/api": patch\n---\n\nfix\n',
    });
    await rm(join(repo, ".changeset/note.md"));
    await commit(repo, {
      "cire/api/package.json": JSON.stringify({ name: "@cire/api", version: "0.1.1" }, null, 2),
      "cire/api/CHANGELOG.md": "# @cire/api\n\n## 0.1.1\n",
    });

    const { exitCode } = await run(
      ["bun", "run", SCRIPT, "--event", "push", "--base", before],
      repo,
      { GITHUB_OUTPUT: output },
    );

    expect(exitCode).toBe(0);
    const written = parseOutput(await readFile(output, "utf8"));
    expect(Object.keys(written)).toEqual(DEV_KEYS);
    expect(Object.values(written)).toEqual(DEV_KEYS.map(() => "false"));
  });
});

test("a dispatch deploys every dev surface without diffing", async () => {
  await withRepo(async (repo, output) => {
    await commit(repo, { "README.md": "1" });

    const { exitCode } = await run(["bun", "run", SCRIPT, "--event", "workflow_dispatch"], repo, {
      GITHUB_OUTPUT: output,
    });

    expect(exitCode).toBe(0);
    const written = parseOutput(await readFile(output, "utf8"));
    expect(Object.values(written)).toEqual(DEV_KEYS.map(() => "true"));
  });
});

test("a push whose base cannot be diffed deploys every dev surface", async () => {
  await withRepo(async (repo, output) => {
    await commit(repo, { "README.md": "1" });

    const { exitCode, stdout } = await run(
      [
        "bun",
        "run",
        SCRIPT,
        "--event",
        "push",
        "--base",
        "0000000000000000000000000000000000000000",
      ],
      repo,
      { GITHUB_OUTPUT: output },
    );

    expect(exitCode).toBe(0);
    expect(stdout).toContain("cannot diff");
    const written = parseOutput(await readFile(output, "utf8"));
    expect(Object.values(written)).toEqual(DEV_KEYS.map(() => "true"));
  });
});

test("with no $GITHUB_OUTPUT the lines go to stdout", async () => {
  await withRepo(async (repo) => {
    await commit(repo, { "README.md": "1" });
    const { exitCode, stdout } = await run(
      ["bun", "run", SCRIPT, "--event", "workflow_dispatch"],
      repo,
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain("cire_api=true\n");
  });
});

test("a run with no --event is refused", async () => {
  await withRepo(async (repo, output) => {
    await commit(repo, { "README.md": "1" });
    const { exitCode, stderr } = await run(["bun", "run", SCRIPT], repo, { GITHUB_OUTPUT: output });
    expect(exitCode).toBe(2);
    expect(stderr).toContain("--event is required");
  });
});

test("a push with no --base is refused", async () => {
  await withRepo(async (repo) => {
    await commit(repo, { "README.md": "1" });
    const { exitCode, stderr } = await run(["bun", "run", SCRIPT, "--event", "push"], repo);
    expect(exitCode).toBe(2);
    expect(stderr).toContain("--base is required");
  });
});

test("changedFiles compares trees, in either direction", async () => {
  await withRepo(async (repo) => {
    const a = await commit(repo, { "x/a.ts": "1" });
    const b = await commit(repo, { "y/b.ts": "1" });
    expect(changedFiles(a, b, repo)).toEqual(["y/b.ts"]);
    expect(changedFiles(b, a, repo)).toEqual(["y/b.ts"]);
    expect(changedFiles(b, b, repo)).toEqual([]);
  });
});

test("changedFiles refuses a revision git could read as an option", async () => {
  await withRepo(async (repo) => {
    const a = await commit(repo, { "x/a.ts": "1" });
    expect(changedFiles("--output=/tmp/x", a, repo)).toBeUndefined();
    expect(changedFiles(a, "--stat", repo)).toBeUndefined();
  });
});

test("changedFiles lists both paths of a moved file, so the surface it left redeploys", async () => {
  await withRepo(async (repo) => {
    const a = await commit(repo, {
      "cire/landing/src/page.astro": "a page long enough to be a move",
    });
    await mkdir(join(repo, "docs"));
    await git(repo, "mv", "cire/landing/src/page.astro", "docs/page.astro");
    await git(repo, "commit", "-m", "move");
    const b = await git(repo, "rev-parse", "HEAD");
    const files = changedFiles(a, b, repo) ?? [];
    expect(files.toSorted()).toEqual(["cire/landing/src/page.astro", "docs/page.astro"]);
    expect(deployReason(surface("cire_landing"), files, "production")).toBeDefined();
  });
});

const ODD_NAMES = [
  "cire/landing/src/my page.astro",
  "cire/landing/src/café.astro",
  'cire/landing/src/say "hi".astro',
  "cire/landing/src/back\\slash.astro",
  "cire/landing/src/tab\there.astro",
  "cire/landing/src/two\nlines.astro",
];

test("changedFiles lists each name as written, whatever bytes it holds", async () => {
  await withRepo(async (repo) => {
    await git(repo, "config", "core.quotepath", "true");
    const a = await commit(repo, { "README.md": "1" });
    const b = await commit(repo, Object.fromEntries(ODD_NAMES.map((name) => [name, "1"])));
    expect(changedFiles(a, b, repo)?.toSorted()).toEqual(ODD_NAMES.toSorted());
  });
});

test("a file's name cannot write a workflow command into the run log", async () => {
  await withRepo(async (repo, output) => {
    const before = await commit(repo, { "README.md": "1" });
    await commit(repo, {
      "cire/landing/src/x\n::warning::forged\u001b[31m.astro": "1",
      "::warning::top-level": "1",
      " ::warning::after a no-break space": "1",
      "\u0085::warning::after a next-line character": "1",
      " ::warning::after an em space": "1",
    });
    const { exitCode, stdout } = await run(
      ["bun", "run", SCRIPT, "--event", "push", "--base", before],
      repo,
      { GITHUB_OUTPUT: output },
    );
    expect(exitCode).toBe(0);
    const trimmed = (line: string) => line.replace(/^[\s\u0085]+/, "");
    const commands = stdout.split(/\r?\n|\r/).filter((line) => trimmed(line).startsWith("::"));
    expect(commands).toEqual([]);
    expect(stdout).not.toContain("\u001b");
    expect(stdout).toContain("  - cire/landing/src/x\\u000a::warning::forged\\u001b[31m.astro\n");
    expect(stdout).toContain("  - ::warning::top-level\n");
    expect(parseOutput(await readFile(output, "utf8")).cire_landing).toBe("true");
  });
});

test("a push of a file with a non-ASCII name deploys its surface", async () => {
  await withRepo(async (repo, output) => {
    const before = await commit(repo, { "README.md": "1" });
    await commit(repo, { "cire/landing/src/café.astro": "1" });
    const { exitCode, stdout } = await run(
      ["bun", "run", SCRIPT, "--event", "push", "--base", before],
      repo,
      { GITHUB_OUTPUT: output },
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain("cire_landing: true (cire/landing/src/café.astro changed)");
    const written = parseOutput(await readFile(output, "utf8"));
    expect(Object.keys(written)).toEqual(DEV_KEYS);
    expect(written.cire_landing).toBe("true");
    expect(written.stack_cire).toBe("true");
    expect(written.osn_api).toBe("false");
  });
});

test("dev and the production planner list the same names for the same commits", async () => {
  await withRepo(async (repo) => {
    await git(repo, "config", "core.quotepath", "true");
    const a = await commit(repo, { "README.md": "1" });
    const b = await commit(repo, Object.fromEntries(ODD_NAMES.map((name) => [name, "1"])));
    expect(changedFiles(a, b, repo)).toEqual(contentDiff(b, repo)(a));
  });
});

test("isAncestor answers for commit SHAs only", async () => {
  await withRepo(async (repo) => {
    const a = await commit(repo, { "x/a.ts": "1" });
    const b = await commit(repo, { "x/a.ts": "2" });
    expect(isAncestor(a, b, repo)).toBe(true);
    expect(isAncestor(b, a, repo)).toBe(false);
    expect(isAncestor(a, a, repo)).toBe(true);
    expect(isAncestor(a, "main", repo)).toBe(false);
    expect(isAncestor("--help", b, repo)).toBe(false);
  });
});
