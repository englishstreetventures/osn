import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../../../..");
const HELPER = join(REPO, "shared/infra/scripts/bundle-worker.ts");
const SOURCE = join(REPO, "pulse/infra/tests/workerd/bundle-source.ts");

/** What `bundle-worker.ts` writes beside the bundle. */
export interface BuiltWorker {
  readonly main: string;
  readonly modules: readonly string[];
  readonly compatibility: { readonly date: string; readonly flags: readonly string[] };
  readonly bindings: Readonly<Record<string, string>>;
  readonly routes: readonly string[];
  readonly validated: Readonly<Record<string, readonly ("body" | "query")[]>>;
}

/** Builds pulse-api with its AOT capture in a separate Bun process, as a deploy would. */
export function buildPulseApi(
  stage: "dev" | "production",
  outdir: string,
  options: { readonly aot?: boolean } = {},
): BuiltWorker {
  rmSync(outdir, { recursive: true, force: true });
  const { NODE_ENV: _unset, ...env } = process.env;
  const run = spawnSync(
    "bun",
    [HELPER, SOURCE, stage, "PulseApi", outdir, ...(options.aot === false ? ["--no-aot"] : [])],
    { cwd: join(REPO, "pulse/infra"), encoding: "utf8", env },
  );
  if (run.status !== 0) throw new Error(`bundle-worker failed:\n${run.stderr}`);
  return JSON.parse(readFileSync(join(outdir, "worker.json"), "utf8"));
}

const shared = new Map<
  "dev" | "production",
  { readonly outdir: string; readonly built: BuiltWorker }
>();

/**
 * pulse-api's AOT bundle for `stage`, built once per test process into the
 * artifacts directory. `bun test tests/d1/` runs every file in one process, so
 * the files that boot the same stage share one build.
 */
export function sharedPulseApi(stage: "dev" | "production"): {
  readonly outdir: string;
  readonly built: BuiltWorker;
} {
  const done = shared.get(stage);
  if (done !== undefined) return done;
  const outdir = join(REPO, "e2e-artifacts", "pulse-api-workerd", `bundle-${stage}`);
  const entry = { outdir, built: buildPulseApi(stage, outdir) };
  shared.set(stage, entry);
  return entry;
}

/** Miniflare's module list for a built Worker: the main module first, source maps left out. */
export function modulesOf(outdir: string, built: BuiltWorker) {
  return [built.main, ...built.modules.filter((module) => module !== built.main)]
    .filter((module) => !module.endsWith(".map"))
    .map((module) => ({ type: "ESModule" as const, path: join(outdir, module) }));
}
