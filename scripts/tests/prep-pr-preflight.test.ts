import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  canonicalJson,
  detectAffectedWorkspaces,
  detectScriptsChanges,
  parseStatusZ,
  validateChangesetsInTree,
} from "../prep-pr-preflight";

describe("prep-pr-preflight helpers", () => {
  test("detectAffectedWorkspaces expands root workspaces globs and ignores non-workspace package.json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "preflight-ws-"));
    try {
      await writeFile(
        join(dir, "package.json"),
        JSON.stringify({ name: "root", workspaces: ["osn/*", "tools/oxlint/*"] }),
      );
      await mkdir(join(dir, "osn/api/src"), { recursive: true });
      await writeFile(
        join(dir, "osn/api/package.json"),
        JSON.stringify({ name: "@osn/api", version: "1.0.0" }),
      );
      await mkdir(join(dir, "tools/oxlint/house/src"), { recursive: true });
      await writeFile(
        join(dir, "tools/oxlint/house/package.json"),
        JSON.stringify({ name: "@tools/oxlint-house", version: "0.0.0" }),
      );
      await mkdir(join(dir, "tools/bend"), { recursive: true });
      await writeFile(
        join(dir, "tools/bend/package.json"),
        JSON.stringify({ name: "bend-local", version: "0.0.0" }),
      );

      const affected = detectAffectedWorkspaces(dir, [
        "osn/api/src/index.ts",
        "osn/api/src/routes.ts",
        "tools/oxlint/house/src/rule.ts",
        "tools/bend/bend.sh",
        "AGENTS.md",
      ]);

      expect(affected).toEqual([
        { dir: "osn/api", name: "@osn/api" },
        { dir: "tools/oxlint/house", name: "@tools/oxlint-house" },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("detectAffectedWorkspaces supports object workspaces.packages form", async () => {
    const dir = await mkdtemp(join(tmpdir(), "preflight-ws-obj-"));
    try {
      await writeFile(
        join(dir, "package.json"),
        JSON.stringify({ name: "root", workspaces: { packages: ["cire/*"] } }),
      );
      await mkdir(join(dir, "cire/api/src"), { recursive: true });
      await writeFile(
        join(dir, "cire/api/package.json"),
        JSON.stringify({ name: "@cire/api", version: "0.1.0" }),
      );

      expect(detectAffectedWorkspaces(dir, ["cire/api/src/app.ts"])).toEqual([
        { dir: "cire/api", name: "@cire/api" },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("validateChangesetsInTree flags unknown workspace names and mixed versioned/unversioned changesets", async () => {
    const dir = await mkdtemp(join(tmpdir(), "preflight-cs-"));
    try {
      await writeFile(
        join(dir, "package.json"),
        JSON.stringify({ name: "root", workspaces: ["osn/*", "cire/*"] }),
      );
      await mkdir(join(dir, "osn/api"), { recursive: true });
      await writeFile(
        join(dir, "osn/api/package.json"),
        JSON.stringify({ name: "@osn/api", version: "1.0.0" }),
      );
      await mkdir(join(dir, "cire/host"), { recursive: true });
      await writeFile(join(dir, "cire/host/package.json"), JSON.stringify({ name: "@cire/host" }));
      await mkdir(join(dir, ".changeset"), { recursive: true });
      await writeFile(join(dir, ".changeset/README.md"), "# Changesets\n");
      await writeFile(
        join(dir, ".changeset/good.md"),
        '---\n"@osn/api": patch\n---\n\nValid summary.\n',
      );

      const good = validateChangesetsInTree(dir);
      expect(good.errors).toEqual([]);
      expect(good.files).toEqual([".changeset/good.md"]);

      await writeFile(
        join(dir, ".changeset/unknown.md"),
        '---\n"osn-api": patch\n---\n\nWrong package name.\n',
      );
      await writeFile(
        join(dir, ".changeset/mixed.md"),
        '---\n"@osn/api": patch\n"@cire/host": patch\n---\n\nMixed.\n',
      );

      const bad = validateChangesetsInTree(dir);
      expect(bad.errors.some((e) => e.includes("osn-api"))).toBe(true);
      expect(bad.errors.some((e) => e.includes("mixed.md"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("parseStatusZ parses modified, nested untracked, deleted, and renamed entries", () => {
    const raw = [
      " M osn/api/src/a.ts",
      "?? osn/api/tests/new.test.ts",
      " D old/file.ts",
      "R  new/name.ts",
      "old/name.ts",
      "",
    ].join("\0");

    expect(parseStatusZ(raw)).toEqual([
      "osn/api/src/a.ts",
      "osn/api/tests/new.test.ts",
      "old/file.ts",
      "new/name.ts",
    ]);
  });

  test("canonicalJson ignores object key ordering", () => {
    expect(canonicalJson({ b: 1, a: { y: 2, x: 3 } })).toBe(
      canonicalJson({ a: { x: 3, y: 2 }, b: 1 }),
    );
  });

  test("detectScriptsChanges handles changed scripts, key-order-only diffs, non-scripts edits, added, deleted, untracked, and invalid JSON", async () => {
    const dir = await mkdtemp(join(tmpdir(), "preflight-scripts-"));
    try {
      const git = (args: string[]) => {
        const res = Bun.spawnSync(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
        if (!res.success) throw new Error(res.stderr.toString());
        return res.stdout.toString();
      };
      git(["init", "-b", "main"]);
      git(["config", "user.name", "Test"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "commit.gpgsign", "false"]);

      await mkdir(join(dir, "pkg-reorder"), { recursive: true });
      await mkdir(join(dir, "pkg-deps"), { recursive: true });
      await mkdir(join(dir, "pkg-changed"), { recursive: true });
      await mkdir(join(dir, "pkg-deleted"), { recursive: true });
      await writeFile(
        join(dir, "pkg-reorder/package.json"),
        JSON.stringify({ name: "reorder", scripts: { a: "1", b: "2" } }),
      );
      await writeFile(
        join(dir, "pkg-deps/package.json"),
        JSON.stringify({ name: "deps", scripts: { test: "bun test" }, dependencies: { x: "1.0" } }),
      );
      await writeFile(
        join(dir, "pkg-changed/package.json"),
        JSON.stringify({ name: "changed", scripts: { test: "bun test" } }),
      );
      await writeFile(
        join(dir, "pkg-deleted/package.json"),
        JSON.stringify({ name: "deleted", scripts: { test: "bun test" } }),
      );
      git(["add", "."]);
      git(["commit", "-m", "init"]);
      const fork = git(["rev-parse", "HEAD"]).trim();

      await writeFile(
        join(dir, "pkg-reorder/package.json"),
        JSON.stringify({ name: "reorder", scripts: { b: "2", a: "1" } }, null, 2),
      );
      await writeFile(
        join(dir, "pkg-deps/package.json"),
        JSON.stringify({ name: "deps", scripts: { test: "bun test" }, dependencies: { x: "2.0" } }),
      );
      await writeFile(
        join(dir, "pkg-changed/package.json"),
        JSON.stringify({ name: "changed", scripts: { test: "vitest" } }),
      );
      await rm(join(dir, "pkg-deleted/package.json"));
      await mkdir(join(dir, "pkg-untracked"), { recursive: true });
      await writeFile(
        join(dir, "pkg-untracked/package.json"),
        JSON.stringify({ name: "untracked", scripts: { build: "tsc" } }),
      );
      await mkdir(join(dir, "pkg-broken"), { recursive: true });
      await writeFile(join(dir, "pkg-broken/package.json"), "{ invalid json");

      const changed = detectScriptsChanges(dir, fork, [
        "pkg-reorder/package.json",
        "pkg-deps/package.json",
        "pkg-changed/package.json",
        "pkg-deleted/package.json",
        "pkg-untracked/package.json",
        "pkg-broken/package.json",
      ]);

      expect(changed).toEqual([
        "pkg-broken/package.json",
        "pkg-changed/package.json",
        "pkg-deleted/package.json",
        "pkg-untracked/package.json",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("CLI --no-fetch --json reports committed and uncommitted state accurately without touching network", async () => {
    const dir = await mkdtemp(join(tmpdir(), "preflight-cli-"));
    try {
      const git = (args: string[]) => {
        const res = Bun.spawnSync(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
        if (!res.success) throw new Error(res.stderr.toString());
        return res.stdout.toString();
      };
      git(["init", "-b", "main"]);
      git(["config", "user.name", "Test"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "commit.gpgsign", "false"]);

      await writeFile(
        join(dir, "package.json"),
        JSON.stringify({ name: "root", workspaces: ["osn/*"] }),
      );
      await mkdir(join(dir, "osn/api/src"), { recursive: true });
      await writeFile(
        join(dir, "osn/api/package.json"),
        JSON.stringify({ name: "@osn/api", version: "1.0.0", scripts: { test: "bun test" } }),
      );
      await writeFile(join(dir, "osn/api/src/index.ts"), "export const x = 1;\n");
      git(["add", "."]);
      git(["commit", "-m", "init"]);

      git(["checkout", "-b", "feat/demo"]);
      const scriptPath = join(import.meta.dir, "..", "prep-pr-preflight.ts");

      const emptyRes = Bun.spawnSync(["bun", scriptPath, "--no-fetch", "--json"], {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(emptyRes.exitCode).toBe(0);
      const emptyJson = JSON.parse(emptyRes.stdout.toString()) as {
        changesetRequired: string;
        changedFiles: string[];
      };
      expect(emptyJson.changedFiles).toEqual([]);
      expect(emptyJson.changesetRequired).toBe("no-changes");

      await writeFile(join(dir, "osn/api/src/index.ts"), "// WARNING: test\nexport const x = 2;\n");
      const dirtyRes = Bun.spawnSync(["bun", scriptPath, "--no-fetch", "--json"], {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(dirtyRes.exitCode).toBe(0);
      const dirtyJson = JSON.parse(dirtyRes.stdout.toString()) as {
        base: string;
        uncommittedFiles: string[];
        changedFiles: string[];
        affectedWorkspaces: { dir: string; name: string }[];
        changesetRequired: string;
        reviewScope: string;
        commentDelta: { addedComments: number; dirty: boolean };
      };
      expect(dirtyJson.base).toBe("main");
      expect(dirtyJson.uncommittedFiles).toEqual(["osn/api/src/index.ts"]);
      expect(dirtyJson.changedFiles).toEqual(["osn/api/src/index.ts"]);
      expect(dirtyJson.affectedWorkspaces).toEqual([{ dir: "osn/api", name: "@osn/api" }]);
      expect(dirtyJson.changesetRequired).toBe("required");
      expect(dirtyJson.reviewScope).toBe("full");
      expect(dirtyJson.commentDelta.addedComments).toBe(1);
      expect(dirtyJson.commentDelta.dirty).toBe(true);

      git(["add", "osn/api/src/index.ts"]);
      git(["commit", "-m", "feat: update api"]);
      const textRes = Bun.spawnSync(["bun", scriptPath, "--no-fetch", "--cwd", dir], {
        cwd: tmpdir(),
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(textRes.exitCode).toBe(0);
      const textOut = textRes.stdout.toString();
      expect(textOut).toContain("branch: feat/demo (base: main, diff_base: main)");
      expect(textOut).toContain("workspaces: @osn/api (osn/api)");
      expect(textOut).toContain("changeset: required=required");
      expect(textOut).not.toContain("[includes uncommitted]");

      git(["mv", "osn/api/src/index.ts", "README.md"]);
      const renameRes = Bun.spawnSync(["bun", scriptPath, "--no-fetch", "--json"], {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(renameRes.exitCode).toBe(0);
      const renameJson = JSON.parse(renameRes.stdout.toString()) as {
        affectedWorkspaces: { dir: string; name: string }[];
        changesetRequired: string;
      };
      expect(renameJson.affectedWorkspaces).toEqual([{ dir: "osn/api", name: "@osn/api" }]);
      expect(renameJson.changesetRequired).toBe("required");

      expect(Bun.spawnSync(["bun", scriptPath, "--unknown-flag"], { cwd: dir }).exitCode).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("validateChangesetsInTree fails closed on negated workspaces globs and empty workspace sets", async () => {
    const dir = await mkdtemp(join(tmpdir(), "preflight-neg-"));
    try {
      await writeFile(
        join(dir, "package.json"),
        JSON.stringify({ name: "root", workspaces: ["osn/*", "!osn/private"] }),
      );
      const neg = validateChangesetsInTree(dir);
      expect(neg.errors.some((e) => e.includes("!"))).toBe(true);

      await writeFile(join(dir, "package.json"), JSON.stringify({ name: "root", workspaces: [] }));
      await mkdir(join(dir, ".changeset"), { recursive: true });
      await writeFile(join(dir, ".changeset/a.md"), '---\n"@osn/api": patch\n---\n\nx\n');
      const emptyWs = validateChangesetsInTree(dir);
      expect(emptyWs.errors.some((e) => e.includes("empty workspace"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
