import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import { BILLING_WORKER_BUILD, BILLING_WORKER_COMPATIBILITY } from "@cire/infra/billing-worker";
import * as BunServices from "@effect/platform-bun/BunServices";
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
  readonly sources?: readonly string[];
}

const UPS = /^(?:\.\.\/)+/;

const textOf = (content: string | Uint8Array) =>
  typeof content === "string" ? content : new TextDecoder().decode(content);

function sourcesOf(maps: readonly string[]): string[] {
  const named = maps
    .flatMap((map) => (JSON.parse(map) as { readonly sources?: readonly string[] }).sources ?? [])
    .filter((source) => !source.includes("node_modules/"));
  const entry = named
    .filter((source) => BILLING_ENTRY.endsWith(`/${source.replace(UPS, "")}`))
    .toSorted((a, b) => b.replace(UPS, "").length - a.replace(UPS, "").length)[0];
  if (entry === undefined) return [];
  const rest = entry.replace(UPS, "");
  const ups = (entry.length - rest.length) / 3;
  const base = join(
    BILLING_ENTRY.slice(0, -rest.length),
    ...Array.from({ length: ups }, () => "_"),
  );
  return [...new Set(named.map((source) => relative(REPO_ROOT, resolve(base, source))))].toSorted();
}

/**
 * Bundles the billing Worker into `dir` as the cire stack deploys it: Alchemy's
 * rolldown path, the stack's compatibility and its build options. The
 * manifest lists the modules, the entry first, and the repository files the
 * bundle was built from.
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
        extraOptions: {
          input: { external: [...BILLING_WORKER_BUILD.input.external] },
          output: BILLING_WORKER_BUILD.output,
        },
      });
    }).pipe(Effect.provide(BunServices.layer)),
  );
  const modules = bundle.files.filter((file) => !file.path.endsWith(".map"));
  for (const file of modules) {
    mkdirSync(dirname(join(dir, file.path)), { recursive: true });
    writeFileSync(join(dir, file.path), file.content);
  }
  const maps = bundle.files.filter((file) => file.path.endsWith(".map"));
  const manifest: Manifest = {
    modules: modules.map((file) => file.path),
    sources: sourcesOf(maps.map((file) => textOf(file.content))),
  };
  writeFileSync(join(dir, BUNDLE_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
}

/** A built bundle: its directory, its module paths with the entry first, and the repository files it was built from. */
export interface BillingBundle {
  readonly root: string;
  readonly modules: readonly string[];
  readonly sources: readonly string[];
}

/** The bundle in `dir`, or `null` when `dir` holds none. */
export function readBundle(dir: string): BillingBundle | null {
  const path = join(dir, BUNDLE_MANIFEST);
  if (!existsSync(path)) return null;
  const manifest = JSON.parse(readFileSync(path, "utf8")) as Manifest;
  return {
    root: dir,
    modules: manifest.modules.map((module) => join(dir, module)),
    sources: manifest.sources ?? [],
  };
}
