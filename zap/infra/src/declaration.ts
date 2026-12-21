import { join } from "node:path";

import {
  adoptedBucketOf,
  adoptedWorkerOf,
  declaredDomains,
  deletionRecordsBucket,
  origin,
  physicalName,
  PRODUCTION_STAGE_HOSTS,
  refuseProductionTier,
  type AdoptedResources,
  type ApiSurface,
  type ApiWorkerInput,
  type DeclaredDomains,
  type MigrationSources,
  type ResourceKinds,
  type RetainedBucketInput,
  type RetainedD1Input,
  type StageHosts,
} from "@shared/infra";

/** A Worker binding described as data; the stack turns each into an Alchemy value. */
export type BindingDescription =
  | { readonly kind: "d1" }
  | { readonly kind: "r2" }
  | {
      readonly kind: "ratelimit";
      readonly namespaceId: number;
      readonly limit: number;
      readonly period: 10 | 60;
    };

const RATE_LIMITS: readonly {
  readonly name: string;
  readonly namespaceId: number;
  readonly limit: number;
}[] = [
  { name: "RL_ZAP_IP_20_60", namespaceId: 3101, limit: 20 },
  { name: "RL_ZAP_IP_30_60", namespaceId: 3102, limit: 30 },
  { name: "RL_ZAP_IP_60_60", namespaceId: 3103, limit: 60 },
  { name: "RL_ZAP_USER_20_60", namespaceId: 3104, limit: 20 },
  { name: "RL_ZAP_USER_30_60", namespaceId: 3105, limit: 30 },
  { name: "RL_ZAP_USER_60_60", namespaceId: 3106, limit: 60 },
];

const rateLimitBindings = (
  entries: readonly {
    readonly name: string;
    readonly namespaceId: number;
    readonly limit: number;
  }[],
): Readonly<Record<string, BindingDescription>> =>
  Object.fromEntries(
    entries.map(({ name, namespaceId, limit }) => [
      name,
      { kind: "ratelimit", namespaceId, limit, period: 60 } as const,
    ]),
  );

const PRODUCTION_RATE_LIMITS = RATE_LIMITS.map((entry) => ({
  ...entry,
  namespaceId: entry.namespaceId - 100,
}));

/** zap-api's Worker input apart from the values only the stack holds: resources and secrets. */
interface ZapApiDeclaration extends Omit<ApiWorkerInput, "bindings" | "secrets"> {
  readonly bindings: Readonly<Record<string, BindingDescription>>;
}

/** zap/db's migrations on every stage but production: the chain alone. */
export const ZAP_DB_MIGRATIONS: MigrationSources = { source: "../db/drizzle" };

/** zap/db's migrations on production: the chain, and the freeze that stops Wrangler writing the ledger Alchemy took over. */
export const ZAP_DB_PRODUCTION_MIGRATIONS: MigrationSources = {
  source: "../db/drizzle",
  freeze: true,
};

interface ZapDeclaration {
  readonly zapApi: ZapApiDeclaration;
  readonly zapDb: RetainedD1Input;
  /** Where zap-api records each account erasure it accepts, outside `zap-db`. */
  readonly zapDeletionRecords: RetainedBucketInput;
}

/**
 * Every name, var, binding, domain and setting the zap stack declares at
 * `stage`: zap-api and its database. Pure; every host comes from `hosts`.
 * The production tier is refused: `zapProductionApis` declares it.
 */
export function zapDeclaration(input: {
  readonly stage: string;
  readonly hosts: StageHosts;
  readonly generatedDir: string;
}): ZapDeclaration {
  const { stage, hosts, generatedDir } = input;
  refuseProductionTier(stage);
  const issuer = origin(hosts.osnApi);
  return {
    zapApi: {
      worker: "zap-api",
      name: physicalName(
        { base: "zap-api", dev: "zap-api-dev", production: "zap-api-production" },
        stage,
      ),
      stage,
      main: "../api/src/index.ts",
      bundle: true,
      assets: null,
      aot: { entry: "../api/src/aot-capture.ts" },
      compatibility: {
        date: "2025-03-01",
        flags: [
          "nodejs_compat",
          "nodejs_compat_populate_process_env",
          "temporal",
          "legacy_module_registry",
          "enable_weak_ref",
        ],
      },
      domain: hosts.zapApi,
      crons: [],
      workersDev: false,
      // DEFER: preview URLs stay off, as no Access app covers them, until englishstreetventures/osn#1578 lands.
      previewUrls: false,
      vars: {
        OSN_ENV: "dev",
        ZAP_CORS_ORIGIN: origin(hosts.musubiSocial),
        OSN_JWKS_URL: `${issuer}/.well-known/jwks.json`,
        OSN_ISSUER_URL: issuer,
        OSN_API_URL: issuer,
      },
      bindings: {
        DB: { kind: "d1" },
        DELETION_RECORDS: { kind: "r2" },
        ...rateLimitBindings(RATE_LIMITS),
      },
      observability: {
        logs: true,
        headSamplingRate: 1,
        redactQueryString: false,
        traces: { enabled: true, headSamplingRate: 1 },
        invocationLogs: true,
        issues: true,
      },
    },
    zapDb: {
      name: physicalName({ base: "zap-db", dev: "zap-db-dev", production: "zap-db-prod" }, stage),
      stage,
      readReplication: "disabled",
      jurisdiction: "default",
      locationHint: "oc",
      migrations: join(generatedDir, "migrations", "zap-db"),
      importFiles: [],
    },
    zapDeletionRecords: deletionRecordsBucket("zap-deletion-records", stage),
  };
}

/** zap-api's logical id, the dev one, which keys its state row on every stage. */
export const API_LOGICAL_IDS = { zap_api: "ZapApi" } as const satisfies Readonly<
  Partial<Record<ApiSurface, string>>
>;

/** Every resource the zap stack declares on production, by logical id, with its kind for the plan guard. */
export const PRODUCTION_RESOURCE_KINDS: ResourceKinds = {
  ZapApi: "api-worker",
  ZapDb: "d1",
  ZapDeletionRecords: "r2",
};

/** zap-api and its database on production. */
interface ZapProductionApis {
  readonly zapApi: ZapApiDeclaration;
  readonly zapDb: RetainedD1Input;
  readonly zapDeletionRecords: RetainedBucketInput;
}

/**
 * What the zap stack declares on production: zap-api and its database, each
 * under today's name and adopted in place. Every var, binding, domain and
 * setting is `[env.production]`'s in `zap/api/wrangler.toml`
 * (tests/parity.test.ts holds them equal), plus `legacy_module_registry` for
 * the bundled Worker. Its Wrangler config sets no `observability.enabled`,
 * so Workers Logs stay off, as Wrangler uploads it. No secret: production's
 * stay on the Worker. Alchemy migrates the database from
 * `ZAP_DB_PRODUCTION_MIGRATIONS`, flattened into `generatedDir`, in the stack
 * job's migrate step before the deploy. Pure; every host comes from `hosts`.
 */
export function zapProductionApis(input: {
  readonly hosts: StageHosts;
  readonly generatedDir: string;
}): ZapProductionApis {
  const issuer = origin(input.hosts.osnApi);
  return {
    zapApi: {
      worker: "zap-api",
      name: "zap-api-production",
      stage: "production",
      main: "../api/src/index.ts",
      bundle: true,
      assets: null,
      aot: { entry: "../api/src/aot-capture.ts" },
      compatibility: {
        date: "2025-03-01",
        flags: [
          "nodejs_compat",
          "nodejs_compat_populate_process_env",
          "temporal",
          "legacy_module_registry",
          "enable_weak_ref",
        ],
      },
      domain: input.hosts.zapApi,
      crons: [],
      workersDev: false,
      previewUrls: false,
      vars: {
        OSN_ENV: "production",
        ZAP_CORS_ORIGIN: origin(input.hosts.musubiSocial),
        OSN_JWKS_URL: `${issuer}/.well-known/jwks.json`,
        OSN_ISSUER_URL: issuer,
        OSN_API_URL: issuer,
      },
      bindings: {
        DB: { kind: "d1" },
        DELETION_RECORDS: { kind: "r2" },
        ...rateLimitBindings(PRODUCTION_RATE_LIMITS),
      },
      observability: {
        logs: false,
        headSamplingRate: 1,
        redactQueryString: true,
        traces: { enabled: false },
        invocationLogs: false,
        issues: false,
      },
    },
    zapDb: {
      name: "zap-db-prod",
      stage: "production",
      readReplication: "disabled",
      jurisdiction: "default",
      locationHint: null,
      migrations: join(input.generatedDir, "migrations", "zap-db"),
      importFiles: [],
    },
    zapDeletionRecords: deletionRecordsBucket("zap-deletion-records", "production"),
  };
}

/** The zap stack's adopted resources on production, by logical id, as the live read and the plan guard compare them. */
export const PRODUCTION_ADOPTED: AdoptedResources = (() => {
  const apis = zapProductionApis({ hosts: PRODUCTION_STAGE_HOSTS, generatedDir: ".generated" });
  return {
    workers: { [API_LOGICAL_IDS.zap_api]: adoptedWorkerOf(apis.zapApi) },
    databases: {
      ZapDb: {
        name: apis.zapDb.name,
        readReplication: apis.zapDb.readReplication,
        migrations: ZAP_DB_PRODUCTION_MIGRATIONS,
      },
    },
    buckets: { ZapDeletionRecords: adoptedBucketOf(apis.zapDeletionRecords) },
  };
})();

/** The host zap-api is declared with on production, which the plan guard reads. */
export const PRODUCTION_DOMAINS: DeclaredDomains = declaredDomains(API_LOGICAL_IDS, {
  [API_LOGICAL_IDS.zap_api]: zapProductionApis({
    hosts: PRODUCTION_STAGE_HOSTS,
    generatedDir: ".generated",
  }).zapApi,
});
