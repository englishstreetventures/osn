import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BILLING_SERVICE,
  FREEZE_MIGRATION,
  migrationFiles,
  origin,
  PRODUCTION_SITE_MODES,
  SeedValueError,
  SiteBuildError,
  STACK_STEP_SECRETS,
  stageHosts,
  tierSecrets,
} from "@shared/infra";
import { Redacted } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { SURFACES, type SurfaceKey } from "../../../scripts/deploy-surfaces";
import { listMigrations } from "../../../scripts/migration-files";
import { devTarget, productionTarget } from "../../../scripts/smoke-check";
import { refusedTargets } from "../../../shared/infra/tests/support/refused-targets";
import {
  API_LOGICAL_IDS,
  BILLING_DB_MIGRATIONS,
  OSN_DB_PRODUCTION_MIGRATIONS,
  PRODUCTION_ADOPTED,
  PRODUCTION_DOMAINS,
  PRODUCTION_RESOURCE_KINDS,
  SITE_LOGICAL_IDS,
} from "../src/declaration";
import { osnSeedSql } from "../src/seeds";
import {
  ARC_KEY_ID,
  DEV_DOMAIN,
  evaluateMusubi,
  failureOf,
  generateArcPublicJwk,
  OIDC_CLIENT_SECRET_SHA256,
  productionEnv,
  removeEvaluations,
  resourcesOf,
  SITE_DIRECTORIES,
  stackEnv,
  type Evaluation,
  type SiteFixtures,
} from "./evaluate";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const packageDir = fileURLToPath(new URL("../", import.meta.url));

/**
 * Each dev surface of the musubi stack and the logical id of the Worker it
 * deploys: the smoke check's snapshot, compare and rollback act on that
 * surface's dev target.
 */
const SURFACE_WORKERS = [
  ["osn_api", "OsnApi"],
  ["billing_api", "BillingApi"],
  ["osn_social", "MusubiSocial"],
  ["musubi_landing", "MusubiLanding"],
] as const satisfies readonly (readonly [SurfaceKey, string])[];

/**
 * The origins each musubi site's dev build bakes in, under `musubi/`: found by
 * building each with deploy.yml's dev values for example.test and searching
 * its output. musubi social holds osn-api's (VITE_OSN_ISSUER_URL); musubi
 * landing holds the app's (PUBLIC_APP_URL) and its own (SITE).
 */
const SITE_ORIGINS = [
  {
    site: "@musubi/social",
    directory: "social/dist",
    origins: [`https://id.musubi.${DEV_DOMAIN}`],
  },
  {
    site: "@musubi/landing",
    directory: "landing/dist",
    origins: [`https://musubi.${DEV_DOMAIN}`, `https://www.musubi.${DEV_DOMAIN}`],
  },
] as const;

const fixtures = (
  edit: (entry: (typeof SITE_ORIGINS)[number]) => readonly string[] = (entry) => entry.origins,
): SiteFixtures => Object.fromEntries(SITE_ORIGINS.map((entry) => [entry.directory, edit(entry)]));

let arcPublicJwk = "";
let dev: Evaluation;

beforeAll(async () => {
  arcPublicJwk = await generateArcPublicJwk();
  dev = await evaluateMusubi({ stage: "dev", env: stackEnv(arcPublicJwk) });
});

afterAll(removeEvaluations);

describe("the musubi stack, evaluated offline", () => {
  test("K1: each Worker and database takes today's dev name, and each Worker its host under DEV_DOMAIN", async () => {
    const resources = resourcesOf(dev);
    expect(dev.fetches).toEqual([]);
    // Logical ids key the state rows, so they never change once deployed.
    expect(Object.keys(resources).toSorted()).toEqual(
      [
        "BillingApi",
        "BillingDb",
        "MusubiLanding",
        "MusubiSocial",
        "OsnApi",
        "OsnDb",
        "OsnDeletionRecords",
      ].toSorted(),
    );
    expect(resources.OsnApi?.Props.name).toBe("osn-api-dev");
    expect(resources.BillingApi?.Props.name).toBe("billing-api-dev");
    expect(resources.BillingDb?.Props.name).toBe("billing-db-dev");
    expect(resources.OsnDb?.Props.name).toBe("osn-db-dev");
    expect(resources.OsnDeletionRecords?.Props.name).toBe("osn-deletion-records-dev");
    expect(resources.MusubiSocial?.Props.name).toBe("osn-social-dev");
    expect(resources.MusubiLanding?.Props.name).toBe("musubi-landing-dev");

    expect(resources.OsnApi?.Props.domain).toBe(`id.musubi.${DEV_DOMAIN}`);
    expect(resources.BillingApi?.Props.domain).toBe(`billing.musubi.${DEV_DOMAIN}`);
    expect(resources.MusubiSocial?.Props.domain).toBe(`musubi.${DEV_DOMAIN}`);
    expect(resources.MusubiLanding?.Props.domain).toBe(`www.musubi.${DEV_DOMAIN}`);

    const env = resources.OsnApi?.Props.env ?? {};
    expect({
      OSN_ENV: env.OSN_ENV,
      OSN_RP_ID: env.OSN_RP_ID,
      OSN_RP_NAME: env.OSN_RP_NAME,
      OSN_ORIGIN: env.OSN_ORIGIN,
      OSN_ISSUER_URL: env.OSN_ISSUER_URL,
      OSN_CORS_ORIGIN: env.OSN_CORS_ORIGIN,
      DEV_LOGIN_RETURN_ORIGINS: env.DEV_LOGIN_RETURN_ORIGINS,
      OSN_AUTHORIZE_UI_URL: env.OSN_AUTHORIZE_UI_URL,
      OSN_COOKIE_DOMAIN: env.OSN_COOKIE_DOMAIN,
      OSN_EMAIL_FROM: env.OSN_EMAIL_FROM,
      OSN_EMAIL_VERIFICATION_API: env.OSN_EMAIL_VERIFICATION_API,
    }).toEqual({
      OSN_ENV: "dev",
      OSN_RP_ID: `musubi.${DEV_DOMAIN}`,
      OSN_RP_NAME: "Musubi (dev)",
      OSN_ORIGIN: `https://musubi.${DEV_DOMAIN}`,
      OSN_ISSUER_URL: `https://id.musubi.${DEV_DOMAIN}`,
      OSN_CORS_ORIGIN: `https://musubi.${DEV_DOMAIN}`,
      DEV_LOGIN_RETURN_ORIGINS: [
        `https://musubi.${DEV_DOMAIN}`,
        `https://host.cire.${DEV_DOMAIN}`,
        `https://vendor.cire.${DEV_DOMAIN}`,
        `https://invite.cire.${DEV_DOMAIN}`,
      ].join(","),
      OSN_AUTHORIZE_UI_URL: `https://musubi.${DEV_DOMAIN}/authorize`,
      OSN_COOKIE_DOMAIN: `musubi.${DEV_DOMAIN}`,
      OSN_EMAIL_FROM: "Musubi (dev) <dev@musubi.social>",
      OSN_EMAIL_VERIFICATION_API: "true",
    });

    // An investigation stage derives every name and host from its own name
    // and keeps the dev posture, except the Email Verification API trial,
    // which only dev and production have.
    const investigation = resourcesOf(
      await evaluateMusubi({ stage: "probe", env: stackEnv(arcPublicJwk) }),
    );
    expect(investigation.OsnApi?.Props.name).toBe("osn-api-probe");
    expect(investigation.OsnDb?.Props.name).toBe("osn-db-probe");
    expect(investigation.MusubiSocial?.Props.name).toBe("osn-social-probe");
    expect(investigation.MusubiLanding?.Props.name).toBe("musubi-landing-probe");
    expect(investigation.OsnApi?.Props.domain).toBe(`id.musubi.probe.${DEV_DOMAIN}`);
    expect(investigation.BillingApi?.Props.name).toBe("billing-api-probe");
    expect(investigation.BillingDb?.Props.name).toBe("billing-db-probe");
    expect(investigation.BillingApi?.Props.domain).toBe(`billing.musubi.probe.${DEV_DOMAIN}`);
    expect(investigation.OsnApi?.Props.env?.OSN_ENV).toBe("dev");
    expect(investigation.OsnApi?.Props.env?.OSN_RP_NAME).toBe("Musubi (probe)");
    expect(investigation.OsnApi?.Props.env).not.toHaveProperty("OSN_EMAIL_VERIFICATION_API");
  });

  test("RQ1: osn-api redacts query strings from its logs and traces, since dev sign-in takes its secret in one", () => {
    expect(resourcesOf(dev).OsnApi?.Props.observability?.redactQueryString).toBe(true);
  });

  test("K11: no Worker serves a workers.dev host or version preview URLs, each a public host outside Access", async () => {
    const investigation = await evaluateMusubi({ stage: "probe", env: stackEnv(arcPublicJwk) });
    for (const evaluation of [dev, investigation]) {
      const workers = Object.values(resourcesOf(evaluation)).filter(
        (resource) => resource.Type === "Cloudflare.Worker",
      );
      expect(workers.map((worker) => worker.LogicalId).toSorted()).toEqual([
        "BillingApi",
        "MusubiLanding",
        "MusubiSocial",
        "OsnApi",
      ]);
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
      SURFACES.filter((surface) => surface.stack === "musubi")
        .map((surface) => surface.key)
        .toSorted(),
    ).toEqual(SURFACE_WORKERS.map(([key]) => key).toSorted());
    expect(SURFACE_WORKERS.map(([key]) => [key, devTarget(key)?.worker])).toEqual(
      SURFACE_WORKERS.map(([key, logicalId]) => [key, resources[logicalId]?.Props.name]),
    );
  });

  test("K5: every resource the dev stage keeps is retained on destroy and replacement", () => {
    const resources = resourcesOf(dev);
    expect(
      Object.values(resources).map((resource) => [resource.LogicalId, resource.RemovalPolicy]),
    ).toEqual(Object.keys(resources).map((logicalId) => [logicalId, "retain"]));
  });

  test("K6: osn-db-dev takes production's read replication in oc, migrated from the flattened chain and seeded from the generated file", () => {
    const props = resourcesOf(dev).OsnDb?.Props;
    expect(props?.readReplication).toEqual({ mode: "disabled" });
    expect(props?.jurisdiction).toBe("default");
    expect(props?.primaryLocationHint).toBe("oc");

    const migrations = join(dev.generatedDir, "migrations", "osn-db");
    expect(props?.migrations).toEqual({ dir: migrations, table: "__alchemy_migrations" });
    const chain = listMigrations(join(repoRoot, "osn/db/drizzle")).toSorted();
    expect(readdirSync(migrations).toSorted()).toEqual(chain);

    const seed = join(dev.generatedDir, "seeds", "osn-seed.sql");
    expect(props?.importFiles).toEqual([seed]);
    expect(readFileSync(seed, "utf8")).toBe(
      osnSeedSql({
        cireApiOrigin: origin(stageHosts(DEV_DOMAIN, "dev").cireApi),
        cireOrganiserOrigin: origin(stageHosts(DEV_DOMAIN, "dev").cireHost),
        clientSecretSha256: OIDC_CLIENT_SECRET_SHA256,
        arcKeyId: ARC_KEY_ID,
        arcPublicJwk,
      }),
    );
  });

  test("KB1: the billing Worker keeps checkout off, sends buyers back to the vendor portal alone, holds its two Stripe secrets, and runs its cron every 15 minutes", () => {
    const props = resourcesOf(dev).BillingApi?.Props;
    const env = props?.env ?? {};
    expect({
      OSN_ENV: env.OSN_ENV,
      BILLING_CHECKOUT_ENABLED: env.BILLING_CHECKOUT_ENABLED,
      BILLING_RETURN_ORIGINS: env.BILLING_RETURN_ORIGINS,
    }).toEqual({
      OSN_ENV: "dev",
      BILLING_CHECKOUT_ENABLED: "false",
      BILLING_RETURN_ORIGINS: `https://vendor.cire.${DEV_DOMAIN}`,
    });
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
    expect(props?.main).toBe("../billing-api/src/entry.ts");
    expect(props?.crons).toEqual(["*/15 * * * *"]);
  });

  test("KB2: billing-db-dev is the billing Worker's alone, bound as DB, and migrated from the billing Worker's chain", () => {
    const resources = resourcesOf(dev);
    const db = resources.BillingDb;
    const boundTo = Object.entries(resources).flatMap(([id, resource]) =>
      Object.entries(resource.Props.env ?? {}).flatMap(([binding, value]) =>
        value === db ? [`${id}.${binding}`] : [],
      ),
    );
    expect(boundTo).toEqual(["BillingApi.DB"]);
    expect(db?.Props.readReplication).toEqual({ mode: "disabled" });
    expect(db?.Props.primaryLocationHint).toBe("oc");
    // Nothing seeded: a database with no import files declares none.
    expect(db?.Props.importFiles).toBeUndefined();
    const migrations = join(dev.generatedDir, "migrations", "billing-db");
    expect(db?.Props.migrations).toEqual({ dir: migrations, table: "__alchemy_migrations" });
    expect(readdirSync(migrations).toSorted()).toEqual(
      listMigrations(join(repoRoot, "musubi/billing-api/migrations")).toSorted(),
    );
  });

  test("S3: the stack seeds from the cire_seed step's values and holds no cire secret; a value missing, blank or padded refuses the run, naming it, and writes nothing", async () => {
    // The job hands the three cire secrets to the cire_seed step alone; the
    // evaluations above ran with none of them in the environment.
    const cireSecrets = STACK_STEP_SECRETS.musubi.map((secret) => secret.name);
    expect(cireSecrets.toSorted()).toEqual(
      ["CIRE_API_ARC_KEY_ID", "CIRE_API_ARC_PRIVATE_KEY", "CIRE_OIDC_CLIENT_SECRET"].toSorted(),
    );
    expect(STACK_STEP_SECRETS.musubi.filter((secret) => secret.step === "deploy")).toEqual([]);
    const env = stackEnv(arcPublicJwk);
    expect(
      ["CIRE_API_ARC_PRIVATE_KEY", "CIRE_OIDC_CLIENT_SECRET"].filter((name) =>
        Object.hasOwn(env, name),
      ),
    ).toEqual([]);

    for (const name of [
      "CIRE_API_ARC_KEY_ID",
      "CIRE_API_ARC_PUBLIC_JWK",
      "CIRE_OIDC_CLIENT_SECRET_SHA256",
    ]) {
      for (const value of [undefined, "", "   ", ` ${name}-padded `]) {
        const refused = await evaluateMusubi({ stage: "dev", env: { ...env, [name]: value } });
        const failure = failureOf(refused);
        expect(failure).toBeInstanceOf(SeedValueError);
        expect(failure).toMatchObject({ variable: name });
        // The message names the variable, never its value.
        expect(String((failure as SeedValueError).message)).not.toContain(`${name}-padded`);
        expect(existsSync(refused.generatedDir)).toBe(false);
      }
    }
  });

  test.each(refusedTargets(["osn-api", "billing-api"], "declared"))(
    "K12: $name refuses the run before it writes or calls anything",
    async (target) => {
      const refused = await evaluateMusubi({
        stage: target.stage,
        env: target.edit(stackEnv(arcPublicJwk)),
        workingDirFiles: target.workingDirFiles,
      });
      expect(failureOf(refused)).toMatchObject({ _tag: target.refusal, ...target.fields(refused) });
      expect(existsSync(refused.generatedDir)).toBe(false);
      expect(refused.fetches).toEqual([]);
    },
  );

  test("SB9: site output holding exactly the origins each dev build bakes in is accepted", async () => {
    const accepted = await evaluateMusubi({
      stage: "dev",
      env: stackEnv(arcPublicJwk),
      sites: fixtures(),
    });
    expect(Object.keys(resourcesOf(accepted))).toContain("MusubiSocial");
    expect(accepted.fetches).toEqual([]);
  });

  test("SB9: site output built for other hosts, or none, refuses the run before it writes or calls anything", async () => {
    const otherHosts = fixtures((entry) =>
      entry.origins.map((value) => value.replace(DEV_DOMAIN, "other.test")),
    );
    for (const sites of [otherHosts, {}]) {
      const refused = await evaluateMusubi({ stage: "dev", env: stackEnv(arcPublicJwk), sites });
      expect(failureOf(refused)).toBeInstanceOf(SiteBuildError);
      expect(failureOf(refused)).toMatchObject({
        site: "@musubi/social",
        missing: [`https://id.musubi.${DEV_DOMAIN}`],
      });
      expect(existsSync(refused.generatedDir)).toBe(false);
      expect(refused.fetches).toEqual([]);
    }
    // Every origin counts: output lacking any one is refused, naming its site.
    for (const entry of SITE_ORIGINS) {
      for (const lacking of entry.origins) {
        const refused = await evaluateMusubi({
          stage: "dev",
          env: stackEnv(arcPublicJwk),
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

/** Each declared Worker's custom domain, by logical id. */
const domainsOf = (evaluation: Evaluation): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(resourcesOf(evaluation))
      .filter(([, resource]) => resource.Type === "Cloudflare.Worker")
      .map(([id, resource]) => [id, resource.Props.domain]),
  );

describe("the musubi stack on production", () => {
  let production: Evaluation;

  beforeAll(async () => {
    production = await evaluateMusubi({ stage: "production", env: productionEnv() });
  });

  test("KP1: declares osn-api, the billing Worker, their databases, musubi social and musubi landing under today's production names, every one retained", () => {
    const resources = resourcesOf(production);
    expect(production.fetches).toEqual([]);
    expect(
      Object.fromEntries(
        Object.entries(resources).map(([logicalId, resource]) => [
          logicalId,
          [resource.Type, resource.Props.name, resource.RemovalPolicy, resource.Adopt],
        ]),
      ),
    ).toEqual({
      OsnApi: ["Cloudflare.Worker", "osn-api-production", "retain", true],
      OsnDb: ["Cloudflare.D1Database", "osn-db-prod", "retain", undefined],
      OsnDeletionRecords: ["Cloudflare.R2.Bucket", "osn-deletion-records", "retain", undefined],
      BillingApi: ["Cloudflare.Worker", "billing-api-production", "retain", true],
      BillingDb: ["Cloudflare.D1Database", "billing-db-prod", "retain", undefined],
      MusubiSocial: ["Cloudflare.Worker", "osn-social", "retain", undefined],
      MusubiLanding: ["Cloudflare.Worker", "musubi-landing", "retain", undefined],
    });
    expect(PRODUCTION_RESOURCE_KINDS).toEqual({
      OsnApi: "api-worker",
      OsnDb: "d1",
      OsnDeletionRecords: "r2",
      BillingApi: "api-worker",
      BillingDb: "d1",
      MusubiSocial: "custom-domain",
      MusubiLanding: "custom-domain",
    });
    expect(SITE_LOGICAL_IDS).toEqual({
      osn_social: "MusubiSocial",
      musubi_landing: "MusubiLanding",
    });
    expect(API_LOGICAL_IDS).toEqual({ osn_api: "OsnApi", billing_api: "BillingApi" });
  });

  test("KA2: osn-db-prod is declared as production holds it, migrated by Alchemy from osn/db's chain and the freeze: nothing imported, no location hint", () => {
    const migrations = join(production.generatedDir, "migrations", "osn-db");
    expect(resourcesOf(production).OsnDb?.Props).toEqual({
      name: "osn-db-prod",
      readReplication: { mode: "disabled" },
      jurisdiction: "default",
      migrations: { dir: migrations, table: "__alchemy_migrations" },
    });
    const chain = listMigrations(join(repoRoot, "osn/db/drizzle"));
    expect(readdirSync(migrations).toSorted()).toEqual(
      [...chain, FREEZE_MIGRATION.name].toSorted(),
    );
    for (const name of chain) {
      expect(readFileSync(join(migrations, name), "utf8")).toBe(
        readFileSync(join(repoRoot, "osn/db/drizzle", name), "utf8"),
      );
    }
  });

  test("KP2: every Worker serves its production host, with the dev site settings; no workers.dev or preview URL", async () => {
    const resources = resourcesOf(production);
    expect(domainsOf(production)).toEqual({
      OsnApi: "id.musubi.social",
      BillingApi: "billing.musubi.social",
      MusubiSocial: "musubi.social",
      MusubiLanding: "www.musubi.social",
    });
    // musubi social's deep links take the single-page fallback, with the
    // built `_redirects` (for Pages) emptied; musubi landing 404s.
    expect(resources.MusubiSocial?.Props.assets).toEqual({
      directory: "../social/dist",
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "single-page-application",
      redirects: "",
    });
    expect(resources.MusubiLanding?.Props.assets).toEqual({
      directory: "../landing/dist",
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "none",
    });
    for (const id of ["OsnApi", "BillingApi", "MusubiSocial", "MusubiLanding"]) {
      expect({ [id]: resources[id]?.Props.workersDev }).toEqual({
        [id]: { enabled: false, previewsEnabled: false },
      });
      expect({ [id]: resources[id]?.Props.observability?.redactQueryString }).toEqual({
        [id]: true,
      });
    }
    // An off site is not declared.
    const off = await evaluateMusubi({
      stage: "production",
      env: productionEnv(),
      modes: { ...PRODUCTION_SITE_MODES, musubi_landing: "off" },
    });
    expect(domainsOf(off)).toEqual({
      OsnApi: "id.musubi.social",
      BillingApi: "billing.musubi.social",
      MusubiSocial: "musubi.social",
    });
  });

  test("H6: a held site keeps its Worker and the build, with no custom domain; every other Worker keeps its host", async () => {
    const held = await evaluateMusubi({
      stage: "production",
      env: productionEnv(),
      holds: [
        {
          site: "osn_social",
          host: "musubi.social",
          reason: "Serves nothing until the passkey fix ships.",
        },
      ],
    });
    expect(domainsOf(held)).toEqual({
      OsnApi: "id.musubi.social",
      BillingApi: "billing.musubi.social",
      MusubiSocial: null,
      MusubiLanding: "www.musubi.social",
    });
    expect(resourcesOf(held).MusubiSocial?.Props).toMatchObject({
      name: "osn-social",
      assets: { directory: "../social/dist" },
      workersDev: { enabled: false, previewsEnabled: false },
    });
  });

  test("H7: the domains the plan guard reads are the ones the stack declares with no holds passed, as the deploy runs it", async () => {
    const live = await evaluateMusubi({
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

  test("KP7: osn-api sends account email as Musubi from musubi.social, never from a cire address", () => {
    expect(resourcesOf(production).OsnApi?.Props.env?.OSN_EMAIL_FROM).toBe(
      "Musubi <hello@musubi.social>",
    );
  });

  test("KP3: reads no osn-api or billing secret, cire seed value or DEV_DOMAIN, uploads no secret, and writes only osn-db-prod's and billing-db-prod's migrations", async () => {
    expect(Object.keys(productionEnv()).toSorted()).toEqual([
      "CLOUDFLARE_ACCOUNT_ID",
      "CLOUDFLARE_API_TOKEN",
      "OSN_DEPLOY_TIER",
    ]);
    expect(readdirSync(production.generatedDir)).toEqual(["migrations"]);
    expect(readdirSync(join(production.generatedDir, "migrations")).toSorted()).toEqual([
      "billing-db",
      "osn-db",
    ]);
    // Every osn-api and billing secret name of both tiers set in the env changes nothing.
    const names = (["osn-api", "billing-api"] as const).flatMap((worker) =>
      (["dev", "production"] as const).flatMap((tier) => {
        const row = tierSecrets(worker, tier);
        return row.secrets.concat(row.optional, row.forbidden);
      }),
    );
    const withSecrets = await evaluateMusubi({
      stage: "production",
      env: {
        ...stackEnv(arcPublicJwk),
        ...Object.fromEntries(names.map((name) => [name, `placeholder-${name}`])),
        ...productionEnv(),
      },
    });
    for (const id of ["OsnApi", "BillingApi"]) {
      const env = resourcesOf(withSecrets)[id]?.Props.env ?? {};
      expect({ [id]: Object.values(env).some((value) => Redacted.isRedacted(value)) }).toEqual({
        [id]: false,
      });
      expect(Object.keys(env).toSorted()).toEqual(
        Object.keys(resourcesOf(production)[id]?.Props.env ?? {}).toSorted(),
      );
    }
    expect(readdirSync(withSecrets.generatedDir)).toEqual(["migrations"]);
  });

  test("KP5: site output built for dev hosts refuses the run, naming the production origins each build must hold", async () => {
    const devBuilt = Object.fromEntries(
      SITE_DIRECTORIES.map((directory) => [
        directory,
        Object.values(stageHosts(DEV_DOMAIN, "dev")).map(origin),
      ]),
    );
    const refused = await evaluateMusubi({
      stage: "production",
      env: productionEnv(),
      sites: devBuilt,
    });
    expect(failureOf(refused)).toBeInstanceOf(SiteBuildError);
    expect(failureOf(refused)).toMatchObject({
      site: "@musubi/social",
      missing: ["https://id.musubi.social"],
    });
    const landingOnly = await evaluateMusubi({
      stage: "production",
      env: productionEnv(),
      sites: { ...devBuilt, "social/dist": ["https://id.musubi.social"] },
    });
    expect(failureOf(landingOnly)).toMatchObject({
      site: "@musubi/landing",
      missing: ["https://musubi.social", "https://www.musubi.social"],
    });
    expect(refused.fetches).toEqual([]);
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
    const props = resourcesOf(production).OsnApi?.Props;
    const adopted = PRODUCTION_ADOPTED.workers.OsnApi;
    expect({ name: props?.name, crons: props?.crons }).toEqual({
      name: adopted?.name,
      crons: adopted?.crons,
    });
    // Every declared name, and besides them only those the provider adds.
    const declaredNames = Object.keys(props?.env ?? {}).toSorted();
    expect(adopted?.envNames.filter((name) => declaredNames.includes(name))).toEqual(declaredNames);
    expect(
      adopted?.envNames.filter(
        (name) => !declaredNames.includes(name) && !/^(ALCHEMY_[A-Z_]+|ASSETS)$/.test(name),
      ),
    ).toEqual([]);
    expect(adopted?.envNames).toContain("ALCHEMY_STAGE");
    expect(adopted?.durableObjects).toEqual({ COORDINATION: "CoordinationStore" });
    expect(PRODUCTION_ADOPTED.databases).toEqual({
      OsnDb: {
        name: "osn-db-prod",
        readReplication: "disabled",
        migrations: OSN_DB_PRODUCTION_MIGRATIONS,
        boundBy: ["OsnApi"],
      },
      BillingDb: {
        name: "billing-db-prod",
        readReplication: "disabled",
        migrations: BILLING_DB_MIGRATIONS,
        boundBy: ["BillingApi"],
      },
    });
    // Each database's boundBy is every adopted Worker the stack binds it to.
    const resources = resourcesOf(production);
    for (const [id, database] of Object.entries(PRODUCTION_ADOPTED.databases)) {
      const binders = Object.entries(resources).flatMap(([worker, resource]) =>
        Object.values(resource.Props.env ?? {}).some((value) => value === resources[id])
          ? [worker]
          : [],
      );
      expect({ id, boundBy: database.boundBy }).toEqual({ id, boundBy: binders });
    }
    // The live read counts the ledger against the files the stack hands Alchemy.
    expect(
      migrationFiles(OSN_DB_PRODUCTION_MIGRATIONS)
        .map((file) => file.name)
        .toSorted(),
    ).toEqual(readdirSync(join(production.generatedDir, "migrations", "osn-db")).toSorted());
    // The stack job's migrate step deploys these databases alone.
    expect(
      (
        JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
          readonly scripts: Readonly<Record<string, string>>;
        }
      ).scripts["migrate:production"],
    ).toBe(
      "CI=true DO_NOT_TRACK=1 bun alchemy deploy --stage production --yes --force --include OsnDb --include BillingDb",
    );
    expect(Object.keys(PRODUCTION_ADOPTED.buckets)).toEqual(["OsnDeletionRecords"]);
    expect(PRODUCTION_ADOPTED.buckets.OsnDeletionRecords?.name).toBe(
      resourcesOf(production).OsnDeletionRecords?.Props.name,
    );
  });

  test("BP1: the production billing Worker keeps checkout off, sends buyers back to cire's production vendor portal alone, uploads no secret, runs its cron every 15 minutes, and keeps native traces off", () => {
    const props = resourcesOf(production).BillingApi?.Props;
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
    // The vars and the database alone: the two Stripe secrets stay on the Worker.
    expect(Object.keys(env).toSorted()).toEqual([
      "BILLING_CHECKOUT_ENABLED",
      "BILLING_RETURN_ORIGINS",
      "DB",
      "OSN_ENV",
    ]);
    expect(props?.main).toBe("../billing-api/src/entry.ts");
    expect(props?.crons).toEqual(["*/15 * * * *"]);
    expect(props?.observability).toMatchObject({
      enabled: true,
      logs: { enabled: true, invocationLogs: true },
      traces: { enabled: false },
      redactQueryString: true,
    });
    // The Worker products bind as BILLING_SERVICE, under the dev logical id.
    expect(API_LOGICAL_IDS.billing_api).toBe(BILLING_SERVICE.worker);
    const adopted = PRODUCTION_ADOPTED.workers.BillingApi;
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

  test("BP2: billing-db-prod is the billing Worker's alone, bound as DB, and migrated by Alchemy from the billing Worker's chain with no freeze: nothing imported, no location hint", () => {
    const resources = resourcesOf(production);
    const db = resources.BillingDb;
    const boundTo = Object.entries(resources).flatMap(([id, resource]) =>
      Object.entries(resource.Props.env ?? {}).flatMap(([binding, value]) =>
        value === db ? [`${id}.${binding}`] : [],
      ),
    );
    expect(boundTo).toEqual(["BillingApi.DB"]);
    const migrations = join(production.generatedDir, "migrations", "billing-db");
    expect(db?.Props).toEqual({
      name: "billing-db-prod",
      readReplication: { mode: "disabled" },
      jurisdiction: "default",
      migrations: { dir: migrations, table: "__alchemy_migrations" },
    });
    const chain = listMigrations(join(repoRoot, "musubi/billing-api/migrations"));
    expect(readdirSync(migrations).toSorted()).toEqual(chain.toSorted());
    expect(
      migrationFiles(BILLING_DB_MIGRATIONS, packageDir)
        .map((file) => file.name)
        .toSorted(),
    ).toEqual(chain.toSorted());
  });

  // Where osn-api records each erasure request it accepts, outside osn-db.
  // It holds the ids of people who asked to be erased: private, bound to
  // osn-api alone, and each record deleted 31 days after it is written.
  test("KD1: the deletion-record bucket is private, expires its records at 31 days, and is bound to osn-api alone as DELETION_RECORDS, on dev and production", () => {
    for (const [evaluation, name] of [
      [dev, "osn-deletion-records-dev"],
      [production, "osn-deletion-records"],
    ] as const) {
      const resources = resourcesOf(evaluation);
      const bucket = resources.OsnDeletionRecords;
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
      expect(boundTo).toEqual(["OsnApi.DELETION_RECORDS"]);
    }
  });
});
