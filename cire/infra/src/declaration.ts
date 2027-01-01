import { join } from "node:path";

import type * as Cloudflare from "@alchemy.run/cloudflare";
import {
  CIRE_BILLING_SERVICE,
  declaredDomains,
  adoptedBucketOf,
  deletionRecordsBucket,
  adoptedWorkerOf,
  isLongLivedStage,
  MUSUBI_AI_CIRE,
  MUSUBI_SUPPORT_CIRE,
  origin,
  physicalName,
  PRODUCTION_HOST_HOLDS,
  PRODUCTION_SITE_MODES,
  PRODUCTION_STAGE_HOSTS,
  productionSiteKinds,
  refuseProductionTier,
  siteDomain,
  type AdoptedResources,
  type ApiSurface,
  type ApiWorkerInput,
  type ApiWorkerObservability,
  type DeclaredDomains,
  type HostHold,
  type MigrationSources,
  type PrebuiltSite,
  type ResourceKind,
  type ResourceKinds,
  type RetainedBucketInput,
  type RetainedD1Input,
  type SiteMode,
  type SiteSurface,
  type ServiceTarget,
  type SiteWorkerInput,
  type StageHosts,
  type StageNames,
} from "@shared/infra/no-alchemy";

import { BILLING_WORKER_COMPATIBILITY } from "./billing-worker";

/** A Worker binding described as data; the stack turns each into an Alchemy value. */
export type BindingDescription =
  | { readonly kind: "d1" }
  | { readonly kind: "r2" }
  | { readonly kind: "images" }
  | { readonly kind: "durable-object"; readonly className: string }
  | {
      readonly kind: "ratelimit";
      readonly namespaceId: number;
      readonly limit: number;
      readonly period: 10 | 60;
    }
  | { readonly kind: "service"; readonly target: ServiceTarget }
  | { readonly kind: "queue"; readonly queue: BillingQueue }
  | { readonly kind: "send-email"; readonly from: string };

/** The billing Worker's two queues, by the key a queue binding names. */
export type BillingQueue = "billingEvents" | "billingTick";

/**
 * The billing Worker's queues: purchase changes for cire, and the cron's
 * tick, which the Worker consumes itself. A queue declares its name alone,
 * never a retention period, which a Workers Free account refuses to change.
 */
export interface BillingQueues {
  readonly billingEvents: { readonly name: string };
  readonly billingTick: { readonly name: string };
  /** How the billing Worker reads its tick queue: a failed run waits for the next tick, so none is retried. */
  readonly tickConsumer: {
    readonly batchSize: number;
    readonly maxRetries: number;
    readonly maxWaitTimeMs: number;
  };
  /**
   * How cire-api reads the purchase changes: a batch small enough that its
   * settles stay inside two limits on one run, 50 D1 queries on Workers Free
   * and 32 Worker invocations on every plan, the run and each call to the
   * billing Worker counting as one. At worst a message costs 12 queries and 6
   * calls, so four come to 48 and 25. A failed message is tried again after
   * `retryDelay` seconds. A message out of retries is dropped, since the
   * billing Worker sends the change again.
   */
  readonly eventsConsumer: {
    readonly batchSize: number;
    readonly maxRetries: number;
    readonly retryDelay: number;
    readonly maxWaitTimeMs: number;
  };
}

const opsEmailFrom = (hosts: StageHosts): string => `hello@${hosts.cireLanding}`;

/** cire-api's Worker input apart from the values only the stack holds: resources and secrets. */
interface CireApiDeclaration extends Omit<ApiWorkerInput, "bindings" | "secrets"> {
  readonly bindings: Readonly<Record<string, BindingDescription>>;
}

/** cire-invites' Worker input apart from its secrets, which the stack reads. */
type CireInvitesDeclaration = Omit<ApiWorkerInput, "secrets">;

interface CireDeclaration {
  readonly cireApi: CireApiDeclaration;
  readonly cireDb: RetainedD1Input;
  /** Cire's billing Worker: Stripe subscriptions for Cire's organisations, reached over a service binding. */
  readonly billingApi: CireApiDeclaration;
  readonly billingDb: RetainedD1Input;
  /**
   * The billing Worker's queues: on dev alone, since `cireDeclaration` refuses
   * production; `null` on an investigation stage, whose billing Worker sells nothing.
   */
  readonly billingQueues: BillingQueues | null;
  readonly cireAssets: RetainedBucketInput;
  readonly cireSheets: RetainedBucketInput;
  /** Where cire-api records each erasure request it accepts, outside `cire-db`. */
  readonly cireDeletionRecords: RetainedBucketInput;
  readonly cireInvites: CireInvitesDeclaration;
  readonly cireHost: SiteWorkerInput;
  readonly cireVendor: SiteWorkerInput;
  readonly cireLanding: SiteWorkerInput;
  /** Where the stack writes each generated seed file. */
  readonly seeds: { readonly ownerSeat: string };
  /**
   * The guest site's server output, staged before upload: `source` and its
   * entry `main` are what the Astro build writes, `target` is the copy
   * `cireInvites.main` names.
   */
  readonly invitesServer: {
    readonly source: string;
    readonly main: string;
    readonly target: string;
  };
  /** Each site directory the stack uploads as built, and the origins its build for `stage` holds. */
  readonly prebuilt: readonly PrebuiltSite[];
}

const INVITES_SERVER = "../invites/dist/server";
const INVITES_ENTRY = "entry.mjs";
const INVITES_CLIENT = "../invites/dist/client";
const HOST_DIST = "../host/dist";
const VENDOR_DIST = "../vendor/dist";
const LANDING_DIST = "../landing/dist";

const DEV_SEED = "../db/seed/dev-seed.sql";

const BILLING_ENTRY = "../billing/src/entry.ts";

const BILLING_API_NAMES: StageNames = {
  base: "billing-api-cire",
  dev: "billing-api-cire-dev",
  production: "billing-api-cire-production",
};

const BILLING_DB_NAMES: StageNames = {
  base: "billing-db",
  dev: "billing-db-dev",
  production: "billing-db-prod",
};

interface MusubiWorkers {
  readonly vars: Readonly<Record<string, string>>;
  readonly bindings: Readonly<Record<string, BindingDescription>>;
}

const MUSUBI_WORKERS: MusubiWorkers = {
  vars: { AI_EXPECTED: "true", SUPPORT_EXPECTED: "true" },
  bindings: {
    AI: { kind: "service", target: MUSUBI_AI_CIRE },
    SUPPORT: { kind: "service", target: MUSUBI_SUPPORT_CIRE },
  },
};

const NO_MUSUBI_WORKERS: MusubiWorkers = { vars: {}, bindings: {} };

const DEV_BILLING_QUEUES: BillingQueues = {
  billingEvents: { name: "billing-events-cire-dev" },
  billingTick: { name: "billing-tick-dev" },
  tickConsumer: { batchSize: 10, maxRetries: 0, maxWaitTimeMs: 5000 },
  eventsConsumer: { batchSize: 4, maxRetries: 5, retryDelay: 60, maxWaitTimeMs: 5000 },
};

function devBillingVars(hosts: StageHosts, sells: boolean) {
  const vars = {
    OSN_ENV: "dev",
    // DEFER: Checkout stays off until englishstreetventures/osn#1177 and englishstreetventures/osn#2773 land.
    BILLING_CHECKOUT_ENABLED: "false",
    BILLING_RETURN_ORIGINS: origin(hosts.cireVendor),
  };
  if (!sells) return vars;
  return {
    ...vars,
    BILLING_PURCHASE_ENABLED: "true",
    BILLING_PURCHASE_RETURN_ORIGINS: origin(hosts.cireHost),
  };
}

/**
 * The billing Worker's database migrations, which `@shared/billing-worker`
 * owns. The same chain on every stage; Alchemy's ledger keys each migration by
 * file name, so the databases the musubi stack migrated find every one
 * applied.
 */
export const BILLING_DB_MIGRATIONS: MigrationSources = {
  source: "../../shared/billing-worker/migrations",
};

/**
 * cire/db's migrations for a new database, an investigation stage's: the
 * baseline, which builds the whole schema in one migration, and every
 * migration after it. An investigation stage whose database was built before
 * a squash is refused by Alchemy before it writes anything (its ledger names
 * files this directory no longer holds); delete that database and deploy the
 * stage again (cire/db/README.md §Squashing the chain).
 */
export const CIRE_DB_MIGRATIONS: MigrationSources = { source: "../db/migrations" };

/**
 * cire/db's migrations on dev. Dev's database recorded the long-lived chain,
 * every migration a squash moved out of `migrations/`, by name and hash, so
 * the stack hands it that chain as written and then each migration after the
 * baseline: the squash changes nothing dev is handed.
 */
export const CIRE_DB_LONG_LIVED_MIGRATIONS: MigrationSources = {
  ...CIRE_DB_MIGRATIONS,
  longLived: "../db/migrations-archive/long-lived",
};

/**
 * The migrations the cire stack hands `stage`'s database: dev's long-lived
 * chain, or a new database's baseline on an investigation stage. Production's
 * are `CIRE_DB_PRODUCTION_MIGRATIONS`, so the production tier is refused.
 */
export function cireDbMigrations(stage: string): MigrationSources {
  refuseProductionTier(stage);
  return stage === "dev" ? CIRE_DB_LONG_LIVED_MIGRATIONS : CIRE_DB_MIGRATIONS;
}

/**
 * cire/db's migrations on production. Production applied the original chain
 * file by file before the first squash moved it to `migrations-archive/`, so
 * its ledger names every file there: each gets a refusing placeholder under
 * its name. It recorded the long-lived chain by name and hash, as dev did, so
 * that chain is handed over as written. The freeze stops Wrangler writing the
 * ledger Alchemy took over.
 */
export const CIRE_DB_PRODUCTION_MIGRATIONS: MigrationSources = {
  ...CIRE_DB_LONG_LIVED_MIGRATIONS,
  archive: "../db/migrations-archive",
  freeze: true,
};

const RATE_LIMITS: readonly {
  readonly name: string;
  readonly namespaceId: number;
  readonly limit: number;
}[] = [
  { name: "CLAIM_RATE_LIMITER", namespaceId: 1101, limit: 5 },
  { name: "CLAIM_SESSION_RATE_LIMITER", namespaceId: 1102, limit: 60 },
  { name: "REGISTRY_PREVIEW_RATE_LIMITER", namespaceId: 1103, limit: 10 },
  { name: "REGISTRY_IMAGE_RATE_LIMITER", namespaceId: 1104, limit: 10 },
  { name: "REGISTRY_THUMB_RATE_LIMITER", namespaceId: 1106, limit: 60 },
  { name: "REGISTRY_GUEST_RATE_LIMITER", namespaceId: 1105, limit: 20 },
  { name: "SUPPORT_RATE_LIMITER", namespaceId: 1107, limit: 60 },
  { name: "SUPPORT_OPEN_RATE_LIMITER", namespaceId: 1108, limit: 5 },
];

const DEV_OBSERVABILITY: ApiWorkerObservability = {
  logs: true,
  headSamplingRate: 1,
  redactQueryString: true,
  traces: { enabled: true, headSamplingRate: 1 },
  invocationLogs: false,
  issues: true,
};

/**
 * The guest site's observability on every tier: every request traced, query
 * strings redacted (a claim code arrives in one) and invocation logs off
 * (paths carry the wedding slug). It is the block `cire/invites/wrangler.jsonc`
 * deploys to production, so dev runs the guest Worker as production does.
 */
export const GUEST_OBSERVABILITY: ApiWorkerObservability = {
  logs: true,
  headSamplingRate: 1,
  redactQueryString: true,
  traces: { enabled: true, headSamplingRate: 1 },
  invocationLogs: false,
  issues: true,
};

const ABORT_INCOMPLETE_UPLOADS: NonNullable<Cloudflare.R2.BucketProps["lifecycleRules"]>[number] = {
  id: "Default Multipart Abort Rule",
  enabled: true,
  prefix: "",
  abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 7 * 24 * 60 * 60 } },
};

const bucket = (names: StageNames, stage: string): RetainedBucketInput => ({
  name: physicalName(names, stage),
  stage,
  storageClass: "Standard",
  jurisdiction: "default",
  locationHint: "enam",
  publicAccess: false,
  lifecycleRules: [ABORT_INCOMPLETE_UPLOADS],
  cors: [],
  domains: [],
});

const site = (spec: CireSiteSpec, stage: string, domain: string | null): SiteWorkerInput => ({
  name: physicalName(spec.names, stage),
  stage,
  directory: spec.directory,
  redirectsFile: true,
  entry: null,
  domain,
  workersDev: false,
  // DEFER: preview URLs stay off, since no Access application covers their public hosts, until englishstreetventures/osn#1578 lands.
  previewUrls: false,
  htmlHandling: "auto-trailing-slash",
  notFoundHandling: spec.notFoundHandling,
  issues: true,
});

/** The cire sites a production stack can deploy. */
type CireSite = "cire_host" | "cire_vendor" | "cire_landing";

/** Each cire site's logical id, which keys its state row on every stage, so it never changes. */
export const SITE_LOGICAL_IDS = {
  cire_host: "CireHost",
  cire_vendor: "CireVendor",
  cire_landing: "CireLanding",
} as const satisfies Readonly<Record<CireSite, string>> &
  Readonly<Partial<Record<SiteSurface, string>>>;

interface CireSiteSpec {
  readonly names: StageNames;
  readonly site: string;
  readonly directory: string;
  readonly notFoundHandling: SiteWorkerInput["notFoundHandling"];
  readonly host: (hosts: StageHosts) => string;
  readonly baked: (hosts: StageHosts) => readonly string[];
}

const SITES = {
  cire_host: {
    names: { base: "cire-host", dev: "cire-host-dev", production: "cire-host" },
    site: "@cire/host",
    directory: HOST_DIST,
    notFoundHandling: "single-page-application",
    host: (hosts) => hosts.cireHost,
    baked: (hosts) => [hosts.cireApi, hosts.musubiSocial, hosts.cireInvites],
  },
  cire_vendor: {
    names: { base: "cire-vendor", dev: "cire-vendor-dev", production: "cire-vendor" },
    site: "@cire/vendor",
    directory: VENDOR_DIST,
    notFoundHandling: "single-page-application",
    host: (hosts) => hosts.cireVendor,
    baked: (hosts) => [hosts.cireApi, hosts.musubiSocial],
  },
  cire_landing: {
    names: { base: "cire-landing", dev: "cire-landing-dev", production: "cire-landing" },
    site: "@cire/landing",
    directory: LANDING_DIST,
    notFoundHandling: "none",
    host: (hosts) => hosts.cireLanding,
    baked: (hosts) => [hosts.cireLanding, hosts.cireHost],
  },
} satisfies Readonly<Record<CireSite, CireSiteSpec>>;

const CIRE_SITES = Object.keys(SITE_LOGICAL_IDS) as readonly CireSite[];

const sitePrebuilt = (key: CireSite, hosts: StageHosts): PrebuiltSite => ({
  site: SITES[key].site,
  directory: SITES[key].directory,
  origins: SITES[key].baked(hosts).map(origin),
});

/** Each cire API Worker's logical id, the dev ones, which key its state row on every stage. */
export const API_LOGICAL_IDS = {
  cire_api: "CireApi",
  cire_invites: "CireInvites",
  cire_billing: "BillingApiCire",
} as const satisfies Readonly<Partial<Record<ApiSurface, string>>>;

const ADOPTED_KINDS = {
  CireApi: "api-worker",
  CireInvites: "api-worker",
  CireDb: "d1",
  CireAssets: "r2",
  CireSheets: "r2",
  CireDeletionRecords: "r2",
  BillingApiCire: "api-worker",
  BillingDb: "d1",
} as const satisfies Readonly<Record<string, ResourceKind>>;

/** Every resource the cire stack declares on production at `modes`, by logical id, with its kind for the plan guard. */
export const productionResourceKinds = (
  modes: Readonly<Record<SiteSurface, SiteMode>>,
): ResourceKinds => ({
  ...ADOPTED_KINDS,
  ...productionSiteKinds(SITE_LOGICAL_IDS, modes),
});

/** Every resource the cire stack declares on production, by logical id, with its kind for the plan guard. */
export const PRODUCTION_RESOURCE_KINDS: ResourceKinds =
  productionResourceKinds(PRODUCTION_SITE_MODES);

/** The cire stack on production: its sites, by logical id, and the build each uploads. */
interface CireProductionSites {
  readonly sites: Readonly<Record<string, SiteWorkerInput>>;
  readonly prebuilt: readonly PrebuiltSite[];
}

const PRODUCTION_RATE_LIMITS: typeof RATE_LIMITS = RATE_LIMITS.map((limit) => ({
  ...limit,
  namespaceId: limit.namespaceId - 100,
}));

const PRODUCTION_OBSERVABILITY: ApiWorkerObservability = {
  logs: true,
  headSamplingRate: 1,
  redactQueryString: true,
  traces: { enabled: false },
  invocationLogs: false,
  issues: true,
};

/** The cire stack's API Workers and storage on production, and the guest build each release uploads. */
interface CireProductionApis {
  readonly cireApi: CireApiDeclaration;
  readonly cireDb: RetainedD1Input;
  readonly cireAssets: RetainedBucketInput;
  readonly cireSheets: RetainedBucketInput;
  readonly cireDeletionRecords: RetainedBucketInput;
  readonly billingApi: CireApiDeclaration;
  readonly billingDb: RetainedD1Input;
  readonly cireInvites: CireInvitesDeclaration;
  readonly invitesServer: CireDeclaration["invitesServer"];
  readonly prebuilt: readonly PrebuiltSite[];
}

const productionBucket = (name: string): RetainedBucketInput => ({
  ...bucket({ base: name, dev: `${name}-dev`, production: name }, "production"),
  locationHint: null,
});

/**
 * What the cire stack declares on production beside its sites: cire-api with
 * its database and buckets, the guest site's Worker, and the billing Worker
 * with its database, each under the name the owner made it with and adopted in
 * place. cire-api's and the guest site's every var, binding, domain, cron and
 * setting is `[env.production]`'s in `cire/api/wrangler.toml` and
 * `cire/invites/wrangler.jsonc` (tests/parity.test.ts holds them equal), plus
 * `legacy_module_registry` for the bundled Worker; the billing Worker's are
 * dev's, with production's environment, return origin and host, and native
 * traces off. No secret: production's stay on the Workers. Alchemy migrates
 * cire-db from `CIRE_DB_PRODUCTION_MIGRATIONS` and billing-db-prod from
 * `BILLING_DB_MIGRATIONS`, each flattened into `generatedDir`, in the stack
 * job's migrate step before the deploy. Pure; every host comes from `hosts`.
 */
export function cireProductionApis(input: {
  readonly hosts: StageHosts;
  readonly generatedDir: string;
}): CireProductionApis {
  const { hosts } = input;
  const stage = "production";
  const issuer = origin(hosts.osnApi);
  const api = origin(hosts.cireApi);
  const invitesServer = join(input.generatedDir, "invites-server");
  return {
    cireApi: {
      worker: "cire-api",
      name: "cire-api-production",
      stage,
      main: "../api/src/entry.ts",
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
      domain: hosts.cireApi,
      crons: ["0 4 * * *", "30 * * * *"],
      workersDev: false,
      previewUrls: false,
      vars: {
        OSN_ENV: "production",
        WEB_ORIGIN: [hosts.cireInvites, hosts.cireHost, hosts.cireVendor].map(origin).join(","),
        MARKETING_ORIGIN: origin(hosts.cireLanding),
        OSN_JWKS_URL: `${issuer}/.well-known/jwks.json`,
        OSN_ISSUER_URL: issuer,
        OSN_AUDIENCE: "osn-access",
        CIRE_API_ORIGIN: api,
        CIRE_OIDC_CLIENT_ID: "cid_cire",
        ZAP_API_URL: origin(hosts.zapApi),
        GROWTHBOOK_API_HOST: "https://cdn.growthbook.io",
        CIRE_R2_RECONCILE_DISABLED: "false",
        CIRE_OPS_EMAIL_FROM: opsEmailFrom(hosts),
        ENQUIRY_HANDOFFS_PER_RUN: "20",
        ENQUIRY_OWED_EMAILS_PER_RUN: "10",
      },
      bindings: {
        DB: { kind: "d1" },
        SHEETS: { kind: "r2" },
        ASSETS: { kind: "r2" },
        DELETION_RECORDS: { kind: "r2" },
        IMAGES: { kind: "images" },
        OPS_EMAIL: { kind: "send-email", from: opsEmailFrom(hosts) },
        REALTIME_HUB: { kind: "durable-object", className: "TopicHub" },
        ...Object.fromEntries(
          PRODUCTION_RATE_LIMITS.map((limit): [string, BindingDescription] => [
            limit.name,
            { kind: "ratelimit", namespaceId: limit.namespaceId, limit: limit.limit, period: 60 },
          ]),
        ),
      },
      observability: PRODUCTION_OBSERVABILITY,
    },
    cireDb: {
      name: "cire-db",
      stage,
      readReplication: "auto",
      jurisdiction: "default",
      locationHint: null,
      migrations: join(input.generatedDir, "migrations", "cire-db"),
      importFiles: [],
    },
    cireAssets: productionBucket("cire-assets"),
    cireSheets: productionBucket("cire-sheets"),
    cireDeletionRecords: deletionRecordsBucket("cire-deletion-records", stage),
    billingApi: {
      worker: "billing-api-cire",
      name: BILLING_API_NAMES.production,
      stage,
      main: BILLING_ENTRY,
      bundle: true,
      assets: null,
      aot: null,
      compatibility: BILLING_WORKER_COMPATIBILITY,
      domain: hosts.cireBilling,
      crons: ["*/15 * * * *"],
      workersDev: false,
      previewUrls: false,
      vars: {
        OSN_ENV: "production",
        // DEFER: Checkout stays off until englishstreetventures/osn#1177 and englishstreetventures/osn#2773 land and the Worker holds live Stripe values.
        BILLING_CHECKOUT_ENABLED: "false",
        BILLING_RETURN_ORIGINS: origin(hosts.cireVendor),
      },
      bindings: { DB: { kind: "d1" } },
      observability: {
        logs: true,
        headSamplingRate: 1,
        redactQueryString: true,
        traces: { enabled: false },
        invocationLogs: true,
        issues: true,
      },
    },
    billingDb: {
      name: BILLING_DB_NAMES.production,
      stage,
      readReplication: "disabled",
      jurisdiction: "default",
      locationHint: null,
      migrations: join(input.generatedDir, "migrations", "billing-db"),
      importFiles: [],
    },
    cireInvites: {
      worker: "cire-invites",
      name: "cire-invites",
      stage,
      main: join(invitesServer, INVITES_ENTRY),
      bundle: false,
      aot: null,
      assets: {
        directory: INVITES_CLIENT,
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "none",
        runWorkerFirst: false,
      },
      compatibility: { date: "2026-04-15", flags: ["nodejs_compat", "temporal"] },
      domain: hosts.cireInvites,
      crons: [],
      workersDev: false,
      previewUrls: false,
      vars: {},
      bindings: {},
      observability: GUEST_OBSERVABILITY,
    },
    invitesServer: { source: INVITES_SERVER, main: INVITES_ENTRY, target: invitesServer },
    prebuilt: [
      { site: "@cire/invites client", directory: INVITES_CLIENT, origins: [api] },
      {
        site: "@cire/invites server",
        directory: INVITES_SERVER,
        origins: [api, origin(hosts.cireInvites), origin(hosts.cireLanding)],
      },
    ],
  };
}

/**
 * What the cire stack declares on production: each site `modes` does not
 * turn off, under today's production name, serving its production host,
 * or no host while `holds` holds it. Every build is the production build,
 * so it bakes in `hosts`, today's production hosts, held or not. The API
 * Workers, database and buckets are `cireProductionApis`. Pure.
 */
export function cireProductionSites(input: {
  readonly modes: Readonly<Record<SiteSurface, SiteMode>>;
  readonly holds: readonly HostHold[];
  readonly hosts: StageHosts;
}): CireProductionSites {
  const shipped = CIRE_SITES.filter((key) => input.modes[key] !== "off");
  return {
    sites: Object.fromEntries(
      shipped.map((key) => [
        SITE_LOGICAL_IDS[key],
        site(SITES[key], "production", siteDomain(key, input.modes[key], input.holds)),
      ]),
    ),
    prebuilt: shipped.map((key) => sitePrebuilt(key, input.hosts)),
  };
}

/** The host each cire Worker, site or API, is declared with on production, which the plan guard reads. */
export const PRODUCTION_DOMAINS: DeclaredDomains = declaredDomains(
  { ...SITE_LOGICAL_IDS, ...API_LOGICAL_IDS },
  {
    ...cireProductionSites({
      modes: PRODUCTION_SITE_MODES,
      holds: PRODUCTION_HOST_HOLDS,
      hosts: PRODUCTION_STAGE_HOSTS,
    }).sites,
    [API_LOGICAL_IDS.cire_api]: cireProductionApis({
      hosts: PRODUCTION_STAGE_HOSTS,
      generatedDir: ".generated",
    }).cireApi,
    [API_LOGICAL_IDS.cire_invites]: cireProductionApis({
      hosts: PRODUCTION_STAGE_HOSTS,
      generatedDir: ".generated",
    }).cireInvites,
    [API_LOGICAL_IDS.cire_billing]: cireProductionApis({
      hosts: PRODUCTION_STAGE_HOSTS,
      generatedDir: ".generated",
    }).billingApi,
  },
);

/**
 * Every name, var, binding, domain and setting the cire stack declares at
 * `stage`: cire-api with its database and buckets, the billing Worker with its
 * database, cire-invites, and the host, vendor and landing sites. Pure; every host comes from `hosts`.
 * `ownerSeat` says whether the stack seeds the sample wedding's owner seat.
 * The production tier is refused: `cireProductionSites` declares it.
 */
export function cireDeclaration(input: {
  readonly stage: string;
  readonly hosts: StageHosts;
  readonly generatedDir: string;
  readonly ownerSeat: boolean;
}): CireDeclaration {
  const { stage, hosts, generatedDir } = input;
  refuseProductionTier(stage);
  const issuer = origin(hosts.osnApi);
  const api = origin(hosts.cireApi);
  const ownerSeat = join(generatedDir, "seeds", "cire-owner-seat.sql");
  const invitesServer = join(generatedDir, "invites-server");
  const sells = isLongLivedStage(stage);
  const musubi = stage === "dev" ? MUSUBI_WORKERS : NO_MUSUBI_WORKERS;
  return {
    cireApi: {
      worker: "cire-api",
      name: physicalName(
        { base: "cire-api", dev: "cire-api-dev", production: "cire-api-production" },
        stage,
      ),
      stage,
      main: "../api/src/entry.ts",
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
      domain: hosts.cireApi,
      crons: ["0 4 * * *", "30 * * * *"],
      workersDev: false,
      // DEFER: preview URLs stay off, since no Access application covers their public hosts, until englishstreetventures/osn#1578 lands.
      previewUrls: false,
      vars: {
        OSN_ENV: "dev",
        WEB_ORIGIN: [hosts.cireInvites, hosts.cireHost, hosts.cireVendor].map(origin).join(","),
        MARKETING_ORIGIN: origin(hosts.cireLanding),
        OSN_JWKS_URL: `${issuer}/.well-known/jwks.json`,
        OSN_ISSUER_URL: issuer,
        OSN_AUDIENCE: "osn-access",
        CIRE_API_ORIGIN: origin(hosts.cireApi),
        CIRE_OIDC_CLIENT_ID: "cid_cire",
        GROWTHBOOK_API_HOST: "https://cdn.growthbook.io",
        CIRE_R2_RECONCILE_DISABLED: "false",
        CIRE_OPS_EMAIL_FROM: opsEmailFrom(hosts),
        OSN_API_URL: issuer,
        VENDOR_BILLING_CHECKOUT_ENABLED: "true",
        VENDOR_BILLING_ENFORCED: "false",
        VENDOR_BILLING_INR_ENABLED: "false",
        WEDDING_UPGRADES_ENABLED: sells ? "true" : "false",
        ...musubi.vars,
      },
      bindings: {
        DB: { kind: "d1" },
        SHEETS: { kind: "r2" },
        ASSETS: { kind: "r2" },
        DELETION_RECORDS: { kind: "r2" },
        IMAGES: { kind: "images" },
        OPS_EMAIL: { kind: "send-email", from: opsEmailFrom(hosts) },
        REALTIME_HUB: { kind: "durable-object", className: "TopicHub" },
        BILLING: { kind: "service", target: CIRE_BILLING_SERVICE },
        ...musubi.bindings,
        ...Object.fromEntries(
          RATE_LIMITS.map((limit): [string, BindingDescription] => [
            limit.name,
            { kind: "ratelimit", namespaceId: limit.namespaceId, limit: limit.limit, period: 60 },
          ]),
        ),
      },
      observability: DEV_OBSERVABILITY,
    },
    cireDb: {
      name: physicalName({ base: "cire-db", dev: "cire-db-dev", production: "cire-db" }, stage),
      stage,
      readReplication: "auto",
      jurisdiction: "default",
      locationHint: "oc",
      migrations: join(generatedDir, "migrations", "cire-db"),
      importFiles: input.ownerSeat ? [DEV_SEED, ownerSeat] : [DEV_SEED],
    },
    cireAssets: bucket(
      { base: "cire-assets", dev: "cire-assets-dev", production: "cire-assets" },
      stage,
    ),
    cireSheets: bucket(
      { base: "cire-sheets", dev: "cire-sheets-dev", production: "cire-sheets" },
      stage,
    ),
    cireDeletionRecords: deletionRecordsBucket("cire-deletion-records", stage),
    billingApi: {
      worker: "billing-api-cire",
      name: physicalName(BILLING_API_NAMES, stage),
      stage,
      main: BILLING_ENTRY,
      bundle: true,
      assets: null,
      aot: null,
      compatibility: BILLING_WORKER_COMPATIBILITY,
      domain: hosts.cireBilling,
      crons: ["*/15 * * * *"],
      workersDev: false,
      // DEFER: preview URLs stay off, since no Access application covers their public hosts, until englishstreetventures/osn#1578 lands.
      previewUrls: false,
      vars: devBillingVars(hosts, sells),
      bindings: sells
        ? {
            DB: { kind: "d1" },
            BILLING_EVENTS: { kind: "queue", queue: "billingEvents" },
            BILLING_TICK: { kind: "queue", queue: "billingTick" },
          }
        : { DB: { kind: "d1" } },
      observability: {
        logs: true,
        headSamplingRate: 1,
        redactQueryString: true,
        traces: { enabled: true, headSamplingRate: 1 },
        invocationLogs: true,
        issues: true,
      },
    },
    billingQueues: sells ? DEV_BILLING_QUEUES : null,
    billingDb: {
      name: physicalName(BILLING_DB_NAMES, stage),
      stage,
      readReplication: "disabled",
      jurisdiction: "default",
      locationHint: "oc",
      migrations: join(generatedDir, "migrations", "billing-db"),
      importFiles: [],
    },
    cireInvites: {
      worker: "cire-invites",
      name: physicalName(
        { base: "cire-invites", dev: "cire-invites-dev", production: "cire-invites" },
        stage,
      ),
      stage,
      main: join(invitesServer, INVITES_ENTRY),
      bundle: false,
      aot: null,
      assets: {
        directory: INVITES_CLIENT,
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "none",
        runWorkerFirst: false,
      },
      compatibility: { date: "2026-04-15", flags: ["nodejs_compat", "temporal"] },
      domain: hosts.cireInvites,
      crons: [],
      workersDev: false,
      // DEFER: preview URLs stay off, since no Access application covers their public hosts, until englishstreetventures/osn#1578 lands.
      previewUrls: false,
      vars: {},
      bindings: {},
      observability: GUEST_OBSERVABILITY,
    },
    cireHost: site(SITES.cire_host, stage, SITES.cire_host.host(hosts)),
    cireVendor: site(SITES.cire_vendor, stage, SITES.cire_vendor.host(hosts)),
    cireLanding: site(SITES.cire_landing, stage, SITES.cire_landing.host(hosts)),
    seeds: { ownerSeat },
    invitesServer: { source: INVITES_SERVER, main: INVITES_ENTRY, target: invitesServer },
    prebuilt: [
      { site: "@cire/invites client", directory: INVITES_CLIENT, origins: [api] },
      {
        site: "@cire/invites server",
        directory: INVITES_SERVER,
        origins: [api, origin(hosts.cireInvites), origin(hosts.cireLanding)],
      },
      ...CIRE_SITES.map((key) => sitePrebuilt(key, hosts)),
    ],
  };
}

/** The cire stack's adopted resources on production, by logical id, as the live read and the plan guard compare them. */
export const PRODUCTION_ADOPTED: AdoptedResources = (() => {
  const apis = cireProductionApis({ hosts: PRODUCTION_STAGE_HOSTS, generatedDir: ".generated" });
  return {
    workers: {
      [API_LOGICAL_IDS.cire_api]: adoptedWorkerOf(apis.cireApi),
      [API_LOGICAL_IDS.cire_invites]: adoptedWorkerOf({ ...apis.cireInvites, bindings: {} }),
      [API_LOGICAL_IDS.cire_billing]: adoptedWorkerOf(apis.billingApi),
    },
    databases: {
      CireDb: {
        name: apis.cireDb.name,
        readReplication: apis.cireDb.readReplication,
        migrations: CIRE_DB_PRODUCTION_MIGRATIONS,
      },
      BillingDb: {
        name: apis.billingDb.name,
        readReplication: apis.billingDb.readReplication,
        migrations: BILLING_DB_MIGRATIONS,
        boundBy: [API_LOGICAL_IDS.cire_billing],
      },
    },
    buckets: {
      CireAssets: adoptedBucketOf(apis.cireAssets),
      CireSheets: adoptedBucketOf(apis.cireSheets),
      CireDeletionRecords: adoptedBucketOf(apis.cireDeletionRecords),
    },
  };
})();
