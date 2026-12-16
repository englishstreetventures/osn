import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as BunServices from "@effect/platform-bun/BunServices";
import { stripEffects } from "alchemy/Diff";
import { Effect } from "effect";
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

const FIXTURES = resolve(import.meta.dirname, "fixtures/aot");

const cleanBuild = () =>
  apiBundleOptions(
    { entry: join(FIXTURES, "clean-capture.ts") },
    { stage: "dev", vars: {}, secrets: [], bindings: [] },
    [],
  );

const bundle = (build: ReturnType<typeof cleanBuild>, worker = "clean-worker.ts") =>
  Effect.runPromise(
    Effect.gen(function* () {
      const bundler = yield* WorkerBundle;
      return yield* bundler.build({
        id: "clean",
        main: join(FIXTURES, worker),
        compatibility: getCompatibility({
          compatibility: { date: "2025-03-01", flags: ["nodejs_compat", "enable_weak_ref"] },
          isExternal: true,
        }),
        entry: { kind: "external" },
        stack: { name: "clean", stage: "dev" },
        extraOptions: build,
      });
    }).pipe(Effect.provide(BunServices.layer)),
  );

const hooksOf = (build: ReturnType<typeof aotBuild> | undefined): string[] => {
  const plugins = build?.input?.plugins;
  const plugin = (Array.isArray(plugins) ? plugins[0] : plugins) as
    | Record<string, unknown>
    | undefined;
  return HOOKS.filter((hook) => typeof plugin?.[hook] === "function");
};

describe("DB1: the Worker diff builds the bundle the deploy uploads from the Worker's own build options", () => {
  test("stripEffects alone drops the AOT plugin's hooks, and a build from what it leaves is refused before any upload", async () => {
    const props = { main: "index.ts", build: aotBuild() };
    expect(hooksOf(props.build)).toEqual([...HOOKS]);
    expect(hooksOf(stripEffects(props).build)).toEqual([]);
    await expect(bundle(stripEffects({ build: cleanBuild() }).build)).rejects.toThrow(
      /Could not resolve '\.\/clean-capture'/,
    );
  });

  test("a main module that imports its capture module by any other specifier is refused, since the guard could not hold for it", async () => {
    await expect(bundle(cleanBuild(), "unguarded-worker.ts")).rejects.toThrow(
      /AotCaptureError: .*never imports \.\/clean-capture/,
    );
  });

  test("the same build options whole bundle the capture module through the plugin", async () => {
    const built = await bundle(cleanBuild());
    expect(built.files.map((file) => file.path).filter((path) => !path.endsWith(".map"))).toEqual([
      "clean-worker.js",
    ]);
  });

  test.each(COPIES)("$copy: diff hands the source its build options whole", ({ path }) => {
    const source = readFileSync(join(CLOUDFLARE_DIR, path), "utf8");
    const diff = source.slice(source.indexOf("diff: Effect.fn("));
    const news = /const news = ([^;]+);/.exec(diff)?.[1] ?? "";
    expect(news.replace(/\s+/g, " ")).toBe(
      "desired.build === undefined ? stripEffects(desired) : { ...stripEffects(desired), build: desired.build }",
    );
  });
});
