import { expect, setDefaultTimeout, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { git, run, SCRIPT, seedOrigin, withBareLayout } from "./bare-layout";

setDefaultTimeout(30_000);

test("run from the main worktree, it guards the directory above it", async () => {
  await withBareLayout(async (root) => {
    const { exitCode, stdout } = await run(["bun", "run", SCRIPT], join(root, "main"));

    expect(exitCode).toBe(0);
    expect(stdout).toContain("settings: created");
    expect(stdout).toContain("skills: linked");

    const settings = await readFile(join(root, ".claude", "settings.json"), "utf8");
    expect(settings).toContain("bare-root-guard");
    expect(settings).toContain("STOP");
    expect(await readlink(join(root, ".claude", "skills"))).toBe("../main/.claude/skills");
    expect(await readFile(join(root, ".claude", "skills", "new-feat", "SKILL.md"), "utf8")).toBe(
      "real skill",
    );
  });
});

test("a second run reports both as unchanged", async () => {
  await withBareLayout(async (root) => {
    await run(["bun", "run", SCRIPT], join(root, "main"));
    const { exitCode, stdout } = await run(["bun", "run", SCRIPT], join(root, "main"));

    expect(exitCode).toBe(0);
    expect(stdout).toContain("settings: unchanged");
    expect(stdout).toContain("skills: unchanged");
  });
});

test("it refuses an unreadable settings.json and says the guard is not installed", async () => {
  await withBareLayout(async (root) => {
    await mkdir(join(root, ".claude"), { recursive: true });
    await writeFile(join(root, ".claude", "settings.json"), "{ broken");

    const { exitCode, stdout, stderr } = await run(["bun", "run", SCRIPT], join(root, "main"));

    expect(exitCode).toBe(0);
    expect(stdout).toContain("settings: refused");
    expect(stderr).toContain("NOT installed");
    expect(await readFile(join(root, ".claude", "settings.json"), "utf8")).toBe("{ broken");
  });
});

test("in an ordinary clone it writes nothing and exits 0", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bootstrap-bare-root-cli-plain-"));
  try {
    const origin = await seedOrigin(dir);
    const clone = join(dir, "osn");
    await git(dir, "clone", origin, clone);

    const { exitCode, stdout } = await run(["bun", "run", SCRIPT], clone);

    expect(exitCode).toBe(0);
    expect(stdout).toContain("nothing to do");
    expect(await Bun.file(join(dir, ".claude", "settings.json")).exists()).toBe(false);
    expect(await Bun.file(join(clone, ".claude", "settings.json")).exists()).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("when the guard cannot be written, it says so, leaves no temporary file and goes on", async () => {
  await withBareLayout(async (root) => {
    const claudeDir = join(root, ".claude");
    await mkdir(claudeDir, { recursive: true });
    await chmod(claudeDir, 0o555);
    try {
      const { exitCode, stdout, stderr } = await run(["bun", "run", SCRIPT], join(root, "main"));

      expect(exitCode).toBe(0);
      expect(stdout).toContain("settings: refused");
      expect(stdout).toContain("skills: refused");
      expect(stdout).toContain("mods: created");
      expect(stderr).toContain("NOT installed");
      expect(await readdir(claudeDir)).toEqual([]);
    } finally {
      await chmod(claudeDir, 0o755);
    }
  });
});
