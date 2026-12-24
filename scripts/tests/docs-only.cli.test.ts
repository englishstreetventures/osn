import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "docs-only.sh");

async function classify(
  stdin: string | "terminal" | "devnull",
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const proc = Bun.spawn(["bash", SCRIPT], {
    stdin:
      stdin === "devnull"
        ? "ignore"
        : stdin === "terminal"
          ? "inherit"
          : new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout: stdout.trim(), stderr };
}

const verdict = async (paths: readonly string[]): Promise<string> => {
  const { exitCode, stdout, stderr } = await classify(`${paths.join("\n")}\n`);
  expect(exitCode, stderr).toBe(0);
  return stdout;
};

describe("docs-only.sh", () => {
  test.each([
    ["the wiki alone, any file in it", ["wiki/index.md", "wiki/osn/sessions.md", "wiki/a.canvas"]],
    ["docs/ alone", ["docs/superpowers/plans/2026-10-16-plan.md"]],
    [
      "a README, CHANGELOG or DESIGN.md at the root or a package's root",
      ["README.md", "osn/api/README.md", "cire/host/DESIGN.md", "shared/ui/CHANGELOG.md"],
    ],
    ["a changeset with the prose it describes", [".changeset/a-change.md", "pulse/api/README.md"]],
    [
      "agent instructions, skills and agent definitions (covered by script-tests)",
      [
        "AGENTS.md",
        "CLAUDE.md",
        "skills-lock.json",
        ".claude/skills/prep-pr/SKILL.md",
        ".claude/agents/reviewer.md",
        ".agents/skills/x/SKILL.md",
      ],
    ],
  ])("%s: true", async (_, paths) => {
    expect(await verdict(paths)).toBe("true");
  });

  test.each([
    ["one source file among prose", ["wiki/index.md", "osn/api/src/index.ts"]],
    ["a package manifest", ["wiki/index.md", "osn/api/package.json"]],
    ["the lockfile", ["bun.lock"]],
    ["a workflow", [".github/workflows/ci.yml"]],
    ["a root config file", ["turbo.json"]],
    ["a path that only starts like wiki/", ["wikilinks.ts"]],
    ["a directory that only starts like docs/", ["docs-site/index.ts"]],
  ])("%s: false", async (_, paths) => {
    expect(await verdict(paths)).toBe("false");
  });

  test.each([
    ["a Claude metrics card", [".claude/metrics/foo.json"]],
    ["Claude settings", [".claude/settings.json"]],
    ["a GitHub template", [".github/ISSUE_TEMPLATE/bug.md"]],
    ["markdown under scripts/", ["scripts/README.md"]],
    ["markdown under tools/", ["tools/e2e/README.md"]],
    ["markdown under a src/ directory", ["cire/landing/src/content/post.md"]],
    ["markdown under a tests/ directory", ["osn/api/tests/fixtures/mail.md"]],
  ])("markdown or config code may read, %s: false", async (_, paths) => {
    expect(await verdict(paths)).toBe("false");
  });

  test.each([
    ["no paths", []],
    ["blank lines only", ["", "  "]],
  ])("%s: false", async (_, paths) => {
    expect(await verdict(paths)).toBe("false");
  });

  test.each([
    ["a .. escape", ["wiki/../bun.lock"]],
    ["an absolute path", ["/wiki/index.md"]],
    ["a ./ segment", ["./README.md"]],
    ["a trailing ..", ["wiki/.."]],
  ])("%s: false", async (_, paths) => {
    expect(await verdict(paths)).toBe("false");
  });

  test("nothing piped in: exit 1 and no answer", async () => {
    const { exitCode, stdout } = await classify("devnull");
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
  });
});
