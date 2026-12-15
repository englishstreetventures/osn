import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type * as Cloudflare from "@alchemy.run/cloudflare";
import { Data, type Redacted } from "effect";

import { apiBundleOptions, ELYSIA_AOT_BUILD_VAR, type ApiWorkerAot } from "./aot";
import { PREBUILT_MODULE_RULES } from "./prebuilt";
import { refuseUnadopted } from "./production";
import { PRODUCTION_ADOPTIONS } from "./production-sites";
import { SECRET_INVENTORY, tierSecrets, type WorkerKey } from "./secrets/inventory";
import { tierOf, type Tier } from "./stage";

export interface ApiWorkerObservability {
  /**
   * Workers Logs. Off sends `enabled: false`, as a Wrangler config with no
   * `observability.enabled` uploads it, and holds invocation logs off.
   */
  readonly logs: boolean;
  readonly headSamplingRate: number;
  readonly redactQueryString: boolean;
  readonly traces: { readonly enabled: boolean; readonly headSamplingRate?: number };
  /** Off unless set: cire-api and cire-invites carry wedding slugs and names in request paths. */
  readonly invocationLogs?: boolean;
  /** Workers Issues error detection. Alchemy turns it off on the next full deploy when omitted. */
  readonly issues: boolean;
}

/** A Worker's static assets: the built directory and how requests reach it. */
export interface WorkerAssetsInput {
  readonly directory: string;
  readonly htmlHandling:
    | "auto-trailing-slash"
    | "force-trailing-slash"
    | "drop-trailing-slash"
    | "none";
  readonly notFoundHandling: "none" | "404-page" | "single-page-application";
  /** `true` sends every request to the Worker first; a rule list sends only matching paths. */
  readonly runWorkerFirst: boolean | readonly string[];
}

/**
 * Every setting where Alchemy's default differs from today's Wrangler config
 * is required. `bundle` and `assets` say whether `main` is source Alchemy
 * bundles or a prebuilt Worker uploaded as it is, and which static assets
 * the Worker serves beside it.
 */
export interface ApiWorkerInput {
  /** The Worker's entry in the secret inventory, which `secrets` must match for the stage's tier. */
  readonly worker: WorkerKey;
  /** The deployed script name; adoption keys on it. */
  readonly name: string;
  readonly stage: string;
  /** The entry module, relative to the stack's working directory. */
  readonly main: string;
  /** false: `main` is a prebuilt Worker, uploaded byte for byte with the modules and source maps beside it. */
  readonly bundle: boolean;
  /** The static assets the Worker serves, or null for none. */
  readonly assets: WorkerAssetsInput | null;
  /**
   * The module the Elysia AOT plugin captures the app from, for a bundled
   * Worker that runs Elysia; null for one that runs none.
   */
  readonly aot: ApiWorkerAot | null;
  readonly compatibility: { readonly date: string; readonly flags: readonly string[] };
  /** The custom-domain hostname, or null to hold none. */
  readonly domain: string | null;
  readonly crons: readonly string[];
  /** Serve the stable workers.dev URL. */
  readonly workersDev: boolean;
  /** Serve each version at its own workers.dev preview URL; refused on production. */
  readonly previewUrls: boolean;
  /**
   * Plain-text values. Never a name the secret inventory lists for this
   * Worker, except one the stage's own tier lists in `plainVars`.
   */
  readonly vars: Readonly<Record<string, string>>;
  readonly bindings: Cloudflare.WorkerBindingProps;
  readonly secrets: Readonly<Record<string, Redacted.Redacted<string>>>;
  readonly observability: ApiWorkerObservability;
}

/**
 * A static site served from Workers static assets. Alchemy applies the built
 * directory's `_headers`, and its `_redirects` unless `redirectsFile` is
 * false. A site with an `entry` also runs that module for the paths its
 * `runWorkerFirst` rules name; one without uploads no script.
 */
export interface SiteWorkerInput {
  readonly name: string;
  readonly stage: string;
  /** The built site. */
  readonly directory: string;
  /** false sends an empty `_redirects`, which overrides the file in `directory`. */
  readonly redirectsFile: boolean;
  /** The module that serves the paths `runWorkerFirst` names, or null for an assets-only site. */
  readonly entry: {
    readonly main: string;
    readonly compatibility: { readonly date: string; readonly flags: readonly string[] };
    readonly runWorkerFirst: readonly string[];
  } | null;
  readonly domain: string | null;
  readonly workersDev: boolean;
  /** Serve each version at its own workers.dev preview URL; refused on production. */
  readonly previewUrls: boolean;
  readonly htmlHandling:
    | "auto-trailing-slash"
    | "force-trailing-slash"
    | "drop-trailing-slash"
    | "none";
  readonly notFoundHandling: "none" | "404-page" | "single-page-application";
  /** Workers Issues error detection. Alchemy turns it off on the next full deploy when omitted. */
  readonly issues: boolean;
}

export class BindingNameClashError extends Data.TaggedError("BindingNameClashError")<{
  readonly names: readonly string[];
  readonly message: string;
}> {}

export class ProductionObservabilityError extends Data.TaggedError("ProductionObservabilityError")<{
  readonly worker: string;
  readonly message: string;
}> {}

export class ProductionPreviewUrlsError extends Data.TaggedError("ProductionPreviewUrlsError")<{
  readonly worker: string;
  readonly message: string;
}> {}

export class SecretAsPlainBindingError extends Data.TaggedError("SecretAsPlainBindingError")<{
  readonly worker: WorkerKey;
  /** The vars or bindings keys the inventory lists for the Worker. Never values. */
  readonly names: readonly string[];
  readonly message: string;
}> {}

export class ReservedBuildVarError extends Data.TaggedError("ReservedBuildVarError")<{
  readonly worker: string;
  readonly message: string;
}> {}

export class AotWithoutBundleError extends Data.TaggedError("AotWithoutBundleError")<{
  readonly worker: string;
  readonly message: string;
}> {}

export class AotEntryMissingError extends Data.TaggedError("AotEntryMissingError")<{
  readonly worker: string;
  readonly message: string;
}> {}

export class UndeclaredSecretsError extends Data.TaggedError("UndeclaredSecretsError")<{
  readonly worker: WorkerKey;
  readonly tier: Tier;
  /** Names the inventory requires of the Worker on this tier that `secrets` leaves out. Never values. */
  readonly missing: readonly string[];
  /** Names in `secrets` the inventory neither requires nor allows on this tier. Never values. */
  readonly unexpected: readonly string[];
  readonly message: string;
}> {}

function checkDeclaredSecrets(input: ApiWorkerInput): void {
  const tier = tierOf(input.stage);
  const row = tierSecrets(input.worker, tier);
  const passed = new Set(Object.keys(input.secrets));
  const fromEnvironment = row.source === "environment";
  const declared = new Set(fromEnvironment ? [...row.secrets, ...row.optional] : []);
  const missing = fromEnvironment ? row.secrets.filter((name) => !passed.has(name)) : [];
  const unexpected = [...passed].filter((name) => !declared.has(name)).toSorted();
  if (missing.length === 0 && unexpected.length === 0) return;
  const parts = [
    missing.length > 0 ? `required by the inventory but not passed: ${missing.join(", ")}` : "",
    unexpected.length > 0
      ? fromEnvironment
        ? `not in the inventory: ${unexpected.join(", ")}`
        : `passed on a tier whose secrets stay on the Worker: ${unexpected.join(", ")}`
      : "",
  ].filter((part) => part !== "");
  throw new UndeclaredSecretsError({
    worker: input.worker,
    tier,
    missing,
    unexpected,
    message: `${input.name} (${input.worker}, ${tier} tier) secrets ${parts.join("; ")}. Pass requireSecrets() for this Worker and stage.`,
  });
}

const ALCHEMY_RESERVED_PREFIX = "ALCHEMY_";

function clashingNames(groups: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>();
  const clashes = new Set<string>();
  for (const names of groups) {
    for (const name of names) {
      if (seen.has(name) || name.startsWith(ALCHEMY_RESERVED_PREFIX)) clashes.add(name);
      seen.add(name);
    }
  }
  return [...clashes].toSorted();
}

function previewsEnabled(name: string, stage: string, previewUrls: boolean): boolean {
  if (previewUrls && tierOf(stage) === "production") {
    throw new ProductionPreviewUrlsError({
      worker: name,
      message: `${name} on production: version preview URLs must be off.`,
    });
  }
  return previewUrls;
}

function checkPlainBindings(input: ApiWorkerInput): void {
  const entry = SECRET_INVENTORY.find((candidate) => candidate.worker === input.worker);
  const listed = new Set<string>();
  for (const tier of ["dev", "production"] as const) {
    const row = entry?.tiers[tier];
    for (const name of [row?.secrets, row?.optional, row?.forbidden].flat()) {
      if (name !== undefined) listed.add(name);
    }
  }
  const plainVars = new Set(entry?.tiers[tierOf(input.stage)].plainVars ?? []);
  const names = [
    ...Object.keys(input.vars).filter((name) => !plainVars.has(name)),
    ...Object.keys(input.bindings),
  ]
    .filter((name) => listed.has(name))
    .toSorted();
  if (names.length > 0) {
    throw new SecretAsPlainBindingError({
      worker: input.worker,
      names,
      message: `${input.name} (${input.worker}) vars or bindings take names the secret inventory lists: ${names.join(", ")}. Pass a secret through secrets, and never a forbidden name.`,
    });
  }
}

/**
 * The guest site's Worker. It traces every production request: the owner
 * accepted the wedding slug in a traced path. `checkGuestWorker` in
 * `scripts/check-trace-redaction.ts` holds its Wrangler config to the same.
 */
export const GUEST_WORKER: WorkerKey = "cire-invites";

/**
 * The Workers whose request paths name weddings and couples, so an
 * invocation record, which stores the request URL, stays off on production.
 */
export const WEDDING_PATH_WORKERS: readonly WorkerKey[] = ["cire-api", "cire-invites"];

function checkProductionObservability(input: ApiWorkerInput): void {
  if (tierOf(input.stage) !== "production") return;
  const { observability } = input;
  const problems = [
    observability.redactQueryString ? "" : "redactQueryString must be true",
    observability.traces.enabled && input.worker !== GUEST_WORKER
      ? "native traces must be off"
      : "",
    observability.invocationLogs === true && WEDDING_PATH_WORKERS.includes(input.worker)
      ? "invocation logs must be off: its request paths name weddings"
      : "",
  ].filter((problem) => problem !== "");
  if (problems.length > 0) {
    throw new ProductionObservabilityError({
      worker: input.name,
      message: `${input.name} on production: ${problems.join("; ")}.`,
    });
  }
}

const IMPORTS_ELYSIA = /\bfrom\s+["']elysia["']|\bimport\(\s*["']elysia["']\s*\)/;
const SOURCE_FILE = /\.(?:ts|tsx|js|mjs)$/;

function importsElysia(dir: string): boolean {
  return readdirSync(dir, { withFileTypes: true }).some((entry) => {
    if (entry.name === "node_modules") return false;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return importsElysia(path);
    return SOURCE_FILE.test(entry.name) && IMPORTS_ELYSIA.test(readFileSync(path, "utf8"));
  });
}

function checkReservedNames(input: ApiWorkerInput): void {
  const names = [...Object.keys(input.vars), ...Object.keys(input.secrets)];
  if (names.includes(ELYSIA_AOT_BUILD_VAR)) {
    throw new ReservedBuildVarError({
      worker: input.name,
      message: `${input.name}: ${ELYSIA_AOT_BUILD_VAR} is Elysia's build marker; no Worker var or secret may take that name.`,
    });
  }
}

function checkAot(input: ApiWorkerInput): void {
  if (input.aot !== null && !input.bundle) {
    throw new AotWithoutBundleError({
      worker: input.name,
      message: `${input.name}: an AOT capture needs a bundled Worker, and this one uploads a prebuilt main.`,
    });
  }
  const sourceDir = dirname(resolve(input.main));
  if (input.aot === null && input.bundle && existsSync(sourceDir) && importsElysia(sourceDir)) {
    throw new AotEntryMissingError({
      worker: input.name,
      message: `${input.name}: its source imports elysia, which compiles routes with new Function at runtime and workerd refuses that; declare its aot capture entry.`,
    });
  }
}

const routingRules = (rules: boolean | readonly string[]): boolean | string[] =>
  typeof rules === "boolean" ? rules : [...rules];

/**
 * Modules only Bun can load, kept out of every Worker bundle as runtime
 * imports that never run there. `shared/db-utils` loads drizzle's bun-sqlite
 * driver through a non-literal specifier so that a bundler leaves it alone;
 * rolldown folds the constant and would bundle the driver, whose static
 * `bun:sqlite` import workerd cannot resolve.
 */
export const BUN_ONLY_MODULES: readonly string[] = ["drizzle-orm/bun-sqlite"];

/**
 * Rolldown's `external` for every Worker Alchemy bundles. An `input.external`
 * override replaces the list Alchemy sets itself (`lightningcss`, `fsevents`:
 * `@alchemy.run/cloudflare` src/Workers/Sources/Rolldown.ts) rather than
 * adding to it, so that list is repeated first.
 */
export const WORKER_BUNDLE_EXTERNAL: readonly string[] = [
  "lightningcss",
  "fsevents",
  ...BUN_ONLY_MODULES,
];

const emptyCapture = (input: ApiWorkerInput) => ({
  stage: input.stage,
  vars: {},
  secrets: [],
  bindings: [],
});

function captureSecretNames(worker: WorkerKey, tier: Tier): string[] {
  const entry = SECRET_INVENTORY.find((candidate) => candidate.worker === worker);
  const forbidden = new Set(tierSecrets(worker, tier).forbidden);
  const names = Object.values(entry?.tiers ?? {}).flatMap((row) =>
    row.secrets.concat(row.optional),
  );
  return [...new Set(names)].filter((name) => !forbidden.has(name)).toSorted();
}

function bundleOptions(input: ApiWorkerInput): NonNullable<Cloudflare.WorkerProps["build"]> {
  if (input.aot === null)
    return apiBundleOptions(null, emptyCapture(input), WORKER_BUNDLE_EXTERNAL);
  return apiBundleOptions(
    input.aot,
    {
      stage: input.stage,
      vars: input.vars,
      secrets: captureSecretNames(input.worker, tierOf(input.stage)),
      bindings: Object.keys(input.bindings).toSorted(),
    },
    WORKER_BUNDLE_EXTERNAL,
  );
}

/**
 * The Worker's props. On production its name must be in `adoptions`
 * (PRODUCTION_ADOPTIONS), checked after every other production rule, so a
 * refused input names its own fault first.
 */
export function apiWorkerProps(
  input: ApiWorkerInput,
  adoptions: readonly string[] = PRODUCTION_ADOPTIONS,
): Cloudflare.WorkerProps {
  checkReservedNames(input);
  checkDeclaredSecrets(input);
  const clashes = clashingNames([
    Object.keys(input.vars),
    Object.keys(input.bindings),
    Object.keys(input.secrets),
  ]);
  if (clashes.length > 0) {
    throw new BindingNameClashError({
      names: clashes,
      message: `Binding names used twice or reserved by Alchemy: ${clashes.join(", ")}.`,
    });
  }
  checkPlainBindings(input);
  checkProductionObservability(input);
  checkAot(input);
  const workersDev = {
    enabled: input.workersDev,
    previewsEnabled: previewsEnabled(input.name, input.stage, input.previewUrls),
  };
  refuseUnadopted(input.name, input.stage, adoptions);
  const { observability } = input;
  const props: Cloudflare.WorkerProps = {
    name: input.name,
    main: input.main,
    bundle: input.bundle,
    compatibility: { date: input.compatibility.date, flags: [...input.compatibility.flags] },
    domain: input.domain,
    crons: [...input.crons],
    workersDev,
    observability: {
      enabled: observability.logs,
      headSamplingRate: observability.headSamplingRate,
      redactQueryString: observability.redactQueryString,
      logs: {
        enabled: observability.logs,
        invocationLogs: observability.logs && (observability.invocationLogs ?? false),
      },
      traces:
        observability.traces.headSamplingRate === undefined
          ? { enabled: observability.traces.enabled }
          : {
              enabled: observability.traces.enabled,
              headSamplingRate: observability.traces.headSamplingRate,
            },
      issues: { enabled: observability.issues },
    },
    env: { ...input.vars, ...input.bindings, ...input.secrets },
  };
  const built: Cloudflare.WorkerProps = input.bundle
    ? { ...props, build: bundleOptions(input) }
    : { ...props, rules: PREBUILT_MODULE_RULES.map((rule) => ({ globs: [...rule.globs] })) };
  if (input.assets === null) return built;
  return {
    ...built,
    assets: {
      directory: input.assets.directory,
      htmlHandling: input.assets.htmlHandling,
      notFoundHandling: input.assets.notFoundHandling,
      runWorkerFirst: routingRules(input.assets.runWorkerFirst),
    },
  };
}

export function siteWorkerProps(input: SiteWorkerInput): Cloudflare.WorkerProps {
  const routing = {
    directory: input.directory,
    htmlHandling: input.htmlHandling,
    notFoundHandling: input.notFoundHandling,
  };
  const assets = input.redirectsFile ? routing : { ...routing, redirects: "" };
  const props: Cloudflare.WorkerProps = {
    name: input.name,
    assets,
    domain: input.domain,
    workersDev: {
      enabled: input.workersDev,
      previewsEnabled: previewsEnabled(input.name, input.stage, input.previewUrls),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: false },
      issues: { enabled: input.issues },
    },
  };
  const { entry } = input;
  if (entry === null) return props;
  return {
    ...props,
    main: entry.main,
    compatibility: { date: entry.compatibility.date, flags: [...entry.compatibility.flags] },
    assets: { ...assets, runWorkerFirst: [...entry.runWorkerFirst] },
  };
}
