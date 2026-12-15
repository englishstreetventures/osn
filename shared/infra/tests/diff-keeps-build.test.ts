import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { stripEffects } from "alchemy/Diff";
import { describe, expect, test } from "vitest";

import { apiBundleOptions } from "../src/aot";
import { cloudflareDir } from "./support/cloudflare-dir";

const COPIES = [
  { copy: "src", path: "src/Workers/WorkerProvider.ts" },
  { copy: "lib", path: "lib/Workers/WorkerProvider.js" },
] as const;

const CLOUDFLARE_DIR = cloudflareDir();

const HOOKS = ["buildStart", "buildEnd", "resolveId", "load", "transform"] as const;

const aotBuild = () =>
  apiBundleOptions(
    { entry: resolve(import.meta.dirname, "fixtures/api-worker/index.ts") },
    { stage: "dev", vars: {}, secrets: [], bindings: [] },
    [],
  );

const hooksOf = (build: ReturnType<typeof aotBuild> | undefined): string[] => {
  const plugins = build?.input?.plugins;
  const plugin = (Array.isArray(plugins) ? plugins[0] : plugins) as
    | Record<string, unknown>
    | undefined;
  return HOOKS.filter((hook) => typeof plugin?.[hook] === "function");
};

describe("DB1: the Worker diff builds the bundle the deploy uploads from the Worker's own build options", () => {
  test("stripEffects alone drops the AOT plugin's hooks, so a diff that builds from it ships a bundle without the plugin", () => {
    const props = { main: "index.ts", build: aotBuild() };
    expect(hooksOf(props.build)).toEqual([...HOOKS]);
    expect(hooksOf(stripEffects(props).build)).toEqual([]);
  });

  test.each(COPIES)("$copy: diff hands the source its build options whole", ({ path }) => {
    const source = readFileSync(join(CLOUDFLARE_DIR, path), "utf8");
    const diff = source.slice(source.indexOf("diff: Effect.fn("));
    const news = /const news = ([^;]+);/.exec(diff)?.[1] ?? "";
    expect(news.replace(/\s+/g, " ")).toBe(
      "desired.build === undefined ? stripEffects(desired) : { ...stripEffects(desired), build: desired.build }",
    );
  });

  test("the patched props keep every hook of the AOT plugin", () => {
    const desired = { main: "index.ts", build: aotBuild() };
    const news = { ...stripEffects(desired), build: desired.build };
    expect(hooksOf(news.build)).toEqual([...HOOKS]);
  });
});
