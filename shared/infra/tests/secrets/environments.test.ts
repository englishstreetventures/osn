import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { requiredCredentials } from "../../src/accounts";
import { githubExpectations } from "../../src/secrets/compare";
import {
  PER_RUN_WORKFLOW_SECRETS,
  SECRET_INVENTORY,
  WORKFLOW_SECRETS,
} from "../../src/secrets/inventory";
import type { Tier } from "../../src/stage";

const TIERS: readonly Tier[] = ["dev", "production"];
const WORKFLOWS = fileURLToPath(new URL("../../../../.github/workflows/", import.meta.url));

interface Step {
  readonly name?: string;
  readonly if?: string;
}

interface Job {
  readonly environment?: unknown;
  readonly env?: unknown;
  readonly steps?: readonly Step[];
}

interface Workflow {
  readonly on?: {
    readonly workflow_dispatch?: {
      readonly inputs?: { readonly tier?: { readonly options?: readonly string[] } };
    };
  };
  readonly jobs: Readonly<Record<string, Job>>;
}

const secretsRead = (fragment: unknown): string[] => [
  ...new Set(
    [...JSON.stringify(fragment ?? {}).matchAll(/\bsecrets\.([A-Za-z0-9_]+)/g)].map(
      (match) => match[1] ?? "",
    ),
  ),
];

const isTier = (value: unknown): value is Tier => value === "dev" || value === "production";

const OUTSIDE_TIERS: Readonly<Record<string, readonly string[]>> = {
  "stripe-test-mode": ["STRIPE_TEST_SECRET_KEY"],
};

const isOutsideTiers = (value: unknown): value is string =>
  typeof value === "string" && Object.hasOwn(OUTSIDE_TIERS, value);

interface Read {
  readonly where: string;
  readonly name: string;
  readonly tier: Tier | { readonly outside: string } | { readonly unresolved: string };
}

function environmentReads(file: string, workflow: Workflow): Read[] {
  const options = workflow.on?.workflow_dispatch?.inputs?.tier?.options ?? [];
  return Object.entries(workflow.jobs).flatMap(([id, job]): Read[] => {
    if (job.environment === undefined) return [];
    const where = `${file} ${id}`;
    const environment = job.environment;
    if (isTier(environment)) {
      return secretsRead(job).map((name) => ({ where, name, tier: environment }));
    }
    if (isOutsideTiers(environment)) {
      return secretsRead(job).map((name) => ({ where, name, tier: { outside: environment } }));
    }
    if (job.environment !== "${{ inputs.tier }}") {
      return secretsRead(job).map((name) => ({
        where,
        name,
        tier: { unresolved: `environment ${JSON.stringify(job.environment)}` },
      }));
    }
    const [only] = options;
    if (options.length === 1 && isTier(only)) {
      return secretsRead(job).map((name) => ({ where, name, tier: only }));
    }
    const jobLevel: Read[] = secretsRead({ ...job, steps: [] }).map((name) => ({
      where,
      name,
      tier: { unresolved: "a job-level read in a job whose tier is chosen at dispatch" },
    }));
    const stepLevel = (job.steps ?? []).flatMap((step) => {
      const tier = /^inputs\.tier == '([a-z]+)'$/.exec(step.if ?? "")?.[1];
      return secretsRead(step).map((name) => ({
        where: `${where} "${step.name ?? "a step"}"`,
        name,
        tier: isTier(tier) ? tier : { unresolved: `step if ${JSON.stringify(step.if)}` },
      }));
    });
    return jobLevel.concat(stepLevel);
  });
}

const READS = readdirSync(WORKFLOWS)
  .filter((file) => /\.ya?ml$/.test(file))
  .flatMap((file) =>
    environmentReads(file, Bun.YAML.parse(readFileSync(join(WORKFLOWS, file), "utf8")) as Workflow),
  );

const workerSecrets = (tier: Tier): Set<string> =>
  new Set(
    SECRET_INVENTORY.flatMap((entry) =>
      entry.tiers[tier].secrets.concat(entry.tiers[tier].optional),
    ),
  );

describe("the secrets jobs bound to a GitHub Environment read", () => {
  test("each read resolves to one tier or to a declared Environment", () => {
    expect(READS.length).toBeGreaterThan(0);
    expect(
      READS.filter((read) => typeof read.tier === "object" && "unresolved" in read.tier),
    ).toEqual([]);
  });

  test.each(Object.entries(OUTSIDE_TIERS))(
    "%s: its jobs read exactly the secrets declared for it",
    (environment, declared) => {
      const read = READS.filter(
        (one) =>
          typeof one.tier === "object" && "outside" in one.tier && one.tier.outside === environment,
      ).map((one) => one.name);
      expect([...new Set(read)].toSorted()).toEqual([...declared].toSorted());
    },
  );

  test.each(TIERS.map((tier) => [tier] as const))(
    "%s: every name a job reads is one secrets:check-github expects there, required or optional",
    (tier) => {
      const known = new Set([
        ...githubExpectations(tier),
        ...workerSecrets(tier),
        ...PER_RUN_WORKFLOW_SECRETS[tier],
      ]);
      const strays = READS.filter((read) => read.tier === tier && !known.has(read.name)).map(
        (read) => `${read.where}: ${read.name}`,
      );
      expect(strays).toEqual([]);
    },
  );

  test.each(TIERS.map((tier) => [tier] as const))(
    "%s: WORKFLOW_SECRETS and PER_RUN_WORKFLOW_SECRETS, apart, are exactly what its jobs read beyond Worker secrets and credentials",
    (tier) => {
      const others = new Set([...workerSecrets(tier), ...requiredCredentials(tier)]);
      const workflowOnly = [
        ...new Set(
          READS.filter((read) => read.tier === tier && !others.has(read.name)).map(
            (read) => read.name,
          ),
        ),
      ].toSorted();
      expect([...WORKFLOW_SECRETS[tier], ...PER_RUN_WORKFLOW_SECRETS[tier]].toSorted()).toEqual(
        workflowOnly,
      );
    },
  );
});
