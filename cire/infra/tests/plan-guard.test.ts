import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { migrationFiles, migrationHash } from "../../../shared/infra/src/migrations";
import { runPlanGuardCli } from "../../../shared/infra/src/plan-guard";
import {
  countLedger,
  type LedgerCounts,
  type LiveState,
} from "../../../shared/infra/src/production-live";
import { CONVERTED_LEDGER, matchingLive } from "../../../shared/infra/tests/support/live-state";
import {
  BILLING_DB_MIGRATIONS,
  PRODUCTION_ADOPTED,
  PRODUCTION_DOMAINS,
  PRODUCTION_RESOURCE_KINDS,
} from "../src/declaration";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const DEV_LOG = fileURLToPath(
  new URL("../../../shared/infra/tests/fixtures/alchemy-dev-cire.log", import.meta.url),
);

const PRODUCTION_LOG = [
  "$ CI=true DO_NOT_TRACK=1 bun alchemy deploy --stage production --dry-run",
  "[20:17:41.001] INFO: Plan · production",
  "[20:17:44.120] INFO: Computing plan",
  "[20:17:45.300] INFO: Plan ready (4.2s)",
  "[20:17:45.301] INFO: Plan: 1 to update",
  "[20:17:45.301] INFO: [CireHost] update",
  "[20:17:45.301] INFO: [CireLanding] noop",
  "[20:17:45.301] INFO: [CireVendor] noop",
  "",
].join("\n");

const LIVE_DOMAINS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(PRODUCTION_DOMAINS).map(([surface, host]) => [
    surface,
    host === null || host === undefined ? [] : [host],
  ]),
);

const LIVE_STATE: LiveState = matchingLive(PRODUCTION_ADOPTED);

function guard(log: string, live: unknown = LIVE_DOMAINS, state: LiveState = LIVE_STATE) {
  const dir = mkdtempSync(join(tmpdir(), "cire-plan-guard-"));
  try {
    const logFile = join(dir, "cire.log");
    const out = join(dir, "plan-guard", "cire.json");
    const domains = join(dir, "domains.json");
    const liveFile = join(dir, "live.json");
    writeFileSync(logFile, log);
    writeFileSync(domains, JSON.stringify(live));
    writeFileSync(liveFile, JSON.stringify(state));
    const result = Bun.spawnSync(
      [
        "bun",
        "run",
        "plan:guard",
        "--",
        "--log",
        logFile,
        "--out",
        out,
        "--domains",
        domains,
        "--live",
        liveFile,
      ],
      { cwd: PACKAGE, env: { PATH: process.env.PATH } },
    );
    return {
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      record: JSON.parse(readFileSync(out, "utf8")) as unknown,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ADOPTION_LOG = [
  "[20:17:45.301] INFO: Plan: 1 to create, 4 to adopted, 1 binding changes",
  "[20:17:45.301] INFO: [CireApi] create",
  "[20:17:45.301] INFO: [CireApi/REALTIME_HUB] create",
  "[20:17:45.301] INFO: [CireAssets] adopted",
  "[20:17:45.301] INFO: [CireDb] adopted",
  "[20:17:45.301] INFO: [CireHost] noop",
  "[20:17:45.301] INFO: [CireInvites] adopted",
  "[20:17:45.301] INFO: [CireLanding] noop",
  "[20:17:45.301] INFO: [CireSheets] adopted",
  "[20:17:45.301] INFO: [CireVendor] noop",
  "",
].join("\n");

const errors = (stdout: string) =>
  stdout.split("\n").filter((line) => line.startsWith("::error::"));

interface JudgeOptions {
  readonly domains?: Readonly<Record<string, readonly string[]>>;
  readonly args?: readonly string[];
}

function judge(log: string, state: LiveState, options: JudgeOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cire-plan-judge-"));
  try {
    const logFile = join(dir, "cire.log");
    const out = join(dir, "plan-guard", "cire.json");
    const domains = join(dir, "domains.json");
    const liveFile = join(dir, "live.json");
    writeFileSync(logFile, log);
    writeFileSync(domains, JSON.stringify(options.domains ?? LIVE_DOMAINS));
    writeFileSync(liveFile, JSON.stringify(state));
    const printed: string[] = [];
    const exitCode = runPlanGuardCli({
      stack: "cire",
      kinds: PRODUCTION_RESOURCE_KINDS,
      declared: PRODUCTION_DOMAINS,
      adopted: PRODUCTION_ADOPTED,
      argv: [
        "--",
        "--log",
        logFile,
        "--out",
        out,
        "--domains",
        domains,
        "--live",
        liveFile,
        ...(options.args ?? []),
      ],
      env: {},
      out: (text) => printed.push(text),
    });
    return {
      exitCode,
      stdout: printed.join(""),
      record: JSON.parse(readFileSync(out, "utf8")) as unknown,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const BILLING_FILES = migrationFiles(BILLING_DB_MIGRATIONS, PACKAGE);

const billingLedger = (
  objects: number | null = 0,
  present: readonly string[] = [],
  applied: readonly string[] = [],
): LedgerCounts =>
  countLedger({
    present,
    wrangler: null,
    alchemy: present.includes("__alchemy_migrations")
      ? BILLING_FILES.filter((file) => applied.includes(file.name)).map((file) => ({
          name: file.name,
          hash: migrationHash(file.sql),
        }))
      : null,
    objects,
    files: BILLING_FILES,
  });

const BILLING_ADOPTION_LOG = [
  "[20:17:45.301] INFO: Plan: 1 to create, 1 to adopted",
  "[20:17:45.301] INFO: [BillingApiCire] create",
  "[20:17:45.301] INFO: [BillingDb] adopted",
  "[20:17:45.301] INFO: [CireApi] noop",
  "[20:17:45.301] INFO: [CireDb] noop",
  "[20:17:45.301] INFO: [CireHost] noop",
  "",
].join("\n");

const BEFORE_BILLING: LiveState = {
  ...LIVE_STATE,
  databases: {
    ...LIVE_STATE.databases,
    BillingDb: { exists: true, readReplication: "disabled", ledger: billingLedger() },
  },
};

const withBillingDb = (ledger: LedgerCounts): LiveState => ({
  ...BEFORE_BILLING,
  databases: {
    ...BEFORE_BILLING.databases,
    BillingDb: { exists: true, readReplication: "disabled", ledger },
  },
});

const WITHOUT_BILLING_HOST = { ...LIVE_DOMAINS, cire_billing: [] };

describe("plan:guard, the cire stack's production plan guard", () => {
  test("G16: allows a plan that updates a site, exiting 0 and keeping its record", () => {
    const result = guard(PRODUCTION_LOG);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("The guard allows this plan.");
    expect(result.stdout).not.toContain("::error::");
    expect(result.record).toEqual({
      stack: "cire",
      plan: "changes",
      counts: { update: 1 },
      resources: [
        { fqn: "CireHost", kind: "custom-domain", action: "update" },
        { fqn: "CireLanding", kind: "custom-domain", action: "noop" },
        { fqn: "CireVendor", kind: "custom-domain", action: "noop" },
      ],
      bindings: [],
      domains: [],
    });
  }, 30_000);

  test("GP1: allows the first adoption, cire-api's create adopted at deploy since it exists live, and lists what the live read found", () => {
    const result = guard(ADOPTION_LOG);
    expect(errors(result.stdout)).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.record).toMatchObject({
      resources: expect.arrayContaining([
        { fqn: "CireApi", kind: "api-worker", action: "create" },
        { fqn: "CireDb", kind: "d1", action: "adopted" },
      ]),
    });
  }, 30_000);

  test("GP2: refuses the first adoption when cire-api does not exist live, or lacks a required secret", () => {
    const missing = guard(ADOPTION_LOG, LIVE_DOMAINS, {
      ...LIVE_STATE,
      workers: {
        ...LIVE_STATE.workers,
        CireApi: { ...LIVE_STATE.workers.CireApi!, exists: false },
      },
    });
    expect(missing.exitCode).toBe(1);
    expect(errors(missing.stdout).join("\n")).toContain(
      "CireApi (api-worker) would be created: production adopts its API Workers, and the live read found none of its name",
    );
    const lacking = guard(ADOPTION_LOG, LIVE_DOMAINS, {
      ...LIVE_STATE,
      workers: {
        ...LIVE_STATE.workers,
        CireApi: { ...LIVE_STATE.workers.CireApi!, secrets: [] },
      },
    });
    expect(lacking.exitCode).toBe(1);
    expect(errors(lacking.stdout).join("\n")).toContain("cire-api-production lacks secrets");
  }, 30_000);

  test("GB1: allows the first adoption of the billing Worker and its empty database, listing the database as built from its migrations; a scheduled release refuses to add its host", () => {
    const pending = billingLedger().pending;
    const result = judge(BILLING_ADOPTION_LOG, BEFORE_BILLING);
    expect(errors(result.stdout)).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      `billing-db-prod is empty: no migration ledger and no schema object of its own, so the migrate step builds it from its ${pending === 1 ? "1 migration" : `${pending} migrations`}`,
    );
    expect(result.record).toMatchObject({
      resources: expect.arrayContaining([
        { fqn: "BillingApiCire", kind: "api-worker", action: "create" },
        { fqn: "BillingDb", kind: "d1", action: "adopted" },
      ]),
      domains: [],
    });
    const byHand = judge(BILLING_ADOPTION_LOG, BEFORE_BILLING, { domains: WITHOUT_BILLING_HOST });
    expect(errors(byHand.stdout)).toEqual([]);
    expect(byHand.record).toMatchObject({
      domains: [{ surface: "cire_billing", added: ["billing.cireweddings.com"], removed: [] }],
    });
    const scheduled = judge(BILLING_ADOPTION_LOG, BEFORE_BILLING, {
      domains: WITHOUT_BILLING_HOST,
      args: ["--scheduled"],
    });
    expect(scheduled.exitCode).toBe(1);
    expect(errors(scheduled.stdout).join("\n")).toContain(
      "cire_billing's Worker would gain billing.cireweddings.com, and a scheduled release adds no host",
    );
  });

  test("GB2: allows adopting the billing-db-prod the musubi stack already built, its ledger whole and nothing to apply", () => {
    const built = billingLedger(
      null,
      ["__alchemy_migrations", "billing_customers"],
      BILLING_FILES.map((file) => file.name),
    );
    expect(built).toMatchObject({ rows: BILLING_FILES.length, pending: 0, rewritten: 0 });
    const result = judge(BILLING_ADOPTION_LOG, withBillingDb(built));
    expect(errors(result.stdout)).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("GB3: refuses the first billing adoption while the Worker made by hand lacks the webhook secret, holds cire-api's Stripe key, runs no cron, or does not exist", () => {
    const billingApi = BEFORE_BILLING.workers.BillingApiCire!;
    const withWorker = (edit: Partial<typeof billingApi>): LiveState => ({
      ...BEFORE_BILLING,
      workers: { ...BEFORE_BILLING.workers, BillingApiCire: { ...billingApi, ...edit } },
    });
    const noWebhook = judge(
      BILLING_ADOPTION_LOG,
      withWorker({
        secrets: billingApi.secrets.filter((name) => name !== "STRIPE_BILLING_WEBHOOK_SECRET"),
      }),
    );
    expect(noWebhook.exitCode).toBe(1);
    expect(errors(noWebhook.stdout).join("\n")).toContain(
      "billing-api-cire-production lacks secrets it needs on production: STRIPE_BILLING_WEBHOOK_SECRET",
    );
    const platformKey = judge(
      BILLING_ADOPTION_LOG,
      withWorker({ secrets: [...billingApi.secrets, "STRIPE_SECRET_KEY"] }),
    );
    expect(platformKey.exitCode).toBe(1);
    expect(errors(platformKey.stdout).join("\n")).toContain(
      "billing-api-cire-production holds secrets it must not: STRIPE_SECRET_KEY",
    );
    const noCron = judge(BILLING_ADOPTION_LOG, withWorker({ crons: [] }));
    expect(noCron.exitCode).toBe(1);
    expect(errors(noCron.stdout).join("\n")).toContain(
      "billing-api-cire-production's live cron schedule [] differs from the declared [*/15 * * * *], and adopting it would replace it",
    );
    const missing = judge(BILLING_ADOPTION_LOG, withWorker({ exists: false }));
    expect(missing.exitCode).toBe(1);
    expect(errors(missing.stdout).join("\n")).toContain(
      "BillingApiCire (api-worker) would be created: production adopts its API Workers, and the live read found none of its name",
    );
  });

  test("GB4: refuses the first billing adoption while billing-db-prod holds a table of its own but no ledger, or its objects were not counted", () => {
    for (const objects of [1, null]) {
      const result = judge(BILLING_ADOPTION_LOG, withBillingDb(billingLedger(objects)));
      expect({ objects, exitCode: result.exitCode }).toEqual({ objects, exitCode: 1 });
      expect(errors(result.stdout).join("\n")).toContain("billing-db-prod has no migration ledger");
    }
  });

  test("GB5: after a first migrate step that failed, the next release still builds billing-db-prod while it adopts the billing Worker, and refuses once the Worker is in state", () => {
    const retry = BILLING_ADOPTION_LOG.replace(
      "Plan: 1 to create, 1 to adopted",
      "Plan: 1 to create, 1 to update",
    ).replace("[BillingDb] adopted", "[BillingDb] update");
    const pending = billingLedger().pending;
    for (const present of [[], ["__alchemy_migrations"]]) {
      const state = withBillingDb(billingLedger(0, present));
      const result = judge(retry, state);
      expect({ present, errors: errors(result.stdout) }).toEqual({ present, errors: [] });
      expect(result.stdout).toContain(
        `billing-db-prod is empty: ${present.length === 0 ? "no migration ledger and no schema object" : "an empty __alchemy_migrations and no other schema object"} of its own, so the migrate step builds it from its ${pending === 1 ? "1 migration" : `${pending} migrations`}`,
      );
      const deployed = judge(
        retry
          .replace("Plan: 1 to create, 1 to update", "Plan: 2 to update")
          .replace("[BillingApiCire] create", "[BillingApiCire] update"),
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
    expect(result.record).toMatchObject({ stack: "cire", plan: "changes", counts: { update: 2 } });
  }, 30_000);

  test("G18: refuses the landing site's Worker giving up a host it holds beside its own", () => {
    const result = guard(PRODUCTION_LOG, {
      ...LIVE_DOMAINS,
      cire_landing: [...(LIVE_DOMAINS.cire_landing ?? []), "old.cireweddings.com"],
    });
    expect(result.exitCode).toBe(1);
    expect(errors(result.stdout)).toEqual([
      "::error::cire production plan refused: cire_landing's Worker would give up old.cireweddings.com; no release takes a production host off its Worker: remove it in the Cloudflare dashboard first",
    ]);
  }, 30_000);

  const MIGRATION_LOG = [
    "[20:17:45.301] INFO: Plan: 1 to update",
    "[20:17:45.301] INFO: [CireDb] update",
    "",
  ].join("\n");

  test("GM1: allows the database's update when its ledger is whole, listing the ledger's counts", () => {
    const result = guard(MIGRATION_LOG, LIVE_DOMAINS, withLedger({ pending: 1 }));
    expect(errors(result.stdout)).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      "cire-db migration ledger (__alchemy_migrations): 12 rows, 12 match a migration file, 0 match none; 1 to apply, 0 of them older than the newest applied; Wrangler's ledger frozen",
    );
  }, 30_000);

  test("GM2: refuses the database's update when its ledger lacks a file the chain went on without, or its read replication would change", () => {
    const skipped = guard(MIGRATION_LOG, LIVE_DOMAINS, withLedger({ pending: 1, skipped: 1 }));
    expect(skipped.exitCode).toBe(1);
    expect(errors(skipped.stdout).join("\n")).toContain(
      "1 migration file of cire-db is missing from its ledger",
    );
    const replicated = guard(MIGRATION_LOG, LIVE_DOMAINS, {
      ...LIVE_STATE,
      databases: {
        ...LIVE_STATE.databases,
        CireDb: { ...LIVE_STATE.databases.CireDb!, readReplication: "disabled" },
      },
    });
    expect(replicated.exitCode).toBe(1);
    expect(errors(replicated.stdout).join("\n")).toContain(
      "cire-db's read replication is disabled live and auto declared, and the migrate step would change it",
    );
  }, 30_000);
});

function withLedger(change: Partial<LedgerCounts>): LiveState {
  return {
    ...LIVE_STATE,
    databases: {
      ...LIVE_STATE.databases,
      CireDb: { ...LIVE_STATE.databases.CireDb!, ledger: { ...CONVERTED_LEDGER, ...change } },
    },
  };
}
