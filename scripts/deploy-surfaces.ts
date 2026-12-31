#!/usr/bin/env bun

import { appendFileSync } from "node:fs";

import { PRODUCTION_SITE_MODES, type SiteSurface } from "../shared/infra/src/production-sites";
import { contentDiff } from "./version-bump";

export type Tier = "dev" | "production";

/** One Alchemy stack per product directory: `musubi/infra`, `cire/infra`, `zap/infra`, `pulse/infra`. */
export type StackKey = "musubi" | "cire" | "zap" | "pulse";

export type SurfaceKey =
  | "cire_api"
  | "cire_invites"
  | "cire_billing"
  | "cire_host"
  | "cire_vendor"
  | "cire_landing"
  | "osn_api"
  | "musubi_ai"
  | "musubi_support"
  | "osn_social"
  | "musubi_landing"
  | "zap_api"
  | "pulse_landing";

/** A deploy job: its id in the workflow and the name GitHub shows for it. */
export interface Job {
  readonly id: string;
  readonly name: string;
}

export interface Surface {
  readonly key: SurfaceKey;
  /** Every path whose change redeploys this surface, apart from the shared ones. */
  readonly paths: RegExp;
  /** The stack that deploys this surface on dev. */
  readonly stack: StackKey;
  /**
   * The record job in production-release.yml, after its stack's production
   * job: it carries the surface's production Deployment record, in
   * `production-records`. None for a surface production does not ship yet.
   */
  readonly production?: Job;
  /** The record job in deploy.yml; it carries the surface's dev Deployment record. */
  readonly dev: Job;
}

/** A surface production ships. */
export type ProductionSurface = Surface & { readonly production: Job };

export interface Stack {
  readonly key: StackKey;
  /** The Alchemy job in deploy.yml. */
  readonly job: Job;
  /** The Alchemy job in production-release.yml, for a stack that deploys anything to production. */
  readonly production?: Job;
  /** Paths that redeploy every surface the stack deploys. */
  readonly paths: RegExp;
}

function siteDeploy(key: SiteSurface, record: Job): Job | undefined {
  return PRODUCTION_SITE_MODES[key] === "off" ? undefined : record;
}

export const SURFACES: readonly Surface[] = [
  {
    key: "cire_api",
    paths:
      /^(cire\/api\/|cire\/db\/|cire\/dietary\/|cire\/guest-email\/|cire\/envelope\/(src\/index\.ts|package\.json)$|cire\/invite-frames\/|cire\/places\/|cire\/theme\/|scripts\/(cire-db-|migration-files))/,
    stack: "cire",
    production: { id: "record-cire-api", name: "Record cire/api — production" },
    dev: { id: "deploy-cire-api-dev", name: "Deploy cire/api — dev" },
  },
  {
    key: "cire_invites",
    paths:
      /^(cire\/invites\/|cire\/build-tools\/|cire\/dietary\/|cire\/envelope\/|cire\/guest-email\/|cire\/invite-frames\/|cire\/places\/|cire\/theme\/|cire\/ui\/)/,
    stack: "cire",
    production: { id: "record-cire-invites", name: "Record cire/invites — production" },
    dev: { id: "deploy-cire-invites-dev", name: "Deploy cire/invites — dev" },
  },
  {
    key: "cire_billing",
    paths: /^(cire\/billing\/|shared\/billing-worker\/)/,
    stack: "cire",
    production: { id: "record-cire-billing", name: "Record cire/billing — production" },
    dev: { id: "deploy-cire-billing-dev", name: "Deploy cire/billing — dev" },
  },
  {
    key: "cire_host",
    paths:
      /^(cire\/host\/|cire\/build-tools\/|cire\/dietary\/|cire\/envelope\/(src\/index\.ts|package\.json)$|cire\/guest-email\/|cire\/invite-frames\/|cire\/places\/|cire\/theme\/|cire\/ui\/|cire\/waves\/)/,
    stack: "cire",
    production: siteDeploy("cire_host", {
      id: "record-cire-host",
      name: "Record cire/host — production",
    }),
    dev: { id: "deploy-cire-host-dev", name: "Deploy cire/host — dev" },
  },
  {
    key: "cire_vendor",
    paths:
      /^(cire\/vendor\/|cire\/build-tools\/|cire\/dietary\/|cire\/places\/|cire\/theme\/|cire\/ui\/)/,
    stack: "cire",
    production: siteDeploy("cire_vendor", {
      id: "record-cire-vendor",
      name: "Record cire/vendor — production",
    }),
    dev: { id: "deploy-cire-vendor-dev", name: "Deploy cire/vendor — dev" },
  },
  {
    key: "cire_landing",
    paths: /^(cire\/landing\/|cire\/dietary\/|cire\/ui\/)/,
    stack: "cire",
    production: siteDeploy("cire_landing", {
      id: "record-cire-landing",
      name: "Record cire/landing — production",
    }),
    dev: { id: "deploy-cire-landing-dev", name: "Deploy cire/landing — dev" },
  },
  {
    key: "osn_api",
    paths: /^(osn\/api\/|osn\/db\/)/,
    stack: "musubi",
    production: { id: "record-osn-api", name: "Record osn/api — production" },
    dev: { id: "deploy-osn-api-dev", name: "Deploy osn/api — dev" },
  },
  {
    key: "musubi_ai",
    paths: /^musubi\/ai\//,
    stack: "musubi",
    dev: { id: "deploy-musubi-ai-dev", name: "Deploy musubi/ai — dev" },
  },
  {
    key: "musubi_support",
    paths: /^musubi\/support\//,
    stack: "musubi",
    dev: { id: "deploy-musubi-support-dev", name: "Deploy musubi/support — dev" },
  },
  {
    key: "osn_social",
    paths: /^(musubi\/social\/|osn\/client\/|shared\/ui\/|osn\/auth-ui\/)/,
    stack: "musubi",
    production: siteDeploy("osn_social", {
      id: "record-osn-social",
      name: "Record musubi/social — production",
    }),
    dev: { id: "deploy-osn-social-dev", name: "Deploy musubi/social — dev" },
  },
  {
    key: "musubi_landing",
    paths: /^musubi\/landing\//,
    stack: "musubi",
    production: siteDeploy("musubi_landing", {
      id: "record-musubi-landing",
      name: "Record musubi/landing — production",
    }),
    dev: { id: "deploy-musubi-landing-dev", name: "Deploy musubi/landing — dev" },
  },
  {
    key: "zap_api",
    paths: /^zap\/(?!infra\/)/,
    stack: "zap",
    production: { id: "record-zap-api", name: "Record zap/api — production" },
    dev: { id: "deploy-zap-api-dev", name: "Deploy zap/api — dev" },
  },
  {
    key: "pulse_landing",
    paths: /^pulse\/landing\//,
    stack: "pulse",
    production: siteDeploy("pulse_landing", {
      id: "record-pulse-landing",
      name: "Record pulse/landing — production",
    }),
    dev: { id: "deploy-pulse-landing-dev", name: "Deploy pulse/landing — dev" },
  },
];

/** The surfaces production ships, in map order. */
export const PRODUCTION_SURFACES: readonly ProductionSurface[] = SURFACES.flatMap((s) => {
  const { production } = s;
  return production === undefined ? [] : [{ ...s, production }];
});

/**
 * Every stack, in deploy order. shared/infra/ is the deploy tooling every
 * stack runs. A stack has a production job while it deploys any surface to
 * production (scripts/tests/deploy-surfaces.test.ts holds the two together).
 */
export const STACKS: readonly Stack[] = [
  {
    key: "musubi",
    job: { id: "stack-musubi-dev", name: "Alchemy musubi stack — dev" },
    production: { id: "stack-musubi-production", name: "Alchemy musubi stack — production" },
    paths: /^(musubi\/infra\/|shared\/infra\/)/,
  },
  {
    key: "cire",
    job: { id: "stack-cire-dev", name: "Alchemy cire stack — dev" },
    production: { id: "stack-cire-production", name: "Alchemy cire stack — production" },
    paths: /^(cire\/infra\/|shared\/infra\/)/,
  },
  {
    key: "zap",
    job: { id: "stack-zap-dev", name: "Alchemy zap stack — dev" },
    production: { id: "stack-zap-production", name: "Alchemy zap stack — production" },
    paths: /^(zap\/infra\/|shared\/infra\/)/,
  },
  {
    key: "pulse",
    job: { id: "stack-pulse-dev", name: "Alchemy pulse stack — dev" },
    paths: /^(pulse\/infra\/|shared\/infra\/)/,
  },
];

/** The workflow that deploys each tier. A change to it redeploys that tier. */
export const WORKFLOW_FILE = {
  dev: ".github/workflows/deploy.yml",
  production: ".github/workflows/production-release.yml",
} as const satisfies Record<Tier, string>;

const SURFACE_MAP_FILE = "scripts/deploy-surfaces.ts";

const DEV_CHECK_FILES: ReadonlySet<string> = new Set([
  "scripts/smoke-check.ts",
  "scripts/worker-deployments.ts",
]);

const SURFACE_CHECK_FILES: ReadonlyMap<string, SurfaceKey> = new Map([
  ["scripts/guest-route-parity.ts", "cire_invites"],
  ["scripts/guest-route-parity-reference.js", "cire_invites"],
]);

/**
 * The dev surfaces whose stack job runs the smoke check: every dev surface,
 * the dev targets in scripts/smoke-check.ts's SMOKE_TARGETS.
 * scripts/tests/smoke-targets.test.ts holds the two equal.
 */
export const SMOKE_CHECKED_ON_DEV: ReadonlySet<SurfaceKey> = new Set(SURFACES.map((s) => s.key));

const SHARED_CONTENT =
  /^(shared\/(?!infra\/|billing-worker\/)|patches\/|bun\.lock$|package\.json$|turbo\.json$|tsconfig\.json$|\.browserslistrc$)/;

const LAW_SETS = /^[^/]+\/[^/]+\/laws\/[^/]+\//;

/** Whether a change to `file` can reach anything a surface deploys. */
export function ships(file: string): boolean {
  return !LAW_SETS.test(file);
}

export function isSurfaceKey(value: string): value is SurfaceKey {
  return SURFACES.some((s) => s.key === value);
}

export function surface(key: SurfaceKey): Surface {
  const found = SURFACES.find((s) => s.key === key);
  if (found === undefined) throw new Error(`no surface ${key}`);
  return found;
}

export function stack(key: StackKey): Stack {
  const found = STACKS.find((s) => s.key === key);
  if (found === undefined) throw new Error(`no stack ${key}`);
  return found;
}

/** A stack that deploys anything to production. */
export type ProductionStack = Stack & { readonly production: Job };

/** The stacks with a production job, in deploy order. */
export const PRODUCTION_STACKS: readonly ProductionStack[] = STACKS.flatMap((s) => {
  const { production } = s;
  return production === undefined ? [] : [{ ...s, production }];
});

/**
 * Whether a production stack deploys `target`: every surface production
 * ships. Such a surface ships its stack, and its stack's paths redeploy it.
 */
export function stackDeployed(target: Surface): boolean {
  return target.production !== undefined;
}

/** Whether a change to `file` redeploys every surface on `tier`. */
export function sharedPath(file: string, tier: Tier): boolean {
  return SHARED_CONTENT.test(file) || file === WORKFLOW_FILE[tier] || file === SURFACE_MAP_FILE;
}

/**
 * Whether `file` is part of what production deploys for `target`: its own
 * paths, the shared content, and for a surface its stack deploys on
 * production, its stack's paths. Workflow files and this map are left out —
 * they change how a surface deploys, not the code that deploys — so two
 * commits that differ only there deploy the same thing.
 */
export function changesContent(target: Surface, file: string): boolean {
  if (!ships(file)) return false;
  return (
    SHARED_CONTENT.test(file) ||
    target.paths.test(file) ||
    (stackDeployed(target) && stack(target.stack).paths.test(file))
  );
}

/** Why `files` redeploy `target` on `tier`, or undefined when they do not. */
export function deployReason(
  target: Surface,
  files: readonly string[],
  tier: Tier,
): string | undefined {
  const shipping = files.filter(ships);
  const shared = shipping.find((file) => sharedPath(file, tier));
  if (shared !== undefined) return `${shared} changed, which every surface builds from`;
  const own = shipping.filter((file) => target.paths.test(file));
  if (own.length > 0) {
    return own.length === 1
      ? `${own[0]} changed`
      : `${own[0]} changed, and ${own.length - 1} more of its files`;
  }
  const deploys = tier === "dev" || stackDeployed(target);
  const infra = deploys ? shipping.find((file) => stack(target.stack).paths.test(file)) : undefined;
  if (infra !== undefined) return `${infra} changed, which the ${target.stack} stack deploys`;
  if (tier === "production") return undefined;
  const check = SMOKE_CHECKED_ON_DEV.has(target.key)
    ? shipping.find((file) => DEV_CHECK_FILES.has(file))
    : undefined;
  if (check !== undefined) return `${check} changed, which checks every dev deploy`;
  const surfaceCheck = shipping.find((file) => SURFACE_CHECK_FILES.get(file) === target.key);
  return surfaceCheck === undefined
    ? undefined
    : `${surfaceCheck} changed, which checks this surface's dev deploy`;
}

/**
 * The files that differ between two commits' trees, or undefined when git
 * cannot compare them (an unknown commit, the all-zero SHA GitHub sends for a
 * branch's first push, an orphan left by a force-push). A tree diff, not a
 * merge-base one: whatever differs from the base has to deploy, whichever side
 * of history it is on. `--no-renames` lists both paths of a moved file, so a
 * file moved out of a surface's tree still redeploys that surface. `-z` gives
 * each name as written, whatever bytes it holds, as the surfaces' paths and
 * scripts/release-plan.ts read it; without it git quotes and escapes a name
 * holding a quote, a backslash, a control character or a non-ASCII byte, and
 * the quoted name matches no surface.
 */
export function changedFiles(
  base: string,
  head: string,
  cwd: string,
): readonly string[] | undefined {
  if (!/^[0-9a-f]{4,40}$/i.test(base) || !/^([0-9a-f]{4,40}|HEAD)$/i.test(head)) return undefined;
  const proc = Bun.spawnSync(
    ["git", "diff", "--name-only", "-z", "--no-renames", base, head, "--"],
    { cwd, stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) return undefined;
  return proc.stdout
    .toString()
    .split("\0")
    .filter((name) => name !== "");
}

/**
 * Text for the run log, with each control character written as an escape. The
 * runner reads a log line as a workflow command when it starts with `::` once
 * its leading whitespace is trimmed, and a file's name can hold a line break
 * or start with `::`. So a name is printed escaped, and never first on its
 * line: the CLI puts `- ` before each one.
 */
export function forLog(text: string): string {
  return text.replace(
    // oxlint-disable-next-line no-control-regex -- matching control characters is the point
    /[\u0000-\u001f\u007f]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/**
 * Whether `ancestor` is an ancestor of `descendant` (a commit counts as its own
 * ancestor). False when git cannot tell, including for a revision that is not
 * a commit SHA.
 */
export function isAncestor(ancestor: string, descendant: string, cwd: string): boolean {
  if (!/^[0-9a-f]{4,40}$/i.test(ancestor) || !/^[0-9a-f]{4,40}$/i.test(descendant)) return false;
  const proc = Bun.spawnSync(["git", "merge-base", "--is-ancestor", ancestor, descendant], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  return proc.exitCode === 0;
}

export interface Decision {
  readonly key: SurfaceKey;
  readonly deploy: boolean;
  readonly reason: string;
}

/**
 * Which dev surfaces a run of deploy.yml deploys. A trigger with no diff base
 * (`workflow_dispatch` — an operator asking for a deploy wants all of it) and a
 * push that could not be diffed both deploy everything: a wasted deploy costs a
 * minute, a silently skipped one ships a half-updated tier.
 */
export function devDecisions(input: {
  readonly event: string;
  readonly files: readonly string[] | undefined;
}): readonly Decision[] {
  if (input.event !== "push") {
    return SURFACES.map((s) => ({
      key: s.key,
      deploy: true,
      reason: `event '${input.event}' has no diff base`,
    }));
  }
  const files = input.files;
  if (files === undefined) {
    return SURFACES.map((s) => ({
      key: s.key,
      deploy: true,
      reason: "the push could not be diffed",
    }));
  }
  return SURFACES.map((s) => {
    const reason = deployReason(s, files, "dev");
    return {
      key: s.key,
      deploy: reason !== undefined,
      reason: reason ?? "nothing it builds from changed",
    };
  });
}

export interface StackDecision {
  readonly key: StackKey;
  readonly deploy: boolean;
}

/**
 * Which dev stacks a run of deploy.yml deploys: a stack whose surfaces any
 * decision deploys, or whose own paths the push changed. Every stack, as every
 * surface, on a trigger with no diff base or a push that could not be diffed.
 */
export function devStackDecisions(
  decisions: readonly Decision[],
  files: readonly string[] | undefined,
  event: string,
): readonly StackDecision[] {
  return STACKS.map((s) => ({
    key: s.key,
    deploy:
      event !== "push" ||
      files === undefined ||
      decisions.some((d) => d.deploy && surface(d.key).stack === s.key) ||
      files.some((file) => ships(file) && s.paths.test(file)),
  }));
}

/**
 * `<key>=true|false` per dev surface, then `stack_<key>=true|false` per stack,
 * then `any_stack=true|false`, one per line, in the form $GITHUB_OUTPUT takes.
 */
export function outputLines(
  decisions: readonly Decision[],
  stacks: readonly StackDecision[] = [],
): string {
  return [
    ...decisions.map((d) => `${d.key}=${d.deploy}\n`),
    ...stacks.map((s) => `stack_${s.key}=${s.deploy}\n`),
    `any_stack=${stacks.some((s) => s.deploy)}\n`,
  ].join("");
}

function flag(args: readonly string[], name: string): string {
  const index = args.indexOf(`--${name}`);
  const value = index === -1 ? undefined : args[index + 1];
  if (value === undefined) {
    process.stderr.write(`::error::deploy-surfaces: --${name} is required\n`);
    process.exit(2);
  }
  return value;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const event = flag(args, "event");
  const base = event === "push" ? flag(args, "base") : "";
  const files = event === "push" ? contentDiff("HEAD", process.cwd())(base) : [];
  if (event === "push" && files === undefined) {
    process.stdout.write(`cannot diff against '${forLog(base)}' — deploying every dev surface\n`);
  } else if (files !== undefined && files.length > 0) {
    process.stdout.write(`changed files:\n${files.map((f) => `  - ${forLog(f)}`).join("\n")}\n`);
  }
  const decisions = devDecisions({ event, files });
  for (const d of decisions) {
    process.stdout.write(`  ${d.key}: ${d.deploy} (${forLog(d.reason)})\n`);
  }
  const stacks = devStackDecisions(decisions, files, event);
  for (const s of stacks) process.stdout.write(`  stack ${s.key}: ${s.deploy}\n`);
  const lines = outputLines(decisions, stacks);
  const output = process.env.GITHUB_OUTPUT;
  if (output !== undefined && output !== "") appendFileSync(output, lines);
  else process.stdout.write(lines);
}
