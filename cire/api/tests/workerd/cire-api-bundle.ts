import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const API = join(import.meta.dirname, "../..");
const REPO = join(API, "../..");

/** What `bundle-worker.ts` wrote about the bundle. */
interface BuiltWorker {
  readonly main: string;
  readonly routes: readonly string[];
  readonly compatibility: { readonly date: string; readonly flags: readonly string[] };
}

/** Where {@link cireApiBundle} writes. */
export const BUNDLE_DIR = join(API, ".wrangler/cire-api-bundle");

let built: BuiltWorker | undefined;

function build(): BuiltWorker {
  rmSync(BUNDLE_DIR, { recursive: true, force: true });
  const run = Bun.spawnSync(
    [
      "bun",
      join(REPO, "shared/infra/scripts/bundle-worker.ts"),
      join(REPO, "cire/infra/tests/workerd/bundle-source.ts"),
      "dev",
      "CireApi",
      BUNDLE_DIR,
    ],
    { cwd: API, stdout: "pipe", stderr: "pipe" },
  );
  if (run.exitCode !== 0) throw new Error(`bundle-worker failed: ${run.stderr.toString()}`);
  return JSON.parse(readFileSync(join(BUNDLE_DIR, "worker.json"), "utf8")) as BuiltWorker;
}

/** cire-api's dev bundle, as the cire stack builds it: built once, for every test file of the run. */
export const cireApiBundle = (): BuiltWorker => (built ??= build());
