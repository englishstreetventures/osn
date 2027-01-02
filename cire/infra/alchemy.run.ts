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
  planPrebuiltStage,
  PRODUCTION_HOST_HOLDS,
  PRODUCTION_SITE_MODES,
  refuseDotEnvFiles,
  requireSecrets,
  retainedBucket,
  retainedD1,
  serviceBinding,
  siteWorker,
  stackOptions,
  tierOf,
  writePrebuiltStage,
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
  CIRE_DB_PRODUCTION_MIGRATIONS,
  cireDbMigrations,
  cireDeclaration,
  cireProductionApis,
  cireProductionSites,
  productionResourceKinds,
  SITE_LOGICAL_IDS,
  type BillingQueue,
  type BindingDescription,
} from "./src/declaration";
import { ownerSeatSql } from "./src/seeds";

class UnresolvedBindingError extends Data.TaggedError("UnresolvedBindingError")<{
  readonly binding: string;
  readonly message: string;
}> {}

type ServiceBindingValue = Effect.Success<ReturnType<typeof serviceBinding>>;

/**
 * Each service binding to a Worker in another stack, resolved from that
 * stack's state on the same stage (`serviceBinding`). A binding to a Worker
 * this stack declares is made from the Worker resource in `toBindings`.
 */
export const resolveServices = (described: Readonly<Record<string, BindingDescription>>) =>
  Effect.gen(function* () {
    const services: Record<string, ServiceBindingValue> = {};
    for (const [name, binding] of Object.entries(described)) {
      if (binding.kind === "service" && binding.target.stack !== "cire") {
        services[name] = yield* serviceBinding(binding.target);
      }
    }
    return services;
  });

/**
 * Each described binding as the value Alchemy binds. A service binding to a
 * Worker this stack declares is made from the Worker resource itself, which a
 * fresh stage of this stack can resolve and which makes the bound Worker wait
 * for its target's deploy; one to another stack's Worker is `services`' entry.
 */
export function toBindings(
  described: Readonly<Record<string, BindingDescription>>,
  storage: {
    readonly databases: Readonly<Record<string, Cloudflare.D1.Database>>;
    readonly buckets: Readonly<Record<string, Cloudflare.R2.Bucket>>;
    readonly services: Readonly<Record<string, ServiceBindingValue>>;
    readonly workers?: Readonly<Record<string, Cloudflare.Worker>>;
    readonly queues?: Readonly<Partial<Record<BillingQueue, Cloudflare.Queues.Queue>>>;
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
        case "images":
          return [name, Cloudflare.Images.Images(name)];
        case "send-email":
          return [
            name,
            Cloudflare.Email.SendEmail(name, { allowedSenderAddresses: [binding.from] }),
          ];
        case "durable-object":
          return [name, Cloudflare.DurableObject(binding.className)];
        case "service": {
          const { target } = binding;
          if (target.stack === "cire") {
            const worker = storage.workers?.[target.worker];
            if (worker === undefined) {
              throw new UnresolvedBindingError({
                binding: name,
                message: `The service binding ${name} names this stack's ${target.worker}, which it does not declare before it.`,
              });
            }
            return [name, Cloudflare.WorkerEntrypoint(worker, target.entrypoint)];
          }
          const service = storage.services[name];
          if (service === undefined) {
            throw new UnresolvedBindingError({
              binding: name,
              message: `No service is resolved for the service binding ${name}.`,
            });
          }
          return [name, service];
        }
        case "queue": {
          const queue = storage.queues?.[binding.queue];
          if (queue === undefined) {
            throw new UnresolvedBindingError({
              binding: name,
              message: `The queue binding ${name} names the queue ${binding.queue}, which this stack does not declare before it.`,
            });
          }
          return [name, queue];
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

const cireProductionStack = (input: {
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
    const sites = cireProductionSites({ modes: input.modes, holds: input.holds, hosts });
    const apis = cireProductionApis({ hosts, generatedDir: input.generatedDir });
    for (const site of [...apis.prebuilt, ...sites.prebuilt]) {
      assertSiteBuiltFor({ ...site, directory: join(input.workingDir, site.directory) });
    }
    const invitesServer = planPrebuiltStage({
      source: join(input.workingDir, apis.invitesServer.source),
      main: apis.invitesServer.main,
    });
    const apiSecrets = requireSecrets({ worker: "cire-api", stage, env: input.env });
    const invitesSecrets = requireSecrets({ worker: "cire-invites", stage, env: input.env });
    const billingSecrets = requireSecrets({ worker: "billing-api-cire", stage, env: input.env });

    flattenMigrations({ ...CIRE_DB_PRODUCTION_MIGRATIONS, target: apis.cireDb.migrations });
    flattenMigrations({ ...BILLING_DB_MIGRATIONS, target: apis.billingDb.migrations });
    writePrebuiltStage(invitesServer, apis.invitesServer.target);

    const billingDb = yield* retainedD1("BillingDb", apis.billingDb);
    const billingApi = yield* apiWorker(API_LOGICAL_IDS.cire_billing, {
      ...apis.billingApi,
      bindings: toBindings(apis.billingApi.bindings, {
        databases: { DB: billingDb },
        buckets: {},
        services: {},
      }),
      secrets: billingSecrets,
    });
    const db = yield* retainedD1("CireDb", apis.cireDb);
    const assets = yield* retainedBucket("CireAssets", apis.cireAssets);
    const sheets = yield* retainedBucket("CireSheets", apis.cireSheets);
    const deletionRecords = yield* retainedBucket("CireDeletionRecords", apis.cireDeletionRecords);
    const cireApi = yield* apiWorker(API_LOGICAL_IDS.cire_api, {
      ...apis.cireApi,
      bindings: toBindings(apis.cireApi.bindings, {
        databases: { DB: db },
        buckets: { ASSETS: assets, SHEETS: sheets, DELETION_RECORDS: deletionRecords },
        services: yield* resolveServices(apis.cireApi.bindings),
        workers: { [API_LOGICAL_IDS.cire_billing]: billingApi },
      }),
      secrets: apiSecrets,
    });
    const cireInvites = yield* apiWorker(API_LOGICAL_IDS.cire_invites, {
      ...apis.cireInvites,
      secrets: invitesSecrets,
    });
    const workers = [cireApi, cireInvites, billingApi];
    for (const [logicalId, site] of Object.entries(sites.sites)) {
      workers.push(yield* siteWorker(logicalId, site));
    }
    const storage = [db, assets, sheets, deletionRecords, billingDb];
    assertStackRetained({ stage, storage, workers });
    assertProductionScope({
      stage,
      resources: [...storage, ...workers],
      allowed: Object.keys(productionResourceKinds(input.modes)),
    });
    return {
      cireApi: apis.cireApi.domain,
      cireInvites: apis.cireInvites.domain,
      cireBilling: apis.billingApi.domain,
      ...Object.fromEntries(
        Object.entries(sites.sites).map(([logicalId, site]) => [logicalId, site.domain]),
      ),
    };
  });

/**
 * The cire stack: cire-api with its database, buckets and seeds, the billing
 * Worker with its database, cire-invites from its prebuilt Astro output,
 * staged with its source maps, and the host, vendor and landing sites. Every value is read and checked,
 * each prebuilt site is checked to be built for the stage's hosts, and the
 * guest site's staging is worked out, before anything is written or
 * declared, so a refused run writes nothing. Paths are relative to the
 * working directory, `cire/infra`. `workingDir` names that directory to the
 * checks: the `.env` files Bun would load from it are refused, and the site
 * paths resolve from it. On production it declares the sites alone, at
 * `modes` and `holds` (PRODUCTION_SITE_MODES and PRODUCTION_HOST_HOLDS
 * unless a test passes its own).
 */
export const cireStack = (input: {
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
      return yield* cireProductionStack({
        env,
        stage,
        generatedDir,
        workingDir: input.workingDir,
        modes: input.modes ?? PRODUCTION_SITE_MODES,
        holds: input.holds ?? PRODUCTION_HOST_HOLDS,
      });
    }
    const hosts = hostsFor(stage, env);
    const ownerSeat = ownerSeatSql(env.CIRE_DEV_OWNER_PROFILE_ID);
    const declared = cireDeclaration({
      stage,
      hosts,
      generatedDir,
      ownerSeat: ownerSeat !== null,
    });
    for (const site of declared.prebuilt) {
      assertSiteBuiltFor({ ...site, directory: join(input.workingDir, site.directory) });
    }
    const invitesServer = planPrebuiltStage({
      source: join(input.workingDir, declared.invitesServer.source),
      main: declared.invitesServer.main,
    });
    const apiSecrets = requireSecrets({ worker: "cire-api", stage, env });
    const invitesSecrets = requireSecrets({ worker: "cire-invites", stage, env });
    const billingSecrets = requireSecrets({ worker: "billing-api-cire", stage, env });

    flattenMigrations({ ...cireDbMigrations(stage), target: declared.cireDb.migrations });
    flattenMigrations({ ...BILLING_DB_MIGRATIONS, target: declared.billingDb.migrations });
    if (ownerSeat !== null) writeSeed(declared.seeds.ownerSeat, ownerSeat);
    writePrebuiltStage(invitesServer, declared.invitesServer.target);

    const billingDb = yield* retainedD1("BillingDb", declared.billingDb);
    const queues = declared.billingQueues;
    const billingQueues =
      queues === null
        ? {}
        : {
            billingEvents: yield* Cloudflare.Queues.Queue("BillingEvents", queues.billingEvents),
            billingTick: yield* Cloudflare.Queues.Queue("BillingTick", queues.billingTick),
          };
    const billingApi = yield* apiWorker(API_LOGICAL_IDS.cire_billing, {
      ...declared.billingApi,
      bindings: toBindings(declared.billingApi.bindings, {
        databases: { DB: billingDb },
        buckets: {},
        services: {},
        queues: billingQueues,
      }),
      secrets: billingSecrets,
    });
    if (queues !== null && billingQueues.billingTick !== undefined) {
      yield* Cloudflare.Queues.Consumer("BillingTickConsumer", {
        queueId: billingQueues.billingTick.queueId,
        scriptName: billingApi.workerName,
        settings: queues.tickConsumer,
      });
    }
    const db = yield* retainedD1("CireDb", declared.cireDb);
    const assets = yield* retainedBucket("CireAssets", declared.cireAssets);
    const sheets = yield* retainedBucket("CireSheets", declared.cireSheets);
    const deletionRecords = yield* retainedBucket(
      "CireDeletionRecords",
      declared.cireDeletionRecords,
    );
    const cireApi = yield* apiWorker("CireApi", {
      ...declared.cireApi,
      bindings: toBindings(declared.cireApi.bindings, {
        databases: { DB: db },
        buckets: { ASSETS: assets, SHEETS: sheets, DELETION_RECORDS: deletionRecords },
        services: yield* resolveServices(declared.cireApi.bindings),
        workers: { [API_LOGICAL_IDS.cire_billing]: billingApi },
      }),
      secrets: apiSecrets,
    });
    if (queues !== null && billingQueues.billingEvents !== undefined) {
      yield* Cloudflare.Queues.Consumer("BillingEventsConsumer", {
        queueId: billingQueues.billingEvents.queueId,
        scriptName: cireApi.workerName,
        settings: queues.eventsConsumer,
      });
    }
    const cireInvites = yield* apiWorker("CireInvites", {
      ...declared.cireInvites,
      secrets: invitesSecrets,
    });
    const host = yield* siteWorker(SITE_LOGICAL_IDS.cire_host, declared.cireHost);
    const vendor = yield* siteWorker(SITE_LOGICAL_IDS.cire_vendor, declared.cireVendor);
    const landing = yield* siteWorker(SITE_LOGICAL_IDS.cire_landing, declared.cireLanding);
    assertStackRetained({
      stage,
      storage: [db, assets, sheets, deletionRecords, billingDb],
      workers: [cireApi, cireInvites, billingApi, host, vendor, landing],
    });
    return {
      cireApi: hosts.cireApi,
      cireInvites: hosts.cireInvites,
      cireBilling: hosts.cireBilling,
      cireHost: hosts.cireHost,
      cireVendor: hosts.cireVendor,
      cireLanding: hosts.cireLanding,
    };
  });

export default Alchemy.Stack(
  "cire",
  stackOptions(),
  cireStack({ env: process.env, generatedDir: ".generated", workingDir: process.cwd() }),
);
