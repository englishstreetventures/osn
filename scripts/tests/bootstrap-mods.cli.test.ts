import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  commitOnOrigin,
  git,
  gitOutput,
  run,
  SCRIPT,
  seedOrigin,
  withBareLayout,
  writeAccount,
} from "./bare-layout";

setDefaultTimeout(30_000);

test("a missing claude-mods is created detached at origin's newest main", async () => {
  await withBareLayout(async (root) => {
    const newest = await commitOnOrigin(join(root, "..", "origin"));
    const { exitCode, stdout } = await run(["bun", "run", SCRIPT], join(root, "main"));

    expect(exitCode).toBe(0);
    expect(stdout).toContain("mods: created");
    const mods = join(root, "claude-mods");
    expect(await gitOutput(mods, "rev-parse", "HEAD")).toBe(newest);
    expect(await gitOutput(mods, "rev-parse", "--abbrev-ref", "HEAD")).toBe("HEAD");
  });
});

test("a claude-mods deleted by hand, and still registered, is created again", async () => {
  await withBareLayout(async (root) => {
    const mods = join(root, "claude-mods");
    await run(["bun", "run", SCRIPT], join(root, "main"));
    await rm(mods, { recursive: true });
    expect(await gitOutput(root, "worktree", "list", "--porcelain")).toContain("claude-mods");

    const { stdout } = await run(["bun", "run", SCRIPT], join(root, "main"));

    expect(stdout).toContain("mods: created");
    expect(await readFile(join(mods, "README.md"), "utf8")).toBe("seed\n");
  });
});

test("an existing claude-mods keeps its commit and its files", async () => {
  await withBareLayout(async (root) => {
    const mods = join(root, "claude-mods");
    await run(["bun", "run", SCRIPT], join(root, "main"));
    const before = await gitOutput(mods, "rev-parse", "HEAD");
    await writeFile(join(mods, "README.md"), "edited\n");
    await commitOnOrigin(join(root, "..", "origin"));

    const { stdout } = await run(["bun", "run", SCRIPT], join(root, "main"));

    expect(stdout).toContain("mods: unchanged");
    expect(await gitOutput(mods, "rev-parse", "HEAD")).toBe(before);
    expect(await readFile(join(mods, "README.md"), "utf8")).toBe("edited\n");
  });
});

test("a claude-mods folder that is not a worktree is left alone and reported", async () => {
  await withBareLayout(async (root) => {
    await mkdir(join(root, "claude-mods"));
    await writeFile(join(root, "claude-mods", "mine.txt"), "mine");

    const { exitCode, stdout } = await run(["bun", "run", SCRIPT], join(root, "main"));

    expect(exitCode).toBe(0);
    expect(stdout).toContain("mods: skipped");
    expect(await readFile(join(root, "claude-mods", "mine.txt"), "utf8")).toBe("mine");
  });
});

test("with origin gone and no origin/main, it says why and still exits 0", async () => {
  await withBareLayout(async (root) => {
    await rm(join(root, "..", "origin"), { recursive: true });

    const { exitCode, stdout } = await run(["bun", "run", SCRIPT], join(root, "main"));

    expect(exitCode).toBe(0);
    expect(stdout).toContain("mods: refused");
    expect(await Bun.file(join(root, "claude-mods", "README.md")).exists()).toBe(false);
  });
});

test("each account whose settings name a missing mods folder is warned about by file", async () => {
  await withBareLayout(async (root) => {
    const home = join(root, "..", "home");
    const good = join(root, "main");
    const gone = join(root, "gone", "mods");
    const first = await writeAccount(home, ".claude", `${good}:${gone}`);
    const second = await writeAccount(home, ".claude-work", gone);
    const fine = await writeAccount(home, ".claude-fine", good);

    const { exitCode, stderr } = await run(["bun", "run", SCRIPT], join(root, "main"), home);

    expect(exitCode).toBe(0);
    const warnings = stderr.split("\n").filter((line) => line.includes("does not exist"));
    expect(warnings).toHaveLength(2);
    expect(warnings.find((line) => line.includes(first))).toContain(gone);
    expect(warnings.find((line) => line.includes(second))).toContain(gone);
    expect(stderr).not.toContain(fine);
  });
});

test("an ordinary clone warns about a missing mods folder too", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bootstrap-bare-root-cli-mods-"));
  try {
    const clone = join(dir, "osn");
    await git(dir, "clone", await seedOrigin(dir), clone);
    const settings = await writeAccount(join(dir, "home"), ".claude", join(dir, "gone"));

    const { exitCode, stderr } = await run(["bun", "run", SCRIPT], clone, join(dir, "home"));

    expect(exitCode).toBe(0);
    expect(stderr).toContain(settings);
    expect(stderr).toContain(join(dir, "gone"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
