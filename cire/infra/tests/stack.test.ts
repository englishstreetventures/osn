import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

import type * as Cloudflare from "@alchemy.run/cloudflare";
import {
  aotEntryOf,
  archivedPlaceholder,
  CIRE_BILLING_SERVICE,
  FREEZE_MIGRATION,
  migrationFiles,
  type MigrationSources,
  MUSUBI_AI_CIRE,
  MUSUBI_SUPPORT_CIRE,
  PREBUILT_MODULE_RULES,
  PrebuiltSourceMapError,
  PRODUCTION_SITE_MODES,
  PRODUCTION_STAGE_HOSTS,
  SiteBuildError,
  stageHosts,
  tierSecrets,
} from "@shared/infra";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { InMemoryService, State, type ResourceState } from "alchemy/State";
import { Effect, Exit, Redacted } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { SURFACES, type SurfaceKey } from "../../../scripts/deploy-surfaces";
import { listMigrations } from "../../../scripts/migration-files";
import { devTarget, productionTarget } from "../../../scripts/smoke-check";
import { refusedTargets } from "../../../shared/infra/tests/support/refused-targets";
import {
  API_LOGICAL_IDS,
  BILLING_DB_MIGRATIONS,
  CIRE_DB_LONG_LIVED_MIGRATIONS,
  CIRE_DB_MIGRATIONS,
  CIRE_DB_PRODUCTION_MIGRATIONS,
  cireDbMigrations,
  cireDeclaration,
  cireProductionApis,
  cireProductionSites,
  PRODUCTION_ADOPTED,
  PRODUCTION_DOMAINS,
  PRODUCTION_RESOURCE_KINDS,
  SITE_LOGICAL_IDS,
} from "../src/declaration";
import { ownerSeatSql, SeedInputError } from "../src/seeds";
import {
  DEV_DOMAIN,
  evaluateCire,
  failureOf,
  productionEnv,
  removeEvaluations,
  resourcesOf,
  SITE_DIRECTORIES,
  stackEnv,
  type Evaluation,
  type SiteFixtures,
} from "./evaluate";

interface LoweredServiceBinding {
  readonly type?: string;
  readonly name?: string;
  readonly service?: unknown;
  readonly entrypoint?: string;
}

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const packageDir = fileURLToPath(new URL("../", import.meta.url));

const LONG_LIVED = "cire/db/migrations-archive/long-lived";

function expectBytes(dir: string, from: string, names: readonly string[]): void {
  for (const name of names) {
    expect({
      name,
      same: readFileSync(join(dir, name)).equals(readFileSync(join(repoRoot, from, name))),
    }).toEqual({
      name,
      same: true,
    });
  }
}

function expectKept(before: MigrationSources, after: MigrationSources): void {
  const kept = new Map(migrationFiles(before, packageDir).map((file) => [file.name, file.sql]));
  const now = migrationFiles(after, packageDir);
  for (const [name, sql] of kept) {
    expect({ name, sql: now.find((file) => file.name === name)?.sql }).toEqual({ name, sql });
  }
  const added = now.filter((file) => !kept.has(file.name)).map((file) => file.name);
  expect(added).toEqual(listMigrations(join(repoRoot, "cire/db/migrations")).slice(1));
}

const tierSecretNames = (worker: "cire-api" | "cire-invites" | "billing-api-cire"): string[] =>
  (["dev", "production"] as const).flatMap((tier) => {
    const row = tierSecrets(worker, tier);
    return row.secrets.concat(row.optional, row.forbidden);
  });

async function reconcileBucketName(label: "sheets" | "assets"): Promise<string> {
  const cireApi = (await import(join(repoRoot, "cire/api/src/lib/reconcile-alert-email.ts"))) as {
    readonly reconcileBucketName: (label: "sheets" | "assets", env: "dev" | "production") => string;
  };
  return cireApi.reconcileBucketName(label, "dev");
}

const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|\s)\/\/.*$/gm, "$1");

const SURFACE_WORKERS = [
  ["cire_api", "CireApi"],
  ["cire_invites", "CireInvites"],
  ["cire_billing", "BillingApiCire"],
  ["cire_host", "CireHost"],
  ["cire_vendor", "CireVendor"],
  ["cire_landing", "CireLanding"],
] as const satisfies readonly (readonly [SurfaceKey, string])[];

const DEV_SEED = "../db/seed/dev-seed.sql";

const WORKERS = [
  "CireApi",
  "CireInvites",
  "BillingApiCire",
  "CireHost",
  "CireVendor",
  "CireLanding",
];
const STORAGE = ["CireDb", "CireAssets", "CireSheets", "CireDeletionRecords", "BillingDb"];
const QUEUES = ["BillingEvents", "BillingTick", "BillingTickConsumer", "BillingEventsConsumer"];
const QUEUE_TYPES = new Set(["Cloudflare.Queues.Queue", "Cloudflare.Queues.Consumer"]);

const SITE_ORIGINS = [
  {
    site: "@cire/invites client",
    directory: "invites/dist/client",
    origins: [`https://api.cire.${DEV_DOMAIN}`],
  },
  {
    site: "@cire/invites server",
    directory: "invites/dist/server",
    origins: [
      `https://api.cire.${DEV_DOMAIN}`,
      `https://invite.cire.${DEV_DOMAIN}`,
      `https://cire.${DEV_DOMAIN}`,
    ],
  },
  {
    site: "@cire/host",
    directory: "host/dist",
    origins: [
      `https://api.cire.${DEV_DOMAIN}`,
      `https://musubi.${DEV_DOMAIN}`,
      `https://invite.cire.${DEV_DOMAIN}`,
    ],
  },
  {
    site: "@cire/vendor",
    directory: "vendor/dist",
    origins: [`https://api.cire.${DEV_DOMAIN}`, `https://musubi.${DEV_DOMAIN}`],
  },
  {
    site: "@cire/landing",
    directory: "landing/dist",
    origins: [`https://cire.${DEV_DOMAIN}`, `https://host.cire.${DEV_DOMAIN}`],
  },
] as const;

const fixtures = (
  edit: (entry: (typeof SITE_ORIGINS)[number]) => readonly string[] = (entry) => entry.origins,
): SiteFixtures => Object.fromEntries(SITE_ORIGINS.map((entry) => [entry.directory, edit(entry)]));

let dev: Evaluation;

beforeAll(async () => {
  dev = await evaluateCire({ stage: "dev", env: stackEnv() });
});

afterAll(removeEvaluations);

describe("the cire stack, evaluated offline", () => {
  test("K1: each Worker, database and bucket takes today's dev name, and each Worker its host under DEV_DOMAIN", async () => {
    const resources = resourcesOf(dev);
    expect(dev.fetches).toEqual([]);
    expect(Object.keys(resources).toSorted()).toEqual(
      [...WORKERS, ...STORAGE, ...QUEUES].toSorted(),
    );
    expect(
      Object.fromEntries(
        Object.entries(resources).map(([logicalId, resource]) => [logicalId, resource.Props.name]),
      ),
    ).toEqual({
      CireApi: "cire-api-dev",
      CireInvites: "cire-invites-dev",
      BillingApiCire: "billing-api-cire-dev",
      CireHost: "cire-host-dev",
      CireVendor: "cire-vendor-dev",
      CireLanding: "cire-landing-dev",
      CireDb: "cire-db-dev",
      CireAssets: "cire-assets-dev",
      CireSheets: "cire-sheets-dev",
      CireDeletionRecords: "cire-deletion-records-dev",
      BillingDb: "billing-db-dev",
      BillingEvents: "billing-events-cire-dev",
      BillingTick: "billing-tick-dev",
      BillingTickConsumer: undefined,
      BillingEventsConsumer: undefined,
    });
    expect(
      Object.fromEntries(
        WORKERS.map((logicalId) => [logicalId, resources[logicalId]?.Props.domain]),
      ),
    ).toEqual({
      CireApi: `api.cire.${DEV_DOMAIN}`,
      CireInvites: `invite.cire.${DEV_DOMAIN}`,
      BillingApiCire: `billing.cire.${DEV_DOMAIN}`,
      CireHost: `host.cire.${DEV_DOMAIN}`,
      CireVendor: `vendor.cire.${DEV_DOMAIN}`,
      CireLanding: `cire.${DEV_DOMAIN}`,
    });

    const env = resources.CireApi?.Props.env ?? {};
    expect({
      OSN_ENV: env.OSN_ENV,
      WEB_ORIGIN: env.WEB_ORIGIN,
      MARKETING_ORIGIN: env.MARKETING_ORIGIN,
      OSN_JWKS_URL: env.OSN_JWKS_URL,
      OSN_ISSUER_URL: env.OSN_ISSUER_URL,
      OSN_AUDIENCE: env.OSN_AUDIENCE,
      CIRE_API_ORIGIN: env.CIRE_API_ORIGIN,
      CIRE_OIDC_CLIENT_ID: env.CIRE_OIDC_CLIENT_ID,
      GROWTHBOOK_API_HOST: env.GROWTHBOOK_API_HOST,
      CIRE_R2_RECONCILE_DISABLED: env.CIRE_R2_RECONCILE_DISABLED,
      OSN_API_URL: env.OSN_API_URL,
    }).toEqual({
      OSN_ENV: "dev",
      WEB_ORIGIN: [
        `https://invite.cire.${DEV_DOMAIN}`,
        `https://host.cire.${DEV_DOMAIN}`,
        `https://vendor.cire.${DEV_DOMAIN}`,
      ].join(","),
      MARKETING_ORIGIN: `https://cire.${DEV_DOMAIN}`,
      OSN_JWKS_URL: `https://id.musubi.${DEV_DOMAIN}/.well-known/jwks.json`,
      OSN_ISSUER_URL: `https://id.musubi.${DEV_DOMAIN}`,
      OSN_AUDIENCE: "osn-access",
      CIRE_API_ORIGIN: `https://api.cire.${DEV_DOMAIN}`,
      CIRE_OIDC_CLIENT_ID: "cid_cire",
      GROWTHBOOK_API_HOST: "https://cdn.growthbook.io",
      CIRE_R2_RECONCILE_DISABLED: "false",
      OSN_API_URL: `https://id.musubi.${DEV_DOMAIN}`,
    });
    expect(env.DB).toBe(resources.CireDb);
    expect(env.ASSETS).toBe(resources.CireAssets);
    expect(env.SHEETS).toBe(resources.CireSheets);
    expect({
      sheets: resources.CireSheets?.Props.name,
      assets: resources.CireAssets?.Props.name,
    }).toEqual({
      sheets: await reconcileBucketName("sheets"),
      assets: await reconcileBucketName("assets"),
    });
    expect(resources.CireInvites?.Props.env).toEqual({});

    const investigation = resourcesOf(await evaluateCire({ stage: "probe", env: stackEnv() }));
    expect(
      Object.fromEntries(
        Object.entries(investigation).map(([logicalId, resource]) => [
          logicalId,
          resource.Props.name,
        ]),
      ),
    ).toEqual({
      CireApi: "cire-api-probe",
      CireInvites: "cire-invites-probe",
      BillingApiCire: "billing-api-cire-probe",
      CireHost: "cire-host-probe",
      CireVendor: "cire-vendor-probe",
      CireLanding: "cire-landing-probe",
      CireDb: "cire-db-probe",
      CireAssets: "cire-assets-probe",
      CireSheets: "cire-sheets-probe",
      CireDeletionRecords: "cire-deletion-records-probe",
      BillingDb: "billing-db-probe",
    });
    expect(investigation.CireApi?.Props.domain).toBe(`api.cire.probe.${DEV_DOMAIN}`);
    expect(investigation.BillingApiCire?.Props.domain).toBe(`billing.cire.probe.${DEV_DOMAIN}`);
    expect(investigation.CireApi?.Props.env?.OSN_ENV).toBe("dev");
  });

  test("K15: cire-api sells wedding upgrades on dev, where its billing Worker sells; an investigation stage's billing Worker sells nothing, so its cire-api offers no page", async () => {
    const investigation = resourcesOf(await evaluateCire({ stage: "probe", env: stackEnv() }));
    const flags = (resources: ReturnType<typeof resourcesOf>) => ({
      WEDDING_UPGRADES_ENABLED: resources.CireApi?.Props.env?.WEDDING_UPGRADES_ENABLED,
      BILLING_PURCHASE_ENABLED: resources.BillingApiCire?.Props.env?.BILLING_PURCHASE_ENABLED,
    });
    expect(flags(resourcesOf(dev))).toEqual({
      WEDDING_UPGRADES_ENABLED: "true",
      BILLING_PURCHASE_ENABLED: "true",
    });
    expect(flags(investigation)).toEqual({
      WEDDING_UPGRADES_ENABLED: "false",
      BILLING_PURCHASE_ENABLED: undefined,
    });
  });

  test("K11: no Worker serves a workers.dev host or version preview URLs, each a public host outside Access", async () => {
    const investigation = await evaluateCire({ stage: "probe", env: stackEnv() });
    for (const evaluation of [dev, investigation]) {
      const workers = Object.values(resourcesOf(evaluation)).filter(
        (resource) => resource.Type === "Cloudflare.Worker",
      );
      expect(workers.map((worker) => worker.LogicalId).toSorted()).toEqual([...WORKERS].toSorted());
      for (const worker of workers) {
        expect({ [worker.LogicalId]: worker.Props.workersDev }).toEqual({
          [worker.LogicalId]: { enabled: false, previewsEnabled: false },
        });
      }
    }
  });

  test("K13: each dev surface's smoke target names the Worker the stack deploys for it", () => {
    const resources = resourcesOf(dev);
    expect(
      SURFACES.filter((surface) => surface.stack === "cire")
        .map((surface) => surface.key)
        .toSorted(),
    ).toEqual(SURFACE_WORKERS.map(([key]) => key).toSorted());
    expect(SURFACE_WORKERS.map(([key]) => [key, devTarget(key)?.worker])).toEqual(
      SURFACE_WORKERS.map(([key, logicalId]) => [key, resources[logicalId]?.Props.name]),
    );
  });

  test("K14: each site uploads its build: the guest site Astro's server output, staged with its source maps and unbundled, with its client output as assets; the others their output alone", () => {
    const props = resourcesOf(dev).CireInvites?.Props;
    const config = withoutComments(
      readFileSync(join(repoRoot, "cire/invites/astro.config.mjs"), "utf8"),
    );
    expect(config).toContain("defineConfig(");
    expect(config).not.toMatch(
      /\b(?:outDir|serverEntry)\s*:|\bbuild\s*:\s*\{[^}]*\b(?:client|server)\s*:/,
    );
    const astro = dirname(
      createRequire(join(repoRoot, "cire/invites/package.json")).resolve("astro/package.json"),
    );
    const defaults = readFileSync(join(astro, "dist/core/config/schemas/defaults.js"), "utf8");
    const build = defaults.slice(defaults.indexOf("build: {"));
    const value = (text: string, key: string): string =>
      new RegExp(`\\b${key}: "([^"]+)"`).exec(text)?.[1] ?? `no ${key} in Astro's defaults`;
    const outDir = posix.join("../invites", value(defaults, "outDir"));
    const staged = join(dev.generatedDir, "invites-server");

    const declared = cireDeclaration({
      stage: "dev",
      hosts: stageHosts(DEV_DOMAIN, "dev"),
      generatedDir: dev.generatedDir,
      ownerSeat: false,
    });
    expect(declared.invitesServer).toEqual({
      source: posix.join(outDir, value(build, "server")).replace(/\/$/, ""),
      main: value(build, "serverEntry"),
      target: staged,
    });
    expect(readFileSync(join(staged, value(build, "serverEntry")), "utf8")).toBe(
      "export default {};\n",
    );
    expect({
      main: props?.main,
      bundle: props?.bundle,
      build: props?.build,
      rules: props?.rules,
      assets: props?.assets,
    }).toEqual({
      main: join(staged, value(build, "serverEntry")),
      bundle: false,
      build: undefined,
      rules: PREBUILT_MODULE_RULES,
      assets: {
        directory: posix.join(outDir, value(build, "client")).replace(/\/$/, ""),
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "none",
        runWorkerFirst: false,
      },
    });

    const resources = resourcesOf(dev);
    for (const [logicalId, directory, notFoundHandling] of [
      ["CireHost", "../host/dist", "single-page-application"],
      ["CireVendor", "../vendor/dist", "single-page-application"],
      ["CireLanding", "../landing/dist", "none"],
    ] as const) {
      const site = resources[logicalId]?.Props;
      expect({ [logicalId]: { main: site?.main, assets: site?.assets } }).toEqual({
        [logicalId]: {
          main: undefined,
          assets: { directory, htmlHandling: "auto-trailing-slash", notFoundHandling },
        },
      });
    }
  });

  test("K4: invocation logs are off on cire-api and cire-invites", () => {
    const resources = resourcesOf(dev);
    for (const logicalId of ["CireApi", "CireInvites"]) {
      expect({ [logicalId]: resources[logicalId]?.Props.observability?.logs }).toEqual({
        [logicalId]: { enabled: true, invocationLogs: false },
      });
    }
  });

  test("RQ2: cire-api and cire-invites redact query strings, since an OIDC code and a guest's claim code arrive in one", () => {
    const resources = resourcesOf(dev);
    for (const logicalId of ["CireApi", "CireInvites"]) {
      expect({
        [logicalId]: resources[logicalId]?.Props.observability?.redactQueryString,
      }).toEqual({ [logicalId]: true });
    }
  });

  test("K5: every resource the dev stage keeps is retained on destroy and replacement; its queues and their consumers, whose lost messages are sent again, are not", () => {
    const resources = Object.values(resourcesOf(dev));
    const kept = resources.filter((resource) => !QUEUE_TYPES.has(resource.Type));
    expect(kept.map((resource) => [resource.LogicalId, resource.RemovalPolicy])).toEqual(
      kept.map((resource) => [resource.LogicalId, "retain"]),
    );
    expect(
      resources
        .filter((resource) => QUEUE_TYPES.has(resource.Type))
        .map((resource) => [resource.LogicalId, resource.RemovalPolicy])
        .toSorted(),
    ).toEqual(QUEUES.map((logicalId) => [logicalId, "destroy"]).toSorted());
  });

  test("K6: the dev buckets take production's settings; cire-db-dev takes production's read replication in oc, migrated from the long-lived chain; an investigation stage from the baseline", async () => {
    const resources = resourcesOf(dev);
    for (const [logicalId, name] of [
      ["CireAssets", "cire-assets-dev"],
      ["CireSheets", "cire-sheets-dev"],
    ] as const) {
      expect({ [logicalId]: resources[logicalId]?.Props }).toEqual({
        [logicalId]: {
          name,
          storageClass: "Standard",
          jurisdiction: "default",
          locationHint: "enam",
          publicAccess: false,
          lifecycleRules: [
            {
              id: "Default Multipart Abort Rule",
              enabled: true,
              prefix: "",
              abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 604_800 } },
            },
          ],
          cors: [],
          domains: [],
          forceDestroy: false,
        },
      });
    }

    const db = resources.CireDb?.Props;
    expect(db?.readReplication).toEqual({ mode: "auto" });
    expect(db?.jurisdiction).toBe("default");
    expect(db?.primaryLocationHint).toBe("oc");
    const migrations = join(dev.generatedDir, "migrations", "cire-db");
    expect(db?.migrations).toEqual({ dir: migrations, table: "__alchemy_migrations" });
    const longLived = listMigrations(join(repoRoot, LONG_LIVED));
    const after = listMigrations(join(repoRoot, "cire/db/migrations")).slice(1);
    expect(readdirSync(migrations).toSorted()).toEqual([...longLived, ...after].toSorted());
    expectBytes(migrations, LONG_LIVED, longLived);
    expectBytes(migrations, "cire/db/migrations", after);
    expect(cireDbMigrations("dev")).toEqual(CIRE_DB_LONG_LIVED_MIGRATIONS);
    expectKept({ source: `../db/migrations-archive/long-lived` }, CIRE_DB_LONG_LIVED_MIGRATIONS);

    const investigation = await evaluateCire({ stage: "probe", env: stackEnv() });
    const fresh = join(investigation.generatedDir, "migrations", "cire-db");
    const chain = listMigrations(join(repoRoot, "cire/db/migrations"));
    expect(readdirSync(fresh).toSorted()).toEqual(chain.toSorted());
    expectBytes(fresh, "cire/db/migrations", chain);
    expect(cireDbMigrations("probe")).toEqual(CIRE_DB_MIGRATIONS);
    expect(() => cireDbMigrations("production")).toThrow("is the production tier");
  });

  test("S6: an invalid CIRE_DEV_OWNER_PROFILE_ID refuses the run and writes nothing; unset or empty seeds no owner seat; a valid one seeds it after the dev seed", async () => {
    const ownerSeat = join(dev.generatedDir, "seeds", "cire-owner-seat.sql");
    expect(resourcesOf(dev).CireDb?.Props.importFiles).toEqual([DEV_SEED]);
    expect(existsSync(ownerSeat)).toBe(false);

    const empty = await evaluateCire({
      stage: "dev",
      env: { ...stackEnv(), CIRE_DEV_OWNER_PROFILE_ID: "" },
    });
    expect(resourcesOf(empty).CireDb?.Props.importFiles).toEqual([DEV_SEED]);
    expect(existsSync(join(empty.generatedDir, "seeds"))).toBe(false);

    for (const value of [
      " ",
      "usr_",
      "profile_abc",
      " usr_abc",
      "usr_abc ",
      "usr_abc'; DELETE FROM weddings; --",
      "usr_abc\nDELETE FROM weddings",
      "usr_abc.def",
    ]) {
      const refused = await evaluateCire({
        stage: "dev",
        env: { ...stackEnv(), CIRE_DEV_OWNER_PROFILE_ID: value },
      });
      const failure = failureOf(refused);
      expect(failure).toBeInstanceOf(SeedInputError);
      expect(failure).toMatchObject({ input: "CIRE_DEV_OWNER_PROFILE_ID" });
      expect(existsSync(refused.generatedDir)).toBe(false);
    }

    const profileId = "usr_Ab3-x_9";
    const seeded = await evaluateCire({
      stage: "dev",
      env: { ...stackEnv(), CIRE_DEV_OWNER_PROFILE_ID: profileId },
    });
    const seat = join(seeded.generatedDir, "seeds", "cire-owner-seat.sql");
    expect(resourcesOf(seeded).CireDb?.Props.importFiles).toEqual([DEV_SEED, seat]);
    expect(readFileSync(seat, "utf8")).toBe(ownerSeatSql(profileId));
  });

  test("ST-j: a guest-site module naming a missing source map refuses the run before it writes or calls anything", async () => {
    const refused = await evaluateCire({
      stage: "dev",
      env: stackEnv(),
      entry: "export default {};\n//# sourceMappingURL=gone.mjs.map\n",
    });
    expect(failureOf(refused)).toBeInstanceOf(PrebuiltSourceMapError);
    expect(failureOf(refused)).toMatchObject({ module: "entry.mjs" });
    expect(existsSync(refused.generatedDir)).toBe(false);
    expect(refused.fetches).toEqual([]);
  });

  test.each(refusedTargets(["cire-api", "cire-invites", "billing-api-cire"], "declared"))(
    "K12: $name refuses the run before it writes or calls anything",
    async (target) => {
      const refused = await evaluateCire({
        stage: target.stage,
        env: target.edit(stackEnv()),
        workingDirFiles: target.workingDirFiles,
      });
      expect(failureOf(refused)).toMatchObject({ _tag: target.refusal, ...target.fields(refused) });
      expect(existsSync(refused.generatedDir)).toBe(false);
      expect(refused.fetches).toEqual([]);
    },
  );

  test("SB9: site output holding exactly the origins each dev build bakes in is accepted", async () => {
    const accepted = await evaluateCire({ stage: "dev", env: stackEnv(), sites: fixtures() });
    expect(Object.keys(resourcesOf(accepted)).toSorted()).toEqual(
      [...WORKERS, ...STORAGE, ...QUEUES].toSorted(),
    );
    expect(accepted.fetches).toEqual([]);
  });

  test("SB9: site output built for other hosts, or none, refuses the run before it writes or calls anything", async () => {
    const otherHosts = fixtures((entry) =>
      entry.origins.map((value) => value.replace(DEV_DOMAIN, "other.test")),
    );
    for (const sites of [otherHosts, {}]) {
      const refused = await evaluateCire({ stage: "dev", env: stackEnv(), sites });
      expect(failureOf(refused)).toBeInstanceOf(SiteBuildError);
      expect(failureOf(refused)).toMatchObject({
        site: "@cire/invites client",
        missing: [`https://api.cire.${DEV_DOMAIN}`],
      });
      expect(existsSync(refused.generatedDir)).toBe(false);
      expect(refused.fetches).toEqual([]);
    }
    for (const entry of SITE_ORIGINS) {
      for (const lacking of entry.origins) {
        const refused = await evaluateCire({
          stage: "dev",
          env: stackEnv(),
          sites: fixtures((other) =>
            other === entry ? other.origins.filter((value) => value !== lacking) : other.origins,
          ),
        });
        expect(failureOf(refused)).toMatchObject({ site: entry.site, missing: [lacking] });
        expect(existsSync(refused.generatedDir)).toBe(false);
      }
    }
  });
});

const PRODUCTION_SITES = ["CireHost", "CireVendor", "CireLanding"];
const PRODUCTION_APIS = ["CireApi", "CireInvites", "BillingApiCire"];
const PRODUCTION_STORAGE = [
  "CireDb",
  "CireAssets",
  "CireSheets",
  "CireDeletionRecords",
  "BillingDb",
];

const domainsOf = (evaluation: Evaluation): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(resourcesOf(evaluation))
      .filter(([, resource]) => resource.Type === "Cloudflare.Worker")
      .map(([id, resource]) => [id, resource.Props.domain]),
  );

describe("the cire stack on production", () => {
  let production: Evaluation;

  beforeAll(async () => {
    production = await evaluateCire({ stage: "production", env: productionEnv() });
  });

  test("KP1: declares cire-api, the guest site, the billing Worker, the databases, the buckets and the worker sites under today's production names, every one retained, and nothing the guard does not know", () => {
    const resources = resourcesOf(production);
    expect(production.fetches).toEqual([]);
    expect(Object.keys(resources).toSorted()).toEqual(
      [...PRODUCTION_APIS, ...PRODUCTION_STORAGE, ...PRODUCTION_SITES].toSorted(),
    );
    expect(
      Object.fromEntries(
        Object.entries(resources).map(([logicalId, resource]) => [
          logicalId,
          [resource.Type, resource.Props.name, resource.RemovalPolicy],
        ]),
      ),
    ).toEqual({
      CireApi: ["Cloudflare.Worker", "cire-api-production", "retain"],
      CireInvites: ["Cloudflare.Worker", "cire-invites", "retain"],
      BillingApiCire: ["Cloudflare.Worker", "billing-api-cire-production", "retain"],
      CireDb: ["Cloudflare.D1Database", "cire-db", "retain"],
      BillingDb: ["Cloudflare.D1Database", "billing-db-prod", "retain"],
      CireAssets: ["Cloudflare.R2.Bucket", "cire-assets", "retain"],
      CireSheets: ["Cloudflare.R2.Bucket", "cire-sheets", "retain"],
      CireDeletionRecords: ["Cloudflare.R2.Bucket", "cire-deletion-records", "retain"],
      CireHost: ["Cloudflare.Worker", "cire-host", "retain"],
      CireVendor: ["Cloudflare.Worker", "cire-vendor", "retain"],
      CireLanding: ["Cloudflare.Worker", "cire-landing", "retain"],
    });
    expect(PRODUCTION_RESOURCE_KINDS).toEqual({
      CireApi: "api-worker",
      CireInvites: "api-worker",
      BillingApiCire: "api-worker",
      CireDb: "d1",
      BillingDb: "d1",
      CireAssets: "r2",
      CireSheets: "r2",
      CireDeletionRecords: "r2",
      CireHost: "custom-domain",
      CireVendor: "custom-domain",
      CireLanding: "custom-domain",
    });
    for (const id of [...PRODUCTION_APIS, ...PRODUCTION_SITES]) {
      expect({ [id]: typeof resources[id]?.Props.domain }).toEqual({ [id]: "string" });
    }
    expect(SITE_LOGICAL_IDS).toEqual({
      cire_host: "CireHost",
      cire_vendor: "CireVendor",
      cire_landing: "CireLanding",
    });
    expect(API_LOGICAL_IDS).toEqual({
      cire_api: "CireApi",
      cire_invites: "CireInvites",
      cire_billing: "BillingApiCire",
    });
  });

  test("KA1: the API Workers are declared to be adopted; the storage and the sites need no adopt policy", () => {
    const adopt = Object.fromEntries(
      Object.entries(resourcesOf(production)).map(([id, resource]) => [id, resource.Adopt]),
    );
    expect(adopt).toEqual({
      CireApi: true,
      CireInvites: true,
      BillingApiCire: true,
      CireDb: undefined,
      BillingDb: undefined,
      CireAssets: undefined,
      CireSheets: undefined,
      CireHost: undefined,
      CireVendor: undefined,
      CireLanding: undefined,
    });
  });

  test("KA2: the database and buckets are declared as production holds them, the database migrated by Alchemy: nothing imported, no location hint", () => {
    const resources = resourcesOf(production);
    const migrations = join(production.generatedDir, "migrations", "cire-db");
    expect(resources.CireDb?.Props).toEqual({
      name: "cire-db",
      readReplication: { mode: "auto" },
      jurisdiction: "default",
      migrations: { dir: migrations, table: "__alchemy_migrations" },
    });
    const longLived = listMigrations(join(repoRoot, LONG_LIVED));
    const after = listMigrations(join(repoRoot, "cire/db/migrations")).slice(1);
    const archived = listMigrations(join(repoRoot, "cire/db/migrations-archive")).filter(
      (name) => !longLived.includes(name),
    );
    expect(archived).toHaveLength(80);
    expect(readdirSync(migrations).toSorted()).toEqual(
      [...longLived, ...after, ...archived, FREEZE_MIGRATION.name].toSorted(),
    );
    for (const name of archived) {
      expect(readFileSync(join(migrations, name), "utf8")).toBe(archivedPlaceholder(name));
    }
    expectBytes(migrations, LONG_LIVED, longLived);
    expectBytes(migrations, "cire/db/migrations", after);
    expectKept(
      {
        source: "../db/migrations-archive/long-lived",
        archive: "../db/migrations-archive",
        freeze: true,
      },
      CIRE_DB_PRODUCTION_MIGRATIONS,
    );
    for (const id of ["CireAssets", "CireSheets"]) {
      expect(resources[id]?.Props).not.toHaveProperty("locationHint");
      expect(resources[id]?.Props).toMatchObject({
        storageClass: "Standard",
        jurisdiction: "default",
        publicAccess: false,
        cors: [],
        domains: [],
        lifecycleRules: [expect.objectContaining({ id: "Default Multipart Abort Rule" })],
      });
    }
  });

  test("KP2: every Worker serves its production host, an off site nothing; no workers.dev or preview URL", async () => {
    expect(domainsOf(production)).toEqual({
      CireApi: "api.cireweddings.com",
      CireInvites: "invite.cireweddings.com",
      BillingApiCire: "billing.cireweddings.com",
      CireHost: "host.cireweddings.com",
      CireVendor: "vendor.cireweddings.com",
      CireLanding: "cireweddings.com",
    });
    const off = await evaluateCire({
      stage: "production",
      env: productionEnv(),
      modes: { ...PRODUCTION_SITE_MODES, cire_vendor: "off" },
    });
    expect(domainsOf(off)).toEqual({
      CireApi: "api.cireweddings.com",
      CireInvites: "invite.cireweddings.com",
      BillingApiCire: "billing.cireweddings.com",
      CireHost: "host.cireweddings.com",
      CireLanding: "cireweddings.com",
    });
    const resources = resourcesOf(production);
    for (const id of [...PRODUCTION_APIS, ...PRODUCTION_SITES]) {
      expect({ [id]: resources[id]?.Props.workersDev }).toEqual({
        [id]: { enabled: false, previewsEnabled: false },
      });
    }
    for (const id of PRODUCTION_SITES) {
      expect({ [id]: resources[id]?.Props.observability }).toEqual({
        [id]: {
          enabled: true,
          redactQueryString: true,
          logs: { enabled: true, invocationLogs: false },
          traces: { enabled: false },
          issues: { enabled: true },
        },
      });
    }
  });

  test("H6: a held site keeps its Worker and the build, with no custom domain; every other Worker keeps its host", async () => {
    const held = await evaluateCire({
      stage: "production",
      env: productionEnv(),
      holds: [
        {
          site: "cire_vendor",
          host: "vendor.cireweddings.com",
          reason: "Serves nothing until the vendor export ships.",
        },
      ],
    });
    expect(domainsOf(held)).toEqual({
      CireApi: "api.cireweddings.com",
      CireInvites: "invite.cireweddings.com",
      BillingApiCire: "billing.cireweddings.com",
      CireHost: "host.cireweddings.com",
      CireVendor: null,
      CireLanding: "cireweddings.com",
    });
    expect(resourcesOf(held).CireVendor?.Props).toMatchObject({
      name: "cire-vendor",
      assets: { directory: "../vendor/dist" },
      workersDev: { enabled: false, previewsEnabled: false },
    });
  });

  test("H7: the domains the plan guard reads are the ones the stack declares with no holds passed, as the deploy runs it", async () => {
    const live = await evaluateCire({
      stage: "production",
      env: productionEnv(),
      holds: "stack default",
    });
    expect(PRODUCTION_DOMAINS).toEqual(
      Object.fromEntries(
        Object.entries({ ...SITE_LOGICAL_IDS, ...API_LOGICAL_IDS }).map(([surface, id]) => [
          surface,
          domainsOf(live)[id],
        ]),
      ),
    );
  });

  test("KP7: on production, an unknown path serves the portal's page on the organiser and vendor portals, as their Pages projects do, and 404s on the marketing site", () => {
    const resources = resourcesOf(production);
    expect(
      Object.fromEntries(PRODUCTION_SITES.map((id) => [id, resources[id]?.Props.assets])),
    ).toEqual({
      CireHost: {
        directory: "../host/dist",
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "single-page-application",
      },
      CireVendor: {
        directory: "../vendor/dist",
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "single-page-application",
      },
      CireLanding: {
        directory: "../landing/dist",
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "none",
      },
    });
  });

  test("KP3: reads no Worker secret, seed value or DEV_DOMAIN, and writes only the guest site's staged server output and the two databases' migrations", async () => {
    const env = productionEnv();
    expect(Object.keys(env).toSorted()).toEqual([
      "CLOUDFLARE_ACCOUNT_ID",
      "CLOUDFLARE_API_TOKEN",
      "OSN_DEPLOY_TIER",
    ]);
    resourcesOf(production);
    expect(readdirSync(production.generatedDir).toSorted()).toEqual([
      "invites-server",
      "migrations",
    ]);
    expect(readdirSync(join(production.generatedDir, "migrations")).toSorted()).toEqual([
      "billing-db",
      "cire-db",
    ]);
    const withSecrets = await evaluateCire({
      stage: "production",
      env: {
        ...stackEnv(),
        ...Object.fromEntries(
          (["cire-api", "cire-invites", "billing-api-cire"] as const).flatMap((worker) =>
            tierSecretNames(worker).map((name) => [name, `placeholder-${name}`]),
          ),
        ),
        ...productionEnv(),
        CIRE_DEV_OWNER_PROFILE_ID: "usr_abc",
      },
    });
    expect(Object.keys(resourcesOf(withSecrets)).toSorted()).toEqual(
      Object.keys(resourcesOf(production)).toSorted(),
    );
    for (const id of PRODUCTION_APIS) {
      const uploaded = resourcesOf(withSecrets)[id]?.Props.env ?? {};
      expect({
        id,
        redacted: Object.values(uploaded).some((value) => Redacted.isRedacted(value)),
      }).toEqual({ id, redacted: false });
    }
    expect(readdirSync(withSecrets.generatedDir).toSorted()).toEqual([
      "invites-server",
      "migrations",
    ]);
  });

  test("KP5: site or guest output built for dev hosts, or none, refuses the run before it declares anything", async () => {
    const devBuilt = Object.fromEntries(
      SITE_DIRECTORIES.map((directory) => [
        directory,
        Object.values(stageHosts(DEV_DOMAIN, "dev")).map((host) => `https://${host}`),
      ]),
    );
    for (const sites of [devBuilt, {}]) {
      const refused = await evaluateCire({ stage: "production", env: productionEnv(), sites });
      expect(failureOf(refused)).toBeInstanceOf(SiteBuildError);
      expect(failureOf(refused)).toMatchObject({
        site: "@cire/invites client",
        missing: ["https://api.cireweddings.com"],
      });
      expect(refused.fetches).toEqual([]);
      expect(existsSync(refused.generatedDir)).toBe(false);
    }
    expect(
      cireProductionSites({
        modes: PRODUCTION_SITE_MODES,
        holds: [],
        hosts: stageHosts(DEV_DOMAIN, "dev"),
      }).prebuilt,
    ).toEqual([
      {
        site: "@cire/host",
        directory: "../host/dist",
        origins: [
          `https://api.cire.${DEV_DOMAIN}`,
          `https://musubi.${DEV_DOMAIN}`,
          `https://invite.cire.${DEV_DOMAIN}`,
        ],
      },
      {
        site: "@cire/vendor",
        directory: "../vendor/dist",
        origins: [`https://api.cire.${DEV_DOMAIN}`, `https://musubi.${DEV_DOMAIN}`],
      },
      {
        site: "@cire/landing",
        directory: "../landing/dist",
        origins: [`https://cire.${DEV_DOMAIN}`, `https://host.cire.${DEV_DOMAIN}`],
      },
    ]);
    expect(
      cireProductionApis({ hosts: PRODUCTION_STAGE_HOSTS, generatedDir: ".generated" }).prebuilt,
    ).toEqual([
      {
        site: "@cire/invites client",
        directory: "../invites/dist/client",
        origins: ["https://api.cireweddings.com"],
      },
      {
        site: "@cire/invites server",
        directory: "../invites/dist/server",
        origins: [
          "https://api.cireweddings.com",
          "https://invite.cireweddings.com",
          "https://cireweddings.com",
        ],
      },
    ]);
    expect(
      cireProductionSites({
        modes: { ...PRODUCTION_SITE_MODES, cire_host: "off" },
        holds: [],
        hosts: stageHosts(DEV_DOMAIN, "dev"),
      }).prebuilt.map((site) => site.site),
    ).toEqual(["@cire/vendor", "@cire/landing"]);
  });

  test("KP8: production bundles cire-api from the entry and capture module dev bundles, with dev's externals, output and plugins, and serves the guest site's assets as dev does", () => {
    const prod = resourcesOf(production);
    const devs = resourcesOf(dev);
    const upload = (id: string, resources: typeof prod) => {
      const build = resources[id]?.Props.build;
      const plugins = [build?.input?.plugins].flat(4);
      return {
        main: resources[id]?.Props.main,
        rules: resources[id]?.Props.rules,
        external: build?.input?.external,
        output: build?.output,
        plugins: plugins.map((plugin) =>
          plugin instanceof Object && "name" in plugin ? plugin.name : null,
        ),
        capture: plugins.map(aotEntryOf).find(Boolean)?.entry,
      };
    };
    expect(upload("CireApi", prod)).toEqual(upload("CireApi", devs));
    expect(upload("CireApi", prod).capture).toMatch(/cire\/api\/src\/aot-capture\.ts$/);
    const routing = (resources: typeof prod) => {
      const assets: unknown = resources.CireInvites?.Props.assets;
      return typeof assets === "object" && assets !== null
        ? { ...assets, directory: "per tier" }
        : assets;
    };
    expect(routing(prod)).toEqual(routing(devs));
    expect(routing(prod)).toMatchObject({ notFoundHandling: "none" });
  });

  test("KP6: each production surface's smoke target names the Worker the stack deploys for it", () => {
    const resources = resourcesOf(production);
    for (const [key, logicalId] of Object.entries({ ...SITE_LOGICAL_IDS, ...API_LOGICAL_IDS })) {
      expect({ key, worker: productionTarget(key as SurfaceKey)?.worker }).toEqual({
        key,
        worker: resources[logicalId]?.Props.name,
      });
    }
  });

  test("KA4: the adopted resources the live read and the guard compare are the ones the stack declares", () => {
    const resources = resourcesOf(production);
    for (const [id, worker] of Object.entries(PRODUCTION_ADOPTED.workers)) {
      const props = resources[id]?.Props;
      expect({ id, name: props?.name, crons: props?.crons }).toEqual({
        id,
        name: worker.name,
        crons: worker.crons,
      });
      const declaredNames = Object.keys(props?.env ?? {}).toSorted();
      expect(worker.envNames.filter((name) => declaredNames.includes(name))).toEqual(declaredNames);
      expect(
        worker.envNames.filter(
          (name) => !declaredNames.includes(name) && !/^(ALCHEMY_[A-Z_]+|ASSETS)$/.test(name),
        ),
      ).toEqual([]);
      expect(worker.envNames).toContain("ALCHEMY_STAGE");
    }
    expect(PRODUCTION_ADOPTED.workers.CireInvites?.envNames).toContain("ASSETS");
    expect(PRODUCTION_ADOPTED.workers.CireApi?.durableObjects).toEqual({
      REALTIME_HUB: "TopicHub",
    });
    expect(Object.keys(PRODUCTION_ADOPTED.databases).toSorted()).toEqual(["BillingDb", "CireDb"]);
    expect(PRODUCTION_ADOPTED.databases.CireDb?.migrations).toEqual(CIRE_DB_PRODUCTION_MIGRATIONS);
    expect(PRODUCTION_ADOPTED.databases.BillingDb).toEqual({
      name: "billing-db-prod",
      readReplication: "disabled",
      migrations: BILLING_DB_MIGRATIONS,
      boundBy: ["BillingApiCire"],
    });
    expect(
      migrationFiles(CIRE_DB_PRODUCTION_MIGRATIONS)
        .map((file) => file.name)
        .toSorted(),
    ).toEqual(readdirSync(join(production.generatedDir, "migrations", "cire-db")).toSorted());
    expect(
      (
        JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
          readonly scripts: Readonly<Record<string, string>>;
        }
      ).scripts["migrate:production"],
    ).toBe(
      "CI=true DO_NOT_TRACK=1 bun alchemy deploy --stage production --yes --force --include CireDb --include BillingDb",
    );
    expect(Object.keys(PRODUCTION_ADOPTED.buckets).toSorted()).toEqual([
      "CireAssets",
      "CireDeletionRecords",
      "CireSheets",
    ]);
    for (const [id, bucket] of Object.entries(PRODUCTION_ADOPTED.buckets)) {
      expect({ id, name: resources[id]?.Props.name }).toEqual({ id, name: bucket.name });
    }
  });
});

describe("the cire stack's deletion-record bucket", () => {
  let production: Evaluation;

  beforeAll(async () => {
    production = await evaluateCire({ stage: "production", env: productionEnv() });
  });

  test("KD1: on dev and production it is private, expires its records at 31 days, and is bound to cire-api alone as DELETION_RECORDS", () => {
    for (const [evaluation, name] of [
      [dev, "cire-deletion-records-dev"],
      [production, "cire-deletion-records"],
    ] as const) {
      const resources = resourcesOf(evaluation);
      const bucket = resources.CireDeletionRecords;
      expect(bucket?.Props).toMatchObject({ name, publicAccess: false, cors: [], domains: [] });
      expect(bucket?.Props.lifecycleRules).toContainEqual({
        id: "Expire deletion records",
        enabled: true,
        prefix: "",
        deleteObjectsTransition: { condition: { type: "Age", maxAge: 31 * 24 * 60 * 60 } },
      });
      const boundTo = Object.entries(resources).flatMap(([id, resource]) =>
        Object.entries(resource.Props.env ?? {}).flatMap(([binding, value]) =>
          value === bucket ? [`${id}.${binding}`] : [],
        ),
      );
      expect(boundTo).toEqual(["CireApi.DELETION_RECORDS"]);
    }
  });

  test("KD2: every prefix cire-api writes there is deleted within 31 days", async () => {
    const markers = (await import(join(repoRoot, "cire/api/src/lib/owner-notice-markers.ts"))) as {
      readonly OWNER_NOTICE_MARKER_PREFIX: string;
    };
    for (const evaluation of [dev, production]) {
      const rules = resourcesOf(evaluation).CireDeletionRecords?.Props.lifecycleRules ?? [];
      for (const prefix of ["records/", markers.OWNER_NOTICE_MARKER_PREFIX]) {
        const deleted = rules.some((rule) => {
          const condition = rule.deleteObjectsTransition?.condition;
          return (
            rule.enabled === true &&
            prefix.startsWith(rule.prefix ?? "") &&
            condition?.type === "Age" &&
            condition.maxAge <= 31 * 24 * 60 * 60
          );
        });
        expect({ prefix, deleted }).toEqual({ prefix, deleted: true });
      }
    }
  });
});

describe("cire-api's binding to the billing Worker", () => {
  const serviceBindings = (evaluation: Evaluation) =>
    (evaluation.bindings.CireApi ?? [])
      .flatMap(
        (entry) =>
          (entry.data as { readonly bindings?: readonly LoweredServiceBinding[] }).bindings ?? [],
      )
      .filter((binding) => binding.type === "service");

  const BILLING_FLAGS = [
    "VENDOR_BILLING_CHECKOUT_ENABLED",
    "VENDOR_BILLING_ENFORCED",
    "VENDOR_BILLING_INR_ENABLED",
  ] as const;

  test("KB1: on dev and an investigation stage, BILLING is a service binding to BillingService on the BillingApiCire this stack declares, with the routes on, the gate off and INR hidden", async () => {
    const investigation = await evaluateCire({ stage: "probe", env: stackEnv() });
    for (const [evaluation, billingName] of [
      [dev, "billing-api-cire-dev"],
      [investigation, "billing-api-cire-probe"],
    ] as const) {
      const resources = resourcesOf(evaluation);
      const billing = resources[CIRE_BILLING_SERVICE.worker];
      expect(billing?.Props.name).toBe(billingName);
      const env = resources.CireApi?.Props.env ?? {};
      expect(env.BILLING).toMatchObject({
        kind: "Cloudflare.WorkerEntrypoint",
        worker: billing,
        entrypoint: "BillingService",
      });
      const inMusubi = new Set([MUSUBI_AI_CIRE.entrypoint, MUSUBI_SUPPORT_CIRE.entrypoint]);
      const [binding, ...others] = serviceBindings(evaluation).filter(
        ({ entrypoint }) => !inMusubi.has(entrypoint ?? ""),
      );
      expect(others).toEqual([]);
      expect(binding).toMatchObject({
        type: "service",
        name: "BILLING",
        entrypoint: "BillingService",
      });
      expect(Object.fromEntries(BILLING_FLAGS.map((flag) => [flag, env[flag]]))).toEqual({
        VENDOR_BILLING_CHECKOUT_ENABLED: "true",
        VENDOR_BILLING_ENFORCED: "false",
        VENDOR_BILLING_INR_ENABLED: "false",
      });
    }
  });

  test("KB2: production cire-api has no service binding and none of the billing flags", async () => {
    const production = await evaluateCire({ stage: "production", env: productionEnv() });
    expect(serviceBindings(production)).toEqual([]);
    const env = resourcesOf(production).CireApi?.Props.env ?? {};
    expect(Object.keys(env)).not.toContain("BILLING");
    for (const flag of BILLING_FLAGS) expect(Object.keys(env)).not.toContain(flag);
  });
});

describe("cire-api's bindings to the Musubi AI and support Workers", () => {
  test.each([
    [
      "dev",
      [
        { type: "service", name: "AI", entrypoint: "CireAi" },
        { type: "service", name: "SUPPORT", entrypoint: "CireSupport" },
      ],
      "true",
    ],
    ["probe", [], undefined],
    ["production", [], undefined],
  ] as const)(
    "KA1: on %s, cire-api's bindings to them are %j, AI_EXPECTED and SUPPORT_EXPECTED are %j, and SUPPORT_OPEN is set as SUPPORT_EXPECTED is",
    async (stage, bindings, expected) => {
      const evaluation = await evaluateCire({
        stage,
        env: stage === "production" ? productionEnv() : stackEnv(),
      });
      const lowered = (evaluation.bindings.CireApi ?? []).flatMap(
        (entry) =>
          (entry.data as { readonly bindings?: readonly LoweredServiceBinding[] }).bindings ?? [],
      );
      expect(
        lowered
          .filter(({ type, name }) => type === "service" && name !== "BILLING")
          .map(({ type, name, entrypoint }) => ({ type, name, entrypoint })),
      ).toEqual(bindings);
      const env = resourcesOf(evaluation).CireApi?.Props.env ?? {};
      expect([env.AI_EXPECTED, env.SUPPORT_EXPECTED]).toEqual([expected, expected]);
      expect(env.SUPPORT_OPEN).toBe(expected);
      expect(Object.keys(env).includes("SUPPORT_OPEN")).toBe(expected !== undefined);
      expect(["AI", "SUPPORT"].filter((name) => Object.keys(env).includes(name))).toEqual(
        bindings.map(({ name }) => name),
      );
      for (const { worker } of [MUSUBI_AI_CIRE, MUSUBI_SUPPORT_CIRE])
        expect(Object.keys(resourcesOf(evaluation))).not.toContain(worker);
    },
  );

  test.each([
    ["AI", MUSUBI_AI_CIRE.worker, "musubi-ai-dev"],
    ["SUPPORT", MUSUBI_SUPPORT_CIRE.worker, "musubi-support-dev"],
  ])(
    "KA2: %s names the %s the musubi stack's dev state holds, and a stage that stack has not deployed stops the plan",
    async (bindingName, worker, workerName) => {
      const service = (dev.bindings.CireApi ?? [])
        .flatMap(
          (entry) =>
            (entry.data as { readonly bindings?: readonly LoweredServiceBinding[] }).bindings ?? [],
        )
        .find(({ name }) => name === bindingName)?.service;
      const resolve = (state: Parameters<typeof InMemoryService>[0]) =>
        Effect.runPromiseExit(
          Output.evaluate(service, {}).pipe(
            Effect.provideService(State, InMemoryService(state)),
            Effect.provideService(Alchemy.Stage, "dev"),
          ),
        );
      const deployed = await resolve({
        musubi: {
          dev: {
            [worker]: { attr: { workerName } } as unknown as ResourceState,
          },
        },
      });
      expect(deployed).toEqual(Exit.succeed(workerName));
      expect((await resolve({}))._tag).toBe("Failure");
    },
  );
});

describe("the billing Worker", () => {
  let production: Evaluation;

  beforeAll(async () => {
    production = await evaluateCire({ stage: "production", env: productionEnv() });
  });

  const boundTo = (evaluation: Evaluation, id: string): string[] => {
    const resources = resourcesOf(evaluation);
    const target = resources[id];
    return Object.entries(resources).flatMap(([owner, resource]) =>
      Object.entries(resource.Props.env ?? {}).flatMap(([binding, value]) =>
        value === target ? [`${owner}.${binding}`] : [],
      ),
    );
  };

  test("BW1: on dev, keeps checkout off and sells wedding upgrades, sends vendors back to the vendor portal and hosts to the host site, binds its two queues, holds its two Stripe secrets, runs its cron every 15 minutes, bundles cire/billing's entry, and keeps logs, invocation logs and native traces on with query strings redacted", () => {
    const resources = resourcesOf(dev);
    const props = resources.BillingApiCire?.Props;
    const env = props?.env ?? {};
    expect({
      OSN_ENV: env.OSN_ENV,
      BILLING_CHECKOUT_ENABLED: env.BILLING_CHECKOUT_ENABLED,
      BILLING_RETURN_ORIGINS: env.BILLING_RETURN_ORIGINS,
      BILLING_PURCHASE_ENABLED: env.BILLING_PURCHASE_ENABLED,
      BILLING_PURCHASE_RETURN_ORIGINS: env.BILLING_PURCHASE_RETURN_ORIGINS,
    }).toEqual({
      OSN_ENV: "dev",
      BILLING_CHECKOUT_ENABLED: "false",
      BILLING_RETURN_ORIGINS: `https://vendor.cire.${DEV_DOMAIN}`,
      BILLING_PURCHASE_ENABLED: "true",
      BILLING_PURCHASE_RETURN_ORIGINS: `https://host.cire.${DEV_DOMAIN}`,
    });
    expect(env.BILLING_EVENTS).toBe(resources.BillingEvents);
    expect(env.BILLING_TICK).toBe(resources.BillingTick);
    expect(
      Object.fromEntries(
        ["BILLING_STRIPE_SECRET_KEY", "STRIPE_BILLING_WEBHOOK_SECRET"].map((name) => [
          name,
          Redacted.isRedacted(env[name]) ? Redacted.value(env[name]) : env[name],
        ]),
      ),
    ).toEqual({
      BILLING_STRIPE_SECRET_KEY: "rk_test_placeholder-BILLING_STRIPE_SECRET_KEY",
      STRIPE_BILLING_WEBHOOK_SECRET: "whsec_placeholder-STRIPE_BILLING_WEBHOOK_SECRET",
    });
    expect(props?.main).toBe("../billing/src/entry.ts");
    expect(props?.bundle).toBe(true);
    expect(props?.crons).toEqual(["*/15 * * * *"]);
    expect(props?.observability).toEqual({
      enabled: true,
      headSamplingRate: 1,
      redactQueryString: true,
      logs: { enabled: true, invocationLogs: true },
      traces: { enabled: true, headSamplingRate: 1 },
      issues: { enabled: true },
    });
    expect(API_LOGICAL_IDS.cire_billing).toBe(CIRE_BILLING_SERVICE.worker);
  });

  test("BW2: billing-db-dev is the billing Worker's alone, bound as DB, and migrated from the shared billing Worker's chain", () => {
    const db = resourcesOf(dev).BillingDb;
    expect(boundTo(dev, "BillingDb")).toEqual(["BillingApiCire.DB"]);
    expect(db?.Props.readReplication).toEqual({ mode: "disabled" });
    expect(db?.Props.jurisdiction).toBe("default");
    expect(db?.Props.primaryLocationHint).toBe("oc");
    expect(db?.Props.importFiles).toBeUndefined();
    const migrations = join(dev.generatedDir, "migrations", "billing-db");
    expect(db?.Props.migrations).toEqual({ dir: migrations, table: "__alchemy_migrations" });
    expect(readdirSync(migrations).toSorted()).toEqual(
      listMigrations(join(repoRoot, "shared/billing-worker/migrations")).toSorted(),
    );
  });

  test("BP1: on production, keeps checkout off, sends buyers back to cire's production vendor portal alone, uploads no secret, runs its cron every 15 minutes, builds as on dev, and keeps native traces off", () => {
    const props = resourcesOf(production).BillingApiCire?.Props;
    const env = props?.env ?? {};
    expect({
      OSN_ENV: env.OSN_ENV,
      BILLING_CHECKOUT_ENABLED: env.BILLING_CHECKOUT_ENABLED,
      BILLING_RETURN_ORIGINS: env.BILLING_RETURN_ORIGINS,
    }).toEqual({
      OSN_ENV: "production",
      BILLING_CHECKOUT_ENABLED: "false",
      BILLING_RETURN_ORIGINS: "https://vendor.cireweddings.com",
    });
    expect(Object.keys(env).toSorted()).toEqual([
      "BILLING_CHECKOUT_ENABLED",
      "BILLING_RETURN_ORIGINS",
      "DB",
      "OSN_ENV",
    ]);
    expect(props?.main).toBe("../billing/src/entry.ts");
    expect(props?.crons).toEqual(["*/15 * * * *"]);
    const devProps = resourcesOf(dev).BillingApiCire?.Props;
    expect({
      main: props?.main,
      bundle: props?.bundle,
      build: props?.build,
      compatibility: props?.compatibility,
    }).toEqual({
      main: devProps?.main,
      bundle: true,
      build: devProps?.build,
      compatibility: {
        date: "2025-03-01",
        flags: [
          "nodejs_compat",
          "nodejs_compat_populate_process_env",
          "temporal",
          "legacy_module_registry",
        ],
      },
    });
    expect(devProps?.compatibility).toEqual(props?.compatibility);
    expect(props?.observability).toEqual({
      enabled: true,
      headSamplingRate: 1,
      redactQueryString: true,
      logs: { enabled: true, invocationLogs: true },
      traces: { enabled: false },
      issues: { enabled: true },
    });
    const adopted = PRODUCTION_ADOPTED.workers.BillingApiCire;
    expect({
      name: adopted?.name,
      crons: adopted?.crons,
      durableObjects: adopted?.durableObjects,
    }).toEqual({
      name: props?.name,
      crons: props?.crons,
      durableObjects: {},
    });
    const declaredNames = Object.keys(env).toSorted();
    expect(adopted?.envNames.filter((name) => declaredNames.includes(name))).toEqual(declaredNames);
  });

  test("BP2: billing-db-prod is the billing Worker's alone, bound as DB, and migrated by Alchemy from the shared billing Worker's chain with no freeze: nothing imported, no location hint", () => {
    const db = resourcesOf(production).BillingDb;
    expect(boundTo(production, "BillingDb")).toEqual(["BillingApiCire.DB"]);
    const migrations = join(production.generatedDir, "migrations", "billing-db");
    expect(db?.Props).toEqual({
      name: "billing-db-prod",
      readReplication: { mode: "disabled" },
      jurisdiction: "default",
      migrations: { dir: migrations, table: "__alchemy_migrations" },
    });
    const chain = listMigrations(join(repoRoot, "shared/billing-worker/migrations"));
    expect(readdirSync(migrations).toSorted()).toEqual(chain.toSorted());
    expect(
      migrationFiles(BILLING_DB_MIGRATIONS, packageDir)
        .map((file) => file.name)
        .toSorted(),
    ).toEqual(chain.toSorted());
  });

  const referenceOf = (value: unknown): [string | undefined, string | undefined] => {
    const reference = value as {
      readonly identifier?: string;
      readonly expr?: { readonly src?: { readonly LogicalId?: string } };
    };
    return [reference.expr?.src?.LogicalId, reference.identifier];
  };

  test("BQ1: on dev, the purchase-change and tick queues take their dev names and declare no setting, so a Workers Free account never refuses a change", () => {
    const resources = resourcesOf(dev);
    expect({
      events: resources.BillingEvents?.Props,
      tick: resources.BillingTick?.Props,
    }).toEqual({
      events: { name: "billing-events-cire-dev" },
      tick: { name: "billing-tick-dev" },
    });
    expect(boundTo(dev, "BillingEvents")).toEqual(["BillingApiCire.BILLING_EVENTS"]);
    expect(boundTo(dev, "BillingTick")).toEqual(["BillingApiCire.BILLING_TICK"]);
  });

  test("BQ2: on dev, the billing Worker consumes its tick queue, ten to a batch, never retrying, and cire-api consumes the purchase-change queue, four to a batch, five retries a minute apart", () => {
    const resources = resourcesOf(dev);
    const consumers = Object.values(resources)
      .filter((resource) => resource.Type === "Cloudflare.Queues.Consumer")
      .map((resource) => {
        const props = resource.Props as unknown as Partial<Cloudflare.Queues.ConsumerProps>;
        return [
          resource.LogicalId,
          {
            queue: referenceOf(props.queueId),
            worker: referenceOf(props.scriptName),
            settings: props.settings,
          },
        ];
      });
    expect(Object.fromEntries(consumers)).toEqual({
      BillingTickConsumer: {
        queue: ["BillingTick", "queueId"],
        worker: ["BillingApiCire", "workerName"],
        settings: { batchSize: 10, maxRetries: 0, maxWaitTimeMs: 5000 },
      },
      BillingEventsConsumer: {
        queue: ["BillingEvents", "queueId"],
        worker: ["CireApi", "workerName"],
        settings: { batchSize: 4, maxRetries: 5, retryDelay: 60, maxWaitTimeMs: 5000 },
      },
    });
  });

  test("BQ3: an investigation stage and production declare no queue or consumer, and their billing Workers sell nothing", async () => {
    const investigation = await evaluateCire({ stage: "probe", env: stackEnv() });
    for (const evaluation of [investigation, production]) {
      const resources = resourcesOf(evaluation);
      expect(
        Object.values(resources)
          .filter((resource) => QUEUE_TYPES.has(resource.Type))
          .map((resource) => resource.LogicalId),
      ).toEqual([]);
      const env = resources.BillingApiCire?.Props.env ?? {};
      expect(env.DB).toBe(resources.BillingDb);
      expect(
        Object.keys(env).filter(
          (name) =>
            name.startsWith("BILLING_PURCHASE_") ||
            name === "BILLING_EVENTS" ||
            name === "BILLING_TICK",
        ),
      ).toEqual([]);
    }
  });

  test("BP3: the billing Worker binds no Worker of this stack, and no Worker but cire-api binds it", () => {
    for (const evaluation of [dev, production]) {
      const resources = resourcesOf(evaluation);
      const billing = resources.BillingApiCire;
      const env = billing?.Props.env ?? {};
      expect(
        Object.values(env).filter(
          (value) =>
            typeof value === "object" &&
            value !== null &&
            (value as { kind?: unknown }).kind === "Cloudflare.WorkerEntrypoint",
        ),
      ).toEqual([]);
      const callers = Object.entries(resources).flatMap(([owner, resource]) =>
        Object.entries(resource.Props.env ?? {}).flatMap(([binding, value]) =>
          typeof value === "object" &&
          value !== null &&
          (value as { worker?: unknown }).worker === billing
            ? [`${owner}.${binding}`]
            : [],
        ),
      );
      expect(callers).toEqual(evaluation === dev ? ["CireApi.BILLING"] : []);
    }
  });
});

describe("the test cache", () => {
  test("K-cache: the test task reruns when any directory the cire-db migration sources name changes", () => {
    const inputs =
      (
        Bun.JSONC.parse(readFileSync(join(packageDir, "turbo.json"), "utf8")) as {
          readonly tasks: Readonly<Record<string, { readonly inputs?: readonly string[] }>>;
        }
      ).tasks.test?.inputs ?? [];
    const dirs = [CIRE_DB_MIGRATIONS, CIRE_DB_LONG_LIVED_MIGRATIONS, CIRE_DB_PRODUCTION_MIGRATIONS]
      .flatMap((sources) => [sources.source, sources.longLived, sources.archive])
      .filter((dir): dir is string => dir !== undefined)
      .map((dir) => posix.normalize(posix.join("cire/infra", dir)));
    expect([...new Set(dirs)].toSorted()).toEqual([
      "cire/db/migrations",
      "cire/db/migrations-archive",
      "cire/db/migrations-archive/long-lived",
    ]);
    for (const dir of dirs) {
      const covered = inputs.some(
        (input) =>
          input.endsWith("/**") &&
          `${dir}/`.startsWith(`${input.slice("$TURBO_ROOT$/".length, -"**".length)}`),
      );
      expect({ dir, covered }).toEqual({ dir, covered: true });
    }
  });
});
