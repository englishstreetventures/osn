import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import {
  apiWorker,
  assertDeployTarget,
  assertProductionScope,
  assertSiteBuiltFor,
  assertStackRetained,
  BILLING_SERVICE,
  flattenMigrations,
  hostsFor,
  origin,
  PRODUCTION_HOST_HOLDS,
  PRODUCTION_SITE_MODES,
  refuseDotEnvFiles,
  requireSecrets,
  requireSeedValue,
  retainedBucket,
  retainedD1,
  siteWorker,
  stackOptions,
  tierOf,
  type HostHold,
  type SiteMode,
  type SiteSurface,
} from "@shared/infra";
import * as Alchemy from "alchemy";
import { Data } from "effect";
import * as Effect from "effect/Effect";

import {
  API_LOGICAL_IDS,
  BILLING_DB_MIGRATIONS,
  musubiDeclaration,
  musubiProductionApis,
  musubiProductionSites,
  OSN_DB_MIGRATIONS,
  OSN_DB_PRODUCTION_MIGRATIONS,
  productionResourceKinds,
  SITE_LOGICAL_IDS,
  type BindingDescription,
} from "./src/declaration";
import { osnSeedSql } from "./src/seeds";

class UnresolvedBindingError extends Data.TaggedError("UnresolvedBindingError")<{
  readonly binding: string;
  readonly message: string;
}> {}

function toBindings(
  described: Readonly<Record<string, BindingDescription>>,
  storage: {
    readonly databases: Readonly<Record<string, Cloudflare.D1.Database>>;
    readonly buckets: Readonly<Record<string, Cloudflare.R2.Bucket>>;
  },
): Cloudflare.WorkerBindingProps {
  return Object.fromEntries(
    Object.entries(described).map(([name, binding]) => {
      switch (binding.kind) {
        case "ratelimit":
          return [
            name,
            Cloudflare.RateLimit(name, {
              namespaceId: binding.namespaceId,
              simple: { limit: binding.limit, period: binding.period },
            }),
          ];
        case "durable-object":
          return [name, Cloudflare.DurableObject(binding.className)];
        case "d1":
        case "r2": {
          const resource = binding.kind === "d1" ? storage.databases[name] : storage.buckets[name];
          if (resource === undefined) {
            throw new UnresolvedBindingError({
              binding: name,
              message: `No ${binding.kind === "d1" ? "database" : "bucket"} is declared for the ${binding.kind} binding ${name}.`,
            });
          }
          return [name, resource];
        }
      }
    }),
  );
}

function writeSeed(path: string, sql: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, sql);
}

const musubiProductionStack = (input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stage: string;
  readonly generatedDir: string;
  readonly workingDir: string;
  readonly modes: Readonly<Record<SiteSurface, SiteMode>>;
  readonly holds: readonly HostHold[];
}) =>
  Effect.gen(function* () {
    const { stage } = input;
    const hosts = hostsFor(stage, {});
    const declared = musubiProductionSites({ modes: input.modes, holds: input.holds, hosts });
    const apis = musubiProductionApis({ hosts, generatedDir: input.generatedDir });
    for (const site of declared.prebuilt) {
      assertSiteBuiltFor({ ...site, directory: join(input.workingDir, site.directory) });
    }
    const secrets = requireSecrets({ worker: "osn-api", stage, env: input.env });
    const billingSecrets = requireSecrets({ worker: "billing-api", stage, env: input.env });

    flattenMigrations({ ...OSN_DB_PRODUCTION_MIGRATIONS, target: apis.osnDb.migrations });
    flattenMigrations({ ...BILLING_DB_MIGRATIONS, target: apis.billingDb.migrations });

    const db = yield* retainedD1("OsnDb", apis.osnDb);
    const deletionRecords = yield* retainedBucket("OsnDeletionRecords", apis.osnDeletionRecords);
    const osnApi = yield* apiWorker(API_LOGICAL_IDS.osn_api, {
      ...apis.osnApi,
      bindings: toBindings(apis.osnApi.bindings, {
        databases: { DB: db },
        buckets: { DELETION_RECORDS: deletionRecords },
      }),
      secrets,
    });
    const billingDb = yield* retainedD1("BillingDb", apis.billingDb);
    const billingApi = yield* apiWorker(BILLING_SERVICE.worker, {
      ...apis.billingApi,
      bindings: toBindings(apis.billingApi.bindings, {
        databases: { DB: billingDb },
        buckets: {},
      }),
      secrets: billingSecrets,
    });
    const workers = [osnApi, billingApi];
    for (const [logicalId, site] of Object.entries(declared.sites)) {
      workers.push(yield* siteWorker(logicalId, site));
    }
    assertStackRetained({ stage, storage: [db, deletionRecords, billingDb], workers });
    assertProductionScope({
      stage,
      resources: [db, deletionRecords, billingDb, ...workers],
      allowed: Object.keys(productionResourceKinds(input.modes)),
    });
    return {
      osnApi: apis.osnApi.domain,
      billingApi: apis.billingApi.domain,
      ...Object.fromEntries(
        Object.entries(declared.sites).map(([logicalId, site]) => [logicalId, site.domain]),
      ),
    };
  });

/**
 * The musubi stack: osn-api with its database and seed, the billing Worker
 * with its database, musubi social and musubi landing. Every value is read
 * and checked, and each prebuilt site
 * is checked to be built for the stage's hosts, before anything is written
 * or declared, so a refused run writes nothing. Paths are relative to the
 * working directory, `musubi/infra`. `workingDir` names that directory to
 * the checks: the `.env` files Bun would load from it are refused, and the
 * site paths resolve from it. On production it declares the sites alone,
 * at `modes` and `holds` (PRODUCTION_SITE_MODES and PRODUCTION_HOST_HOLDS
 * unless a test passes its own).
 */
export const musubiStack = (input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly generatedDir: string;
  readonly workingDir: string;
  readonly modes?: Readonly<Record<SiteSurface, SiteMode>>;
  readonly holds?: readonly HostHold[];
}) =>
  Effect.gen(function* () {
    const { env, generatedDir } = input;
    refuseDotEnvFiles(input.workingDir);
    const stage = assertDeployTarget(yield* Alchemy.Stage, env);
    if (tierOf(stage) === "production") {
      return yield* musubiProductionStack({
        env,
        stage,
        generatedDir,
        workingDir: input.workingDir,
        modes: input.modes ?? PRODUCTION_SITE_MODES,
        holds: input.holds ?? PRODUCTION_HOST_HOLDS,
      });
    }
    const hosts = hostsFor(stage, env);
    const declared = musubiDeclaration({ stage, hosts, generatedDir });
    for (const site of declared.prebuilt) {
      assertSiteBuiltFor({ ...site, directory: join(input.workingDir, site.directory) });
    }
    const secrets = requireSecrets({ worker: "osn-api", stage, env });
    const billingSecrets = requireSecrets({ worker: "billing-api", stage, env });
    const seed = osnSeedSql({
      cireApiOrigin: origin(hosts.cireApi),
      cireOrganiserOrigin: origin(hosts.cireHost),
      clientSecretSha256: requireSeedValue(env, "CIRE_OIDC_CLIENT_SECRET_SHA256"),
      arcKeyId: requireSeedValue(env, "CIRE_API_ARC_KEY_ID"),
      arcPublicJwk: requireSeedValue(env, "CIRE_API_ARC_PUBLIC_JWK"),
    });

    flattenMigrations({ ...OSN_DB_MIGRATIONS, target: declared.osnDb.migrations });
    flattenMigrations({ ...BILLING_DB_MIGRATIONS, target: declared.billingDb.migrations });
    writeSeed(declared.seeds.osn, seed);

    const db = yield* retainedD1("OsnDb", declared.osnDb);
    const deletionRecords = yield* retainedBucket(
      "OsnDeletionRecords",
      declared.osnDeletionRecords,
    );
    const osnApi = yield* apiWorker("OsnApi", {
      ...declared.osnApi,
      bindings: toBindings(declared.osnApi.bindings, {
        databases: { DB: db },
        buckets: { DELETION_RECORDS: deletionRecords },
      }),
      secrets,
    });
    const billingDb = yield* retainedD1("BillingDb", declared.billingDb);
    const billingApi = yield* apiWorker(BILLING_SERVICE.worker, {
      ...declared.billingApi,
      bindings: toBindings(declared.billingApi.bindings, {
        databases: { DB: billingDb },
        buckets: {},
      }),
      secrets: billingSecrets,
    });
    const social = yield* siteWorker(SITE_LOGICAL_IDS.osn_social, declared.musubiSocial);
    const landing = yield* siteWorker(SITE_LOGICAL_IDS.musubi_landing, declared.musubiLanding);
    assertStackRetained({
      stage,
      storage: [db, deletionRecords, billingDb],
      workers: [osnApi, billingApi, social, landing],
    });
    return {
      osnApi: hosts.osnApi,
      billingApi: hosts.billingApi,
      musubiSocial: hosts.musubiSocial,
      musubiLanding: hosts.musubiLanding,
    };
  });

export default Alchemy.Stack(
  "musubi",
  stackOptions(),
  musubiStack({ env: process.env, generatedDir: ".generated", workingDir: process.cwd() }),
);
