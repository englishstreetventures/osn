import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import { BILLING_WORKER_COMPATIBILITY } from "@cire/infra/billing-worker";
import * as BunServices from "@effect/platform-bun/BunServices";
import { WORKER_BUNDLE_EXTERNAL } from "@shared/infra";
import { Effect } from "effect";

import { REPO_ROOT } from "./config";

/** The billing Worker's entry, the `main` the cire stack deploys. */
export const BILLING_ENTRY = join(REPO_ROOT, "cire/billing/src/entry.ts");

/** The file in a bundle directory that lists its modules, the entry first. */
export const BUNDLE_MANIFEST = "bundle.json";

/** The compatibility date and flags the Worker deploys under, as Alchemy completes them. */
export const billingCompatibility = () =>
  getCompatibility({
    main: BILLING_ENTRY,
    bundle: true,
    compatibility: {
      date: BILLING_WORKER_COMPATIBILITY.date,
      flags: [...BILLING_WORKER_COMPATIBILITY.flags],
    },
    isExternal: true,
  });

interface Manifest {
  readonly modules: readonly string[];
}

/**
 * Bundles the billing Worker into `dir` as the cire stack deploys it: Alchemy's
 * rolldown path, the stack's compatibility and its one build option.
 */
export async function buildBillingBundle(dir: string): Promise<void> {
  const bundle = await Effect.runPromise(
    Effect.gen(function* () {
      const bundler = yield* WorkerBundle;
      return yield* bundler.build({
        id: "BillingApiCire",
        main: BILLING_ENTRY,
        compatibility: billingCompatibility(),
        entry: { kind: "external" },
        stack: { name: "cire", stage: "dev" },
        extraOptions: { input: { external: [...WORKER_BUNDLE_EXTERNAL] } },
      });
    }).pipe(Effect.provide(BunServices.layer)),
  );
  const modules = bundle.files.filter((file) => !file.path.endsWith(".map"));
  for (const file of modules) {
    mkdirSync(dirname(join(dir, file.path)), { recursive: true });
    writeFileSync(join(dir, file.path), file.content);
  }
  const manifest: Manifest = { modules: modules.map((file) => file.path) };
  writeFileSync(join(dir, BUNDLE_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
}

/** A built bundle: its directory and its module paths, the entry first. */
export interface BillingBundle {
  readonly root: string;
  readonly modules: readonly string[];
}

/** The bundle in `dir`, or `null` when `dir` holds none. */
export function readBundle(dir: string): BillingBundle | null {
  const path = join(dir, BUNDLE_MANIFEST);
  if (!existsSync(path)) return null;
  const manifest = JSON.parse(readFileSync(path, "utf8")) as Manifest;
  return { root: dir, modules: manifest.modules.map((module) => join(dir, module)) };
}
