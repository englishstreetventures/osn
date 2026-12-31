import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import {
  apiWorker,
  assertDeployTarget,
  assertProductionScope,
  assertSiteBuiltFor,
  assertStackRetained,
  flattenMigrations,
  hostsFor,
  MUSUBI_AI_ACCOUNT,
  MUSUBI_SUPPORT,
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
  MUSUBI_AI_DB_MIGRATIONS,
  MUSUBI_SUPPORT_DB_MIGRATIONS,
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

/**
 * Each described binding as the value Alchemy binds: a database or bucket this
 * stack declares, a rate limiter, a Durable Object namespace the Worker hosts,
 * Cloudflare's mail binding for the senders it names, or an entrypoint of
 * another Worker this stack declares. A storage binding resolves by its name
 * and a service binding by the target Worker's logical id, so neither can reach
 * past this stack's resources. A service binding is made from the Worker
 * resource itself, never from a state reference (`serviceBinding`), which a
 * fresh stage of this stack could not resolve; and it makes the bound Worker
 * wait for its target's deploy.
 */
export function toBindings(
  described: Readonly<Record<string, BindingDescription>>,
  storage: {
    readonly databases: Readonly<Record<string, Cloudflare.D1.Database>>;
    readonly buckets: Readonly<Record<string, Cloudflare.R2.Bucket>>;
    readonly workers?: Readonly<Record<string, Cloudflare.Worker>>;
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
        case "send-email":
          return [
            name,
            Cloudflare.Email.SendEmail(name, { allowedSenderAddresses: [...binding.senders] }),
          ];
        case "service": {
          const { target } = binding;
          const worker = target.stack === "musubi" ? storage.workers?.[target.worker] : undefined;
          if (worker === undefined) {
            throw new UnresolvedBindingError({
              binding: name,
              message: `The service binding ${name} names ${target.stack}'s ${target.worker}, which this stack does not declare before it.`,
            });
          }
          return [name, Cloudflare.WorkerEntrypoint(worker, target.entrypoint)];
        }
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

    flattenMigrations({ ...OSN_DB_PRODUCTION_MIGRATIONS, target: apis.osnDb.migrations });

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
    const workers = [osnApi];
    for (const [logicalId, site] of Object.entries(declared.sites)) {
      workers.push(yield* siteWorker(logicalId, site));
    }
    assertStackRetained({ stage, storage: [db, deletionRecords], workers });
    assertProductionScope({
      stage,
      resources: [db, deletionRecords, ...workers],
      allowed: Object.keys(productionResourceKinds(input.modes)),
    });
    return {
      osnApi: apis.osnApi.domain,
      ...Object.fromEntries(
        Object.entries(declared.sites).map(([logicalId, site]) => [logicalId, site.domain]),
      ),
    };
  });

/**
 * The musubi stack: osn-api with its database and seed, the Musubi AI Worker
 * with its database, the Musubi support Worker with its own, musubi social and
 * musubi landing. The AI and support Workers come before osn-api, which binds
 * both. Before anything is written or declared, every value is read and
 * checked, and each prebuilt site is checked to be built for the stage's hosts,
 * so a refused run writes nothing. Paths are relative to the working directory,
 * `musubi/infra`. `workingDir` names that directory to the checks: the `.env`
 * files Bun would load from it are refused, and the site paths resolve from it.
 * On production it declares osn-api, its storage and the sites, and no AI or
 * support Worker; the sites are declared at `modes` and `holds`
 * (PRODUCTION_SITE_MODES and PRODUCTION_HOST_HOLDS unless a test passes its
 * own).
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
    const aiSecrets = requireSecrets({ worker: "musubi-ai", stage, env });
    const supportSecrets = requireSecrets({ worker: "musubi-support", stage, env });
    const seed = osnSeedSql({
      cireApiOrigin: origin(hosts.cireApi),
      cireOrganiserOrigin: origin(hosts.cireHost),
      clientSecretSha256: requireSeedValue(env, "CIRE_OIDC_CLIENT_SECRET_SHA256"),
      arcKeyId: requireSeedValue(env, "CIRE_API_ARC_KEY_ID"),
      arcPublicJwk: requireSeedValue(env, "CIRE_API_ARC_PUBLIC_JWK"),
    });

    flattenMigrations({ ...OSN_DB_MIGRATIONS, target: declared.osnDb.migrations });
    flattenMigrations({ ...MUSUBI_AI_DB_MIGRATIONS, target: declared.musubiAiDb.migrations });
    flattenMigrations({
      ...MUSUBI_SUPPORT_DB_MIGRATIONS,
      target: declared.musubiSupportDb.migrations,
    });
    writeSeed(declared.seeds.osn, seed);

    const db = yield* retainedD1("OsnDb", declared.osnDb);
    const deletionRecords = yield* retainedBucket(
      "OsnDeletionRecords",
      declared.osnDeletionRecords,
    );
    const aiDb = yield* retainedD1("MusubiAiDb", declared.musubiAiDb);
    const ai = yield* apiWorker(MUSUBI_AI_ACCOUNT.worker, {
      ...declared.musubiAi,
      bindings: toBindings(declared.musubiAi.bindings, { databases: { DB: aiDb }, buckets: {} }),
      secrets: aiSecrets,
    });
    const supportDb = yield* retainedD1("MusubiSupportDb", declared.musubiSupportDb);
    const support = yield* apiWorker(MUSUBI_SUPPORT.worker, {
      ...declared.musubiSupport,
      bindings: toBindings(declared.musubiSupport.bindings, {
        databases: { DB: supportDb },
        buckets: {},
      }),
      secrets: supportSecrets,
    });
    const osnApi = yield* apiWorker("OsnApi", {
      ...declared.osnApi,
      bindings: toBindings(declared.osnApi.bindings, {
        databases: { DB: db },
        buckets: { DELETION_RECORDS: deletionRecords },
        workers: { [MUSUBI_AI_ACCOUNT.worker]: ai, [MUSUBI_SUPPORT.worker]: support },
      }),
      secrets,
    });
    const social = yield* siteWorker(SITE_LOGICAL_IDS.osn_social, declared.musubiSocial);
    const landing = yield* siteWorker(SITE_LOGICAL_IDS.musubi_landing, declared.musubiLanding);
    assertStackRetained({
      stage,
      storage: [db, deletionRecords, aiDb, supportDb],
      workers: [ai, support, osnApi, social, landing],
    });
    return {
      osnApi: hosts.osnApi,
      musubiSocial: hosts.musubiSocial,
      musubiLanding: hosts.musubiLanding,
      musubiSupport: hosts.musubiSupport,
    };
  });

export default Alchemy.Stack(
  "musubi",
  stackOptions(),
  musubiStack({ env: process.env, generatedDir: ".generated", workingDir: process.cwd() }),
);
