import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

import {
  archivedPlaceholder,
  BILLING_SERVICE,
  FREEZE_MIGRATION,
  migrationFiles,
  type MigrationSources,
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
import { Effect, Redacted } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { SURFACES, type SurfaceKey } from "../../../scripts/deploy-surfaces";
import { listMigrations } from "../../../scripts/migration-files";
import { devTarget, productionTarget } from "../../../scripts/smoke-check";
import { refusedTargets } from "../../../shared/infra/tests/support/refused-targets";
import {
  API_LOGICAL_IDS,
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

/** A service binding as Alchemy lowers it onto a Worker. */
interface LoweredServiceBinding {
  readonly type?: string;
  readonly name?: string;
  readonly service?: unknown;
  readonly entrypoint?: string;
}

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const packageDir = fileURLToPath(new URL("../", import.meta.url));

/** The chain every squash moves out of cire/db/migrations, which dev and production recorded. */
const LONG_LIVED = "cire/db/migrations-archive/long-lived";

/** Each of `names` in the flattened `dir` holds the bytes of the same file under `from`, repo-relative. */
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

/**
 * Every file `before` lists is in `after`'s listing with the same text, and
 * `after` adds only migrations written after the baseline: what a squash must
 * leave a long-lived database's directory.
 */
function expectKept(before: MigrationSources, after: MigrationSources): void {
  const kept = new Map(migrationFiles(before, packageDir).map((file) => [file.name, file.sql]));
  const now = migrationFiles(after, packageDir);
  for (const [name, sql] of kept) {
    expect({ name, sql: now.find((file) => file.name === name)?.sql }).toEqual({ name, sql });
  }
  const added = now.filter((file) => !kept.has(file.name)).map((file) => file.name);
  expect(added).toEqual(listMigrations(join(repoRoot, "cire/db/migrations")).slice(1));
}

/** Every secret name a Worker holds on either tier: required, optional and forbidden. */
const tierSecretNames = (worker: "cire-api" | "cire-invites"): string[] =>
  (["dev", "production"] as const).flatMap((tier) => {
    const row = tierSecrets(worker, tier);
    return row.secrets.concat(row.optional, row.forbidden);
  });

/**
 * The bucket cire-api's reconcile alerts name for `label` on dev. Its module
 * is loaded when the test runs, not imported: type-checking cire-api's
 * source needs the Workers types, which this package does not install.
 */
async function reconcileBucketName(label: "sheets" | "assets"): Promise<string> {
  const cireApi = (await import(join(repoRoot, "cire/api/src/lib/reconcile-alert-email.ts"))) as {
    readonly reconcileBucketName: (label: "sheets" | "assets", env: "dev" | "production") => string;
  };
  return cireApi.reconcileBucketName(label, "dev");
}

/** `text` with its block comments and its `//` comments blanked. */
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|\s)\/\/.*$/gm, "$1");

/**
 * Each dev surface of the cire stack and the logical id of the Worker it
 * deploys: the smoke check's snapshot, compare and rollback act on that
 * surface's dev target.
 */
const SURFACE_WORKERS = [
  ["cire_api", "CireApi"],
  ["cire_invites", "CireInvites"],
  ["cire_host", "CireHost"],
  ["cire_vendor", "CireVendor"],
  ["cire_landing", "CireLanding"],
] as const satisfies readonly (readonly [SurfaceKey, string])[];

/** cire/db's dev seed, as the stack names it from its working directory. */
const DEV_SEED = "../db/seed/dev-seed.sql";

const WORKERS = ["CireApi", "CireInvites", "CireHost", "CireVendor", "CireLanding"];
const STORAGE = ["CireDb", "CireAssets", "CireSheets", "CireDeletionRecords"];

/**
 * The origins each cire site's dev build bakes in, under `cire/`: found by
 * building each with deploy.yml's dev values for example.test and searching
 * its output. The guest site's client output names cire-api only in its
 * `_headers` CSP; its server output names cire-api, itself and the marketing
 * site. The organiser portal names cire-api, the account app and the guest
 * site; the vendor portal cire-api and the account app; the marketing site
 * itself (SITE) and the organiser portal.
 */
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
    // Logical ids key the state rows, so they never change once deployed.
    expect(Object.keys(resources).toSorted()).toEqual([...WORKERS, ...STORAGE].toSorted());
    expect(
      Object.fromEntries(
        Object.entries(resources).map(([logicalId, resource]) => [logicalId, resource.Props.name]),
      ),
    ).toEqual({
      CireApi: "cire-api-dev",
      CireInvites: "cire-invites-dev",
      CireHost: "cire-host-dev",
      CireVendor: "cire-vendor-dev",
      CireLanding: "cire-landing-dev",
      CireDb: "cire-db-dev",
      CireAssets: "cire-assets-dev",
      CireSheets: "cire-sheets-dev",
      CireDeletionRecords: "cire-deletion-records-dev",
    });
    expect(
      Object.fromEntries(
        WORKERS.map((logicalId) => [logicalId, resources[logicalId]?.Props.domain]),
      ),
    ).toEqual({
      CireApi: `api.cire.${DEV_DOMAIN}`,
      CireInvites: `invite.cire.${DEV_DOMAIN}`,
      CireHost: `host.cire.${DEV_DOMAIN}`,
      CireVendor: `vendor.cire.${DEV_DOMAIN}`,
      CireLanding: `cire.${DEV_DOMAIN}`,
    });

    const env = resources.CireApi?.Props.env ?? {};
    expect({
      OSN_ENV: env.OSN_ENV,
      WEB_ORIGIN: env.WEB_ORIGIN,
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
      // Guest site, organiser portal, vendor portal: cire-api reads the entries by position.
      WEB_ORIGIN: [
        `https://invite.cire.${DEV_DOMAIN}`,
        `https://host.cire.${DEV_DOMAIN}`,
        `https://vendor.cire.${DEV_DOMAIN}`,
      ].join(","),
      OSN_JWKS_URL: `https://id.musubi.${DEV_DOMAIN}/.well-known/jwks.json`,
      OSN_ISSUER_URL: `https://id.musubi.${DEV_DOMAIN}`,
      OSN_AUDIENCE: "osn-access",
      CIRE_API_ORIGIN: `https://api.cire.${DEV_DOMAIN}`,
      CIRE_OIDC_CLIENT_ID: "cid_cire",
      GROWTHBOOK_API_HOST: "https://cdn.growthbook.io",
      CIRE_R2_RECONCILE_DISABLED: "false",
      OSN_API_URL: `https://id.musubi.${DEV_DOMAIN}`,
    });
    // Each storage binding is the resource this stack declares, so cire-api
    // reaches the dev database and dev buckets and nothing else.
    expect(env.DB).toBe(resources.CireDb);
    expect(env.ASSETS).toBe(resources.CireAssets);
    expect(env.SHEETS).toBe(resources.CireSheets);
    // The buckets cire-api's reconcile alerts name on dev are the ones the stack creates.
    expect({
      sheets: resources.CireSheets?.Props.name,
      assets: resources.CireAssets?.Props.name,
    }).toEqual({
      sheets: await reconcileBucketName("sheets"),
      assets: await reconcileBucketName("assets"),
    });
    expect(resources.CireInvites?.Props.env).toEqual({});

    // An investigation stage derives every name and host from its own name
    // and keeps the dev posture.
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
      CireHost: "cire-host-probe",
      CireVendor: "cire-vendor-probe",
      CireLanding: "cire-landing-probe",
      CireDb: "cire-db-probe",
      CireAssets: "cire-assets-probe",
      CireSheets: "cire-sheets-probe",
      CireDeletionRecords: "cire-deletion-records-probe",
    });
    expect(investigation.CireApi?.Props.domain).toBe(`api.cire.probe.${DEV_DOMAIN}`);
    expect(investigation.CireApi?.Props.env?.OSN_ENV).toBe("dev");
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
    // cire/invites's Astro config sets no output directory or server entry,
    // so Astro's defaults name the files its build writes.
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

    // The stack stages what the Astro build writes, and uploads the staged copy.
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
      // A prebuilt Worker takes no bundler options; its rules upload the
      // staged source maps beside its modules.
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

    // The organiser portal, vendor portal and marketing site are static
    // output, and a `_redirects` they build applies. The two portals route in
    // the browser, so an unknown path serves the portal's page, as their Pages
    // projects do; the marketing site answers it 404.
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

  test("K5: every resource the dev stage keeps is retained on destroy and replacement", () => {
    const resources = resourcesOf(dev);
    expect(
      Object.values(resources).map((resource) => [resource.LogicalId, resource.RemovalPolicy]),
    ).toEqual(Object.keys(resources).map((logicalId) => [logicalId, "retain"]));
  });

  test("K6: the dev buckets take production's settings; cire-db-dev takes production's read replication in oc, migrated from the long-lived chain; an investigation stage from the baseline", async () => {
    const resources = resourcesOf(dev);
    // Production's cire-assets and cire-sheets: Standard, default
    // jurisdiction, ENAM, no CORS, no custom domains, r2.dev off, and one
    // rule aborting incomplete multipart uploads after 7 days.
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
    // Dev's database recorded the long-lived chain by name and hash: it is
    // handed that chain as written, then each migration after the baseline;
    // no archived name and no freeze, which are production's.
    const longLived = listMigrations(join(repoRoot, LONG_LIVED));
    const after = listMigrations(join(repoRoot, "cire/db/migrations")).slice(1);
    expect(readdirSync(migrations).toSorted()).toEqual([...longLived, ...after].toSorted());
    expectBytes(migrations, LONG_LIVED, longLived);
    expectBytes(migrations, "cire/db/migrations", after);
    expect(cireDbMigrations("dev")).toEqual(CIRE_DB_LONG_LIVED_MIGRATIONS);
    // What dev held before the squash, its live directory then, is all still
    // there, byte for byte: the squash hands dev nothing new.
    expectKept({ source: `../db/migrations-archive/long-lived` }, CIRE_DB_LONG_LIVED_MIGRATIONS);

    // An investigation stage's new database is built from the baseline.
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
    // Unset, as the evaluation above ran.
    expect(resourcesOf(dev).CireDb?.Props.importFiles).toEqual([DEV_SEED]);
    expect(existsSync(ownerSeat)).toBe(false);

    // An unset GitHub variable reaches the step as an empty string.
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

  test.each(refusedTargets(["cire-api", "cire-invites"], "declared"))(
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
      [...WORKERS, ...STORAGE].toSorted(),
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
    // Every origin counts: output lacking any one is refused, naming its site.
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
const PRODUCTION_APIS = ["CireApi", "CireInvites"];
const PRODUCTION_STORAGE = ["CireDb", "CireAssets", "CireSheets", "CireDeletionRecords"];

/** Each declared Worker's custom domain, by logical id. */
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

  test("KP1: declares cire-api, the guest site, the database, the buckets and the worker sites under today's production names, every one retained, and nothing the guard does not know", () => {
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
      CireDb: ["Cloudflare.D1Database", "cire-db", "retain"],
      CireAssets: ["Cloudflare.R2.Bucket", "cire-assets", "retain"],
      CireSheets: ["Cloudflare.R2.Bucket", "cire-sheets", "retain"],
      CireDeletionRecords: ["Cloudflare.R2.Bucket", "cire-deletion-records", "retain"],
      CireHost: ["Cloudflare.Worker", "cire-host", "retain"],
      CireVendor: ["Cloudflare.Worker", "cire-vendor", "retain"],
      CireLanding: ["Cloudflare.Worker", "cire-landing", "retain"],
    });
    // The plan guard knows each one by its kind.
    expect(PRODUCTION_RESOURCE_KINDS).toEqual({
      CireApi: "api-worker",
      CireInvites: "api-worker",
      CireDb: "d1",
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
    expect(API_LOGICAL_IDS).toEqual({ cire_api: "CireApi", cire_invites: "CireInvites" });
  });

  test("KA1: the API Workers are declared to be adopted; the storage and the sites need no adopt policy", () => {
    const adopt = Object.fromEntries(
      Object.entries(resourcesOf(production)).map(([id, resource]) => [id, resource.Adopt]),
    );
    expect(adopt).toEqual({
      CireApi: true,
      CireInvites: true,
      CireDb: undefined,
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
    // The long-lived chain as written, each migration after the baseline, a
    // refusing placeholder under every name of the original chain the
    // long-lived chain lacks (production's ledger holds them all), and the
    // freeze.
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
    // What production held before the squash, whose live directory was the
    // long-lived chain, is all still there, byte for byte.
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
    // cire-api's enquiry emails link the organiser portal at
    // `/vendors/enquiries/<id>`, a path no file answers.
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

  test("KP3: reads no Worker secret, seed value or DEV_DOMAIN, and writes only the guest site's staged server output and the database's migrations", async () => {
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
    expect(readdirSync(join(production.generatedDir, "migrations"))).toEqual(["cire-db"]);
    // An env holding every cire secret, both tiers', and the dev domain declares the same, and uploads none of them.
    const withSecrets = await evaluateCire({
      stage: "production",
      env: {
        ...stackEnv(),
        ...Object.fromEntries(
          ["cire-api", "cire-invites"].flatMap((worker) =>
            tierSecretNames(worker as "cire-api" | "cire-invites").map((name) => [
              name,
              `placeholder-${name}`,
            ]),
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
    // Each site's build is checked for the production origins it bakes in.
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
    // The guest site's production build is checked for what production-release.yml bakes in.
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
    // An off site's build is neither required nor checked.
    expect(
      cireProductionSites({
        modes: { ...PRODUCTION_SITE_MODES, cire_host: "off" },
        holds: [],
        hosts: stageHosts(DEV_DOMAIN, "dev"),
      }).prebuilt.map((site) => site.site),
    ).toEqual(["@cire/vendor", "@cire/landing"]);
  });

  test("KP8: production bundles cire-api from the entry dev bundles, and serves the guest site's assets as dev does", () => {
    const prod = resourcesOf(production);
    const devs = resourcesOf(dev);
    const upload = (id: string, resources: typeof prod) => ({
      main: resources[id]?.Props.main,
      build: resources[id]?.Props.build,
      rules: resources[id]?.Props.rules,
    });
    expect(upload("CireApi", prod)).toEqual(upload("CireApi", devs));
    expect(prod.CireApi?.Props.build).toBeDefined();
    // The directory differs by tier (each stages its own build); the routing does not.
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
      // Every declared name, and besides them only those the provider adds.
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
    expect(Object.keys(PRODUCTION_ADOPTED.databases)).toEqual(["CireDb"]);
    // The live read counts the ledger against the files the stack hands Alchemy.
    expect(PRODUCTION_ADOPTED.databases.CireDb?.migrations).toEqual(CIRE_DB_PRODUCTION_MIGRATIONS);
    expect(
      migrationFiles(CIRE_DB_PRODUCTION_MIGRATIONS)
        .map((file) => file.name)
        .toSorted(),
    ).toEqual(readdirSync(join(production.generatedDir, "migrations", "cire-db")).toSorted());
    // The stack job's migrate step deploys this database alone.
    expect(
      (
        JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
          readonly scripts: Readonly<Record<string, string>>;
        }
      ).scripts["migrate:production"],
    ).toBe(
      "CI=true DO_NOT_TRACK=1 bun alchemy deploy --stage production --yes --force --include CireDb",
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

  // Where cire-api records each erasure request it accepts, outside cire-db.
  // It holds the ids of people who asked to be erased: private, bound to
  // cire-api alone, and each record deleted 31 days after it is written.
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

  // cire-api keeps two kinds of object there: the records (`records/`,
  // shared/db-utils/src/deletion-records.ts) and the marker that a wedding's
  // remaining owners were told an erasure took their payout account's holder
  // (`owner-notices/`, cire/api/src/lib/owner-notice-markers.ts). Both hold an
  // erased person's ids, so a rule narrowed to one prefix must not leave the
  // other kept for ever.
  test("KD2: every prefix cire-api writes there is deleted within 31 days", async () => {
    // Loaded when the test runs, as `reconcileBucketName` is, so a renamed
    // prefix is the one checked.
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
  /** cire-api's service bindings as the stack lowers them. */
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

  // The musubi stack deploys the billing Worker on dev and on every
  // investigation stage; cire-api reaches its BillingService entrypoint by
  // the Worker's logical id there, and the cire stack declares no billing
  // Worker of its own.
  test("KB1: on dev and an investigation stage, BILLING is a service binding to BillingService on the musubi stack's BillingApi, with the routes on, the gate off and INR hidden", async () => {
    const investigation = await evaluateCire({ stage: "probe", env: stackEnv() });
    for (const [evaluation, stage, billingName] of [
      [dev, "dev", "billing-api-dev"],
      [investigation, "probe", "billing-api-probe"],
    ] as const) {
      expect(Object.keys(resourcesOf(evaluation))).not.toContain(BILLING_SERVICE.worker);
      const [binding, ...others] = serviceBindings(evaluation);
      expect(others).toEqual([]);
      expect(binding).toMatchObject({
        type: "service",
        name: "BILLING",
        entrypoint: "BillingService",
      });

      // What the musubi stack's deploy of BillingApi leaves in state.
      const state: Record<string, Record<string, Record<string, ResourceState>>> = {
        musubi: {
          [stage]: {
            BillingApi: { attr: { workerName: billingName } } as unknown as ResourceState,
          },
        },
      };
      const service = await Effect.runPromise(
        Output.evaluate(binding?.service, {}).pipe(
          Effect.provideService(State, InMemoryService(state)),
          Effect.provideService(Alchemy.Stage, stage),
        ),
      );
      expect(service).toBe(billingName);

      const env = resourcesOf(evaluation).CireApi?.Props.env ?? {};
      expect(Object.fromEntries(BILLING_FLAGS.map((flag) => [flag, env[flag]]))).toEqual({
        VENDOR_BILLING_CHECKOUT_ENABLED: "true",
        VENDOR_BILLING_ENFORCED: "false",
        VENDOR_BILLING_INR_ENABLED: "false",
      });
    }
  });

  // The billing Worker does not run on production, so a binding there would
  // fail the plan; until it does, production cire-api has neither the
  // binding nor a flag that could turn the routes or the gate on.
  test("KB2: production cire-api has no service binding and none of the billing flags", async () => {
    const production = await evaluateCire({ stage: "production", env: productionEnv() });
    expect(serviceBindings(production)).toEqual([]);
    const env = resourcesOf(production).CireApi?.Props.env ?? {};
    expect(Object.keys(env)).not.toContain("BILLING");
    for (const flag of BILLING_FLAGS) expect(Object.keys(env)).not.toContain(flag);
  });
});

describe("the test cache", () => {
  // turbo replays this package's tests from its cache unless an input changed,
  // so every migrations directory a stage's database is handed from is one.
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
