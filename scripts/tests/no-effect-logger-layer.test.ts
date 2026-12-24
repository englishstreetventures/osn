import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "../..");

function workspaceSources(): string[] {
  const { workspaces } = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
    workspaces: string[];
  };
  const dirs = workspaces.flatMap((pattern) => {
    if (!pattern.endsWith("/*")) return [pattern];
    const parent = pattern.slice(0, -2);
    return readdirSync(join(REPO_ROOT, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${parent}/${entry.name}`);
  });
  return dirs.flatMap((dir) => {
    const src = join(REPO_ROOT, dir, "src");
    if (!existsSync(src)) return [];
    return readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.m?[jt]sx?$/.test(file))
      .map((file) => `${dir}/src/${file}`);
  });
}

test("no workspace's source uses drizzle's EffectLogger layer", () => {
  const files = workspaceSources();
  expect(files).toContain("shared/db-utils/src/effect/d1.ts");
  const using = files.filter((file) =>
    readFileSync(join(REPO_ROOT, file), "utf8").includes("EffectLogger.layer"),
  );
  expect(using).toEqual([]);
});
