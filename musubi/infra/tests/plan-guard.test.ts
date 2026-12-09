import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { migrationFiles } from "../../../shared/infra/src/migrations";
import { runPlanGuardCli } from "../../../shared/infra/src/plan-guard";
import {
  countLedger,
  type LedgerCounts,
  type LiveState,
} from "../../../shared/infra/src/production-live";
import { matchingLive } from "../../../shared/infra/tests/support/live-state";
import {
  BILLING_DB_MIGRATIONS,
  PRODUCTION_ADOPTED,
  PRODUCTION_DOMAINS,
  PRODUCTION_RESOURCE_KINDS,
} from "../src/declaration";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const DEV_LOG = fileURLToPath(
  new URL("../../../shared/infra/tests/fixtures/alchemy-dev-musubi.log", import.meta.url),
);

const PRODUCTION_LOG = [
  "$ CI=true DO_NOT_TRACK=1 bun alchemy deploy --stage production --dry-run",
  "[20:17:41.001] INFO: Plan · production",
  "[20:17:44.120] INFO: Computing plan",
  "[20:17:45.300] INFO: Plan ready (4.2s)",
  "[20:17:45.301] INFO: Plan: no changes",
  "[20:17:45.301] INFO: [MusubiLanding] noop",
  "[20:17:45.301] INFO: [MusubiSocial] noop",
  "[20:17:45.301] INFO: [OsnApi] noop",
  "[20:17:45.301] INFO: [OsnDb] noop",
  "",
].join("\n");

const ADOPTION_LOG = [
  "[20:17:45.301] INFO: Plan: 1 to create, 1 to adopted, 1 binding changes",
  "[20:17:45.301] INFO: [MusubiLanding] noop",
  "[20:17:45.301] INFO: [MusubiSocial] noop",
  "[20:17:45.301] INFO: [OsnApi] create",
  "[20:17:45.301] INFO: [OsnApi/COORDINATION] create",
  "[20:17:45.301] INFO: [OsnDb] adopted",
  "",
].join("\n");

const LIVE_DOMAINS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(PRODUCTION_DOMAINS).map(([surface, host]) => [
    surface,
    host === null || host === undefined ? [] : [host],
  ]),
);

const LIVE_STATE: LiveState = matchingLive(PRODUCTION_ADOPTED);

const BILLING_ADOPTION_LOG = [
  "[20:17:45.301] INFO: Plan: 1 to create, 1 to adopted, 3 to update",
  "[20:17:45.301] INFO: [BillingApi] create",
  "[20:17:45.301] INFO: [BillingDb] adopted",
  "[20:17:45.301] INFO: [MusubiLanding] update",
  "[20:17:45.301] INFO: [MusubiSocial] update",
  "[20:17:45.301] INFO: [OsnApi] update",
  "[20:17:45.301] INFO: [OsnDb] noop",
  "",
].join("\n");

const emptyBillingLedger = (
  objects: number | null = 0,
  present: readonly string[] = [],
): LedgerCounts =>
  countLedger({
    present,
    wrangler: null,
    alchemy: present.includes("__alchemy_migrations") ? [] : null,
    objects,
    files: migrationFiles(BILLING_DB_MIGRATIONS, PACKAGE),
  });

const BEFORE_BILLING: LiveState = {
  ...LIVE_STATE,
  databases: {
    ...LIVE_STATE.databases,
    BillingDb: { exists: true, readReplication: "disabled", ledger: emptyBillingLedger() },
  },
};

const WITHOUT_BILLING_HOST = { ...LIVE_DOMAINS, billing_api: [] };

interface GuardOptions {
  readonly domains?: Readonly<Record<string, readonly string[]>>;
  readonly args?: readonly string[];
}

interface GuardResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly record: unknown;
}

function withGuardFiles(
  log: string,
  state: LiveState,
  options: GuardOptions,
  run: (args: readonly string[]) => { readonly exitCode: number; readonly stdout: string },
): GuardResult {
  const dir = mkdtempSync(join(tmpdir(), "musubi-plan-guard-"));
  try {
    const logFile = join(dir, "musubi.log");
    const out = join(dir, "plan-guard", "musubi.json");
    const domains = join(dir, "domains.json");
    const liveFile = join(dir, "live.json");
    writeFileSync(logFile, log);
    writeFileSync(domains, JSON.stringify(options.domains ?? LIVE_DOMAINS));
    writeFileSync(liveFile, JSON.stringify(state));
    const result = run([
      "--log",
      logFile,
      "--out",
      out,
      "--domains",
      domains,
      "--live",
      liveFile,
      ...(options.args ?? []),
    ]);
    return { ...result, record: JSON.parse(readFileSync(out, "utf8")) as unknown };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function guard(log: string, state: LiveState = LIVE_STATE, options: GuardOptions = {}) {
  return withGuardFiles(log, state, options, (args) => {
    const result = Bun.spawnSync(["bun", "run", "plan:guard", "--", ...args], {
      cwd: PACKAGE,
      env: { PATH: process.env.PATH },
    });
    return { exitCode: result.exitCode, stdout: result.stdout.toString() };
  });
}

function judge(log: string, state: LiveState, options: GuardOptions = {}) {
  return withGuardFiles(log, state, options, (args) => {
    const printed: string[] = [];
    const exitCode = runPlanGuardCli({
      stack: "musubi",
      kinds: PRODUCTION_RESOURCE_KINDS,
      declared: PRODUCTION_DOMAINS,
      adopted: PRODUCTION_ADOPTED,
      argv: ["--", ...args],
      env: {},
      out: (text) => printed.push(text),
    });
    return { exitCode, stdout: printed.join("") };
  });
}

const errors = (stdout: string) =>
  stdout.split("\n").filter((line) => line.startsWith("::error::"));

describe("plan:guard, the musubi stack's production plan guard", () => {
  test("G16: allows a plan that changes nothing, exiting 0 and keeping its record", () => {
    const result = guard(PRODUCTION_LOG);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("The guard allows this plan.");
    expect(errors(result.stdout)).toEqual([]);
    expect(result.record).toEqual({
      stack: "musubi",
      plan: "no-changes",
      counts: {},
      resources: [
        { fqn: "MusubiLanding", kind: "custom-domain", action: "noop" },
        { fqn: "MusubiSocial", kind: "custom-domain", action: "noop" },
        { fqn: "OsnApi", kind: "api-worker", action: "noop" },
        { fqn: "OsnDb", kind: "d1", action: "noop" },
      ],
      bindings: [],
      domains: [],
    });
  }, 30_000);

  test("GP1: allows the first adoption of osn-api, which exists live with its coordination class", () => {
    const result = guard(ADOPTION_LOG);
    expect(errors(result.stdout)).toEqual([]);
    expect(result.exitCode).toBe(0);
  }, 30_000);

  test("GP3: refuses the first adoption while osn-api hosts a Durable Object class no binding names, or lacks the pairwise salt", () => {
    const osnApi = LIVE_STATE.workers.OsnApi!;
    const extraClass = guard(ADOPTION_LOG, {
      ...LIVE_STATE,
      workers: { OsnApi: { ...osnApi, durableObjectClasses: ["CoordinationStore", "OldStore"] } },
    });
    expect(extraClass.exitCode).toBe(1);
    expect(errors(extraClass.stdout).join("\n")).toContain(
      "hosts Durable Object classes no declared binding names: OldStore",
    );
    const noSalt = guard(PRODUCTION_LOG, {
      ...LIVE_STATE,
      workers: {
        OsnApi: {
          ...osnApi,
          secrets: osnApi.secrets.filter((name) => name !== "OSN_PAIRWISE_SALT"),
        },
      },
    });
    expect(noSalt.exitCode).toBe(1);
    expect(errors(noSalt.stdout).join("\n")).toContain(
      "osn-api-production lacks secrets it needs on production: OSN_PAIRWISE_SALT",
    );
  }, 30_000);

  test("GP4: on a release that adopts nothing, refuses a live Durable Object class no declared binding names", () => {
    const osnApi = LIVE_STATE.workers.OsnApi!;
    const result = guard(
      [
        "[20:17:45.301] INFO: Plan: 1 to update",
        "[20:17:45.301] INFO: [MusubiLanding] noop",
        "[20:17:45.301] INFO: [MusubiSocial] noop",
        "[20:17:45.301] INFO: [OsnApi] update",
        "[20:17:45.301] INFO: [OsnDb] noop",
        "",
      ].join("\n"),
      {
        ...LIVE_STATE,
        workers: {
          ...LIVE_STATE.workers,
          OsnApi: {
            ...osnApi,
            durableObjectClasses: [...osnApi.durableObjectClasses, "RetiredStore"],
          },
        },
      },
    );
    expect(result.exitCode).toBe(1);
    expect(errors(result.stdout).join("\n")).toContain(
      "osn-api-production hosts Durable Object classes no declared binding names: RetiredStore; the deploy would delete each, with its storage",
    );
  }, 30_000);

  test("GP5: allows the first adoption of the billing Worker and its empty database, listing the database as built from its migrations", () => {
    const pending = emptyBillingLedger().pending;
    const result = judge(BILLING_ADOPTION_LOG, BEFORE_BILLING);
    expect(errors(result.stdout)).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      `billing-db-prod is empty: no migration ledger and no schema object of its own, so the migrate step builds it from its ${pending === 1 ? "1 migration" : `${pending} migrations`}`,
    );
    expect(result.record).toMatchObject({
      resources: expect.arrayContaining([
        { fqn: "BillingApi", kind: "api-worker", action: "create" },
        { fqn: "BillingDb", kind: "d1", action: "adopted" },
      ]),
      domains: [],
    });
    const byHand = judge(BILLING_ADOPTION_LOG, BEFORE_BILLING, { domains: WITHOUT_BILLING_HOST });
    expect(errors(byHand.stdout)).toEqual([]);
    expect(byHand.record).toMatchObject({
      domains: [{ surface: "billing_api", added: ["billing.musubi.social"], removed: [] }],
    });
    const scheduled = judge(BILLING_ADOPTION_LOG, BEFORE_BILLING, {
      domains: WITHOUT_BILLING_HOST,
      args: ["--scheduled"],
    });
    expect(scheduled.exitCode).toBe(1);
    expect(errors(scheduled.stdout).join("\n")).toContain(
      "billing_api's Worker would gain billing.musubi.social, and a scheduled release adds no host",
    );
  });

  test("GP6: refuses the first billing adoption while the placeholder lacks the webhook secret, holds cire-api's Stripe key, or runs no cron", () => {
    const billingApi = BEFORE_BILLING.workers.BillingApi!;
    const withWorker = (edit: Partial<typeof billingApi>): LiveState => ({
      ...BEFORE_BILLING,
      workers: { ...BEFORE_BILLING.workers, BillingApi: { ...billingApi, ...edit } },
    });
    const noWebhook = judge(
      BILLING_ADOPTION_LOG,
      withWorker({
        secrets: billingApi.secrets.filter((name) => name !== "STRIPE_BILLING_WEBHOOK_SECRET"),
      }),
    );
    expect(noWebhook.exitCode).toBe(1);
    expect(errors(noWebhook.stdout).join("\n")).toContain(
      "billing-api-production lacks secrets it needs on production: STRIPE_BILLING_WEBHOOK_SECRET",
    );
    const platformKey = judge(
      BILLING_ADOPTION_LOG,
      withWorker({ secrets: [...billingApi.secrets, "STRIPE_SECRET_KEY"] }),
    );
    expect(platformKey.exitCode).toBe(1);
    expect(errors(platformKey.stdout).join("\n")).toContain(
      "billing-api-production holds secrets it must not: STRIPE_SECRET_KEY",
    );
    const noCron = judge(BILLING_ADOPTION_LOG, withWorker({ crons: [] }));
    expect(noCron.exitCode).toBe(1);
    expect(errors(noCron.stdout).join("\n")).toContain(
      "billing-api-production's live cron schedule [] differs from the declared [*/15 * * * *], and adopting it would replace it",
    );
  });

  test("GP7: refuses the first billing adoption while billing-db-prod holds a table of its own but no ledger, or its objects were not counted", () => {
    for (const objects of [1, null]) {
      const result = judge(BILLING_ADOPTION_LOG, {
        ...BEFORE_BILLING,
        databases: {
          ...BEFORE_BILLING.databases,
          BillingDb: {
            exists: true,
            readReplication: "disabled",
            ledger: emptyBillingLedger(objects),
          },
        },
      });
      expect({ objects, exitCode: result.exitCode }).toEqual({ objects, exitCode: 1 });
      expect(errors(result.stdout).join("\n")).toContain("billing-db-prod has no migration ledger");
    }
  });

  test("GP8: after a first migrate step that failed, the next release still builds billing-db-prod while it adopts the billing Worker, and refuses once the Worker is in state", () => {
    const retry = BILLING_ADOPTION_LOG.replace(
      "Plan: 1 to create, 1 to adopted, 3 to update",
      "Plan: 1 to create, 4 to update",
    ).replace("[BillingDb] adopted", "[BillingDb] update");
    const pending = emptyBillingLedger().pending;
    for (const present of [[], ["__alchemy_migrations"]]) {
      const state: LiveState = {
        ...BEFORE_BILLING,
        databases: {
          ...BEFORE_BILLING.databases,
          BillingDb: {
            exists: true,
            readReplication: "disabled",
            ledger: emptyBillingLedger(0, present),
          },
        },
      };
      const result = judge(retry, state);
      expect({ present, errors: errors(result.stdout) }).toEqual({ present, errors: [] });
      expect(result.stdout).toContain(
        `billing-db-prod is empty: ${present.length === 0 ? "no migration ledger and no schema object" : "an empty __alchemy_migrations and no other schema object"} of its own, so the migrate step builds it from its ${pending === 1 ? "1 migration" : `${pending} migrations`}`,
      );
      const deployed = judge(
        retry
          .replace("Plan: 1 to create, 4 to update", "Plan: 5 to update")
          .replace("[BillingApi] create", "[BillingApi] update"),
        state,
      );
      expect(deployed.exitCode).toBe(1);
      expect(errors(deployed.stdout).join("\n")).toMatch(
        /billing-db-prod has no migration ledger|billing-db-prod's __alchemy_migrations is empty/,
      );
    }
  });

  test("G16: reads a real dev plan, every resource of which production declares too", () => {
    const result = guard(readFileSync(DEV_LOG, "utf8"));
    expect(errors(result.stdout)).toEqual([]);
    expect(result.record).toMatchObject({ stack: "musubi", plan: "no-changes" });
  }, 30_000);
});
