import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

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

it("no workspace's source uses drizzle's EffectLogger layer", () => {
  const files = workspaceSources();
  expect(files).toContain("shared/db-utils/src/effect/d1.ts");
  const using = files.filter((file) =>
    readFileSync(join(REPO_ROOT, file), "utf8").includes("EffectLogger.layer"),
  );
  expect(using).toEqual([]);
});

it("every workspace's source is an input of this package's test:repo task", () => {
  const turbo = Bun.JSONC.parse(
    readFileSync(join(REPO_ROOT, "shared/db-utils/turbo.json"), "utf8"),
  ) as { tasks: Record<string, { inputs?: string[] }> };
  const inputs = (turbo.tasks["test:repo"]?.inputs ?? [])
    .filter((input) => input.startsWith("$TURBO_ROOT$/"))
    .map((input) => new Bun.Glob(input.slice("$TURBO_ROOT$/".length)));
  expect(inputs.some((glob) => glob.match("package.json"))).toBe(true);
  expect(workspaceSources().filter((file) => !inputs.some((glob) => glob.match(file)))).toEqual([]);
});
