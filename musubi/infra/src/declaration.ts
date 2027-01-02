import { join } from "node:path";

import {
  adoptedBucketOf,
  adoptedWorkerOf,
  declaredDomains,
  notAHost,
  deletionRecordsBucket,
  MUSUBI_AI_ACCOUNT,
  MUSUBI_SUPPORT,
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
  type DeclaredDomains,
  type HostHold,
  type MigrationSources,
  type PrebuiltSite,
  type ResourceKinds,
  type RetainedBucketInput,
  type RetainedD1Input,
  type ServiceTarget,
  type SiteMode,
  type SiteSurface,
  type SiteWorkerInput,
  type StageHosts,
} from "@shared/infra/no-alchemy";

import { AI_WORKER_COMPATIBILITY } from "./ai-worker";
import { SUPPORT_WORKER_COMPATIBILITY } from "./support-worker";

/** A Worker binding described as data; the stack turns each into an Alchemy value. */
export type BindingDescription =
  | { readonly kind: "d1" }
  | { readonly kind: "r2" }
  | { readonly kind: "service"; readonly target: ServiceTarget }
  | { readonly kind: "durable-object"; readonly className: string }
  | { readonly kind: "send-email"; readonly senders: readonly string[] }
  | {
      readonly kind: "ratelimit";
      readonly namespaceId: number;
      readonly limit: number;
      readonly period: 10 | 60;
    };

/** An API Worker's input apart from the values only the stack holds: resources and secrets. */
interface ApiDeclaration extends Omit<ApiWorkerInput, "bindings" | "secrets"> {
  readonly bindings: Readonly<Record<string, BindingDescription>>;
}

/** osn/db's migrations on every stage but production: the chain alone. */
export const OSN_DB_MIGRATIONS: MigrationSources = { source: "../../osn/db/drizzle" };

/** osn/db's migrations on production: the chain, and the freeze that stops Wrangler writing the ledger Alchemy took over. */
export const OSN_DB_PRODUCTION_MIGRATIONS: MigrationSources = {
  source: "../../osn/db/drizzle",
  freeze: true,
};

/** The Musubi AI Worker's migrations, on every stage that declares it: the chain alone. */
export const MUSUBI_AI_DB_MIGRATIONS: MigrationSources = { source: "../ai/migrations" };

/** The Musubi support Worker's migrations, on every stage that declares it: the chain alone. */
export const MUSUBI_SUPPORT_DB_MIGRATIONS: MigrationSources = { source: "../support/migrations" };

interface MusubiDeclaration {
  readonly osnApi: ApiDeclaration;
  readonly osnDb: RetainedD1Input;
  /** Where osn-api records each erasure request it accepts, outside `osn-db`. */
  readonly osnDeletionRecords: RetainedBucketInput;
  readonly musubiAi: ApiDeclaration;
  readonly musubiAiDb: RetainedD1Input;
  readonly musubiSupport: ApiDeclaration;
  readonly musubiSupportDb: RetainedD1Input;
  readonly musubiSocial: SiteWorkerInput;
  readonly musubiLanding: SiteWorkerInput;
  /** Where the stack writes each generated seed file. */
  readonly seeds: { readonly osn: string };
  /** Each site directory the stack uploads as built, and the origins its build for `stage` holds. */
  readonly prebuilt: readonly PrebuiltSite[];
}

const SOCIAL_DIST = "../social/dist";
const LANDING_DIST = "../landing/dist";

const RATE_LIMITS: readonly {
  readonly name: string;
  readonly namespaceId: number;
  readonly limit: number;
}[] = [
  { name: "RL_AUTH_IP_5_60", namespaceId: 2101, limit: 5 },
  { name: "RL_AUTH_IP_10_60", namespaceId: 2102, limit: 10 },
  { name: "RL_AUTH_IP_20_60", namespaceId: 2103, limit: 20 },
  { name: "RL_AUTH_IP_30_60", namespaceId: 2104, limit: 30 },
  { name: "RL_AUTH_IP_60_60", namespaceId: 2105, limit: 60 },
  { name: "RL_USER_20_60", namespaceId: 2106, limit: 20 },
  { name: "RL_USER_60_60", namespaceId: 2107, limit: 60 },
];

/** Each musubi site's logical id, which keys its state row on every stage, so it never changes. */
export const SITE_LOGICAL_IDS = {
  osn_social: "MusubiSocial",
  musubi_landing: "MusubiLanding",
} as const satisfies Readonly<Partial<Record<SiteSurface, string>>>;

type MusubiSite = keyof typeof SITE_LOGICAL_IDS;

const MUSUBI_SITES = Object.keys(SITE_LOGICAL_IDS) as readonly MusubiSite[];

const socialSite = (stage: string, domain: string | null): SiteWorkerInput => ({
  name: physicalName(
    { base: "osn-social", dev: "osn-social-dev", production: "osn-social" },
    stage,
  ),
  stage,
  directory: SOCIAL_DIST,
  redirectsFile: false,
  entry: null,
  domain,
  workersDev: false,
  // DEFER: preview URLs stay off until englishstreetventures/osn#1578 lands.
  previewUrls: false,
  htmlHandling: "auto-trailing-slash",
  notFoundHandling: "single-page-application",
  issues: true,
});

const landingSite = (stage: string, domain: string | null): SiteWorkerInput => ({
  name: physicalName(
    { base: "musubi-landing", dev: "musubi-landing-dev", production: "musubi-landing" },
    stage,
  ),
  stage,
  directory: LANDING_DIST,
  redirectsFile: true,
  entry: null,
  domain,
  workersDev: false,
  // DEFER: preview URLs stay off until englishstreetventures/osn#1578 lands.
  previewUrls: false,
  htmlHandling: "auto-trailing-slash",
  notFoundHandling: "none",
  issues: true,
});

interface MusubiSiteSpec {
  readonly declare: (stage: string, domain: string | null) => SiteWorkerInput;
  readonly prebuilt: (hosts: StageHosts) => PrebuiltSite;
}

const SITES = {
  osn_social: {
    declare: socialSite,
    prebuilt: (hosts) => ({
      site: "@musubi/social",
      directory: SOCIAL_DIST,
      origins: [origin(hosts.osnApi)],
    }),
  },
  musubi_landing: {
    declare: landingSite,
    prebuilt: (hosts) => ({
      site: "@musubi/landing",
      directory: LANDING_DIST,
      origins: [origin(hosts.musubiSocial), origin(hosts.musubiLanding)],
    }),
  },
} satisfies Readonly<Record<MusubiSite, MusubiSiteSpec>>;

/**
 * The apps osn-api's account deletion reaches, each by the `StageHosts` key of
 * its API Worker, or null for an app with no API Worker on any tier. Read by
 * `deletionAppsConfig` (osn/api/src/services/deletion-apps.ts).
 */
export const DELETION_APP_HOSTS = {
  pulse: null,
  zap: "zapApi",
  cire: "cireApi",
} as const satisfies Readonly<Record<"pulse" | "zap" | "cire", keyof StageHosts | null>>;

/** osn-api's deletion vars: each app's address, or its declaration as absent. */
interface DeletionAppVars {
  readonly PULSE_API_URL?: string;
  readonly ZAP_API_URL?: string;
  readonly CIRE_API_URL?: string;
  readonly CIRE_ORGANISER_ORIGIN?: string;
  readonly OSN_DELETION_ABSENT_APPS?: string;
}

/**
 * osn-api's deletion vars on a tier with `hosts`: Zap's and cire's API
 * origins, and Pulse, which has no API Worker, named in
 * `OSN_DELETION_ABSENT_APPS` so osn-api skips it instead of failing closed.
 * `CIRE_API_URL` is also where osn-api ends a person's cire organiser
 * sessions (osn/api/src/services/cire-organiser-revoke.ts).
 * `CIRE_ORGANISER_ORIGIN`, cire's organiser portal, is the one place Musubi
 * may send a person back to after they confirm a cire step-up request
 * (`appStepUpReturnConfig`, osn/api/src/services/auth/app-step-up.ts).
 * tests/deletion-apps.test.ts fails when an app gains an API host and this
 * does not follow.
 */
export function deletionAppVars(hosts: StageHosts): DeletionAppVars {
  return {
    ZAP_API_URL: origin(hosts[DELETION_APP_HOSTS.zap]),
    CIRE_API_URL: origin(hosts[DELETION_APP_HOSTS.cire]),
    CIRE_ORGANISER_ORIGIN: origin(hosts.cireHost),
    OSN_DELETION_ABSENT_APPS: "pulse",
  };
}

/** Each musubi API Worker's logical id, the dev one, which keys its state row on every stage. */
export const API_LOGICAL_IDS = {
  osn_api: "OsnApi",
} as const satisfies Readonly<Partial<Record<ApiSurface, string>>>;

/** Every resource the musubi stack declares on production at `modes`, by logical id, with its kind for the plan guard. */
export const productionResourceKinds = (
  modes: Readonly<Record<SiteSurface, SiteMode>>,
): ResourceKinds => ({
  OsnApi: "api-worker",
  OsnDb: "d1",
  OsnDeletionRecords: "r2",
  ...productionSiteKinds(SITE_LOGICAL_IDS, modes),
});

/** Every resource the musubi stack declares on production, by logical id, with its kind for the plan guard. */
export const PRODUCTION_RESOURCE_KINDS: ResourceKinds =
  productionResourceKinds(PRODUCTION_SITE_MODES);

const PRODUCTION_RATE_LIMITS: typeof RATE_LIMITS = RATE_LIMITS.map((limit) => ({
  ...limit,
  namespaceId: limit.namespaceId - 100,
}));

/** osn-api and its storage on production. */
interface MusubiProductionApis {
  readonly osnApi: ApiDeclaration;
  readonly osnDb: RetainedD1Input;
  readonly osnDeletionRecords: RetainedBucketInput;
}

/**
 * What the musubi stack declares on production beside its sites: osn-api and
 * its storage, each under the name the owner made it with and adopted in
 * place. osn-api's every var, binding, domain, cron and setting is
 * `[env.production]`'s in `osn/api/wrangler.toml` (tests/parity.test.ts holds
 * them equal), plus `legacy_module_registry` for the bundled Worker. No
 * secret: production's stay on the Worker. The database imports nothing;
 * Alchemy migrates osn-db-prod from `OSN_DB_PRODUCTION_MIGRATIONS`, flattened
 * into `generatedDir`, in the stack job's migrate step before the deploy.
 * Pure; every host comes from `hosts`.
 */
export function musubiProductionApis(input: {
  readonly hosts: StageHosts;
  readonly generatedDir: string;
}): MusubiProductionApis {
  const { hosts } = input;
  const app = origin(hosts.musubiSocial);
  return {
    osnApi: {
      worker: "osn-api",
      name: "osn-api-production",
      stage: "production",
      main: "../../osn/api/src/entry.ts",
      bundle: true,
      assets: null,
      aot: { entry: "../../osn/api/src/aot-capture.ts" },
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
      domain: hosts.osnApi,
      crons: ["0 */6 * * *"],
      workersDev: false,
      previewUrls: false,
      vars: {
        OSN_ENV: "production",
        OSN_RP_ID: hosts.musubiSocial,
        OSN_RP_NAME: "Musubi",
        OSN_ORIGIN: app,
        OSN_ISSUER_URL: origin(hosts.osnApi),
        OSN_CORS_ORIGIN: app,
        OSN_COOKIE_DOMAIN: hosts.musubiSocial,
        OSN_EMAIL_FROM: notAHost("Musubi <hello@musubi.social>"),
        OSN_AUTHORIZE_UI_URL: `${app}/authorize`,
        OSN_EMAIL_VERIFICATION_API: "true",
        OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS: "100",
        CIRE_OIDC_CLIENT_ID: "cid_cire",
        ...deletionAppVars(hosts),
        OSN_DELETION_FANOUT_MAX_JOBS: "50",
        OSN_BILLING_FORGET_MAX_PASSES: "3",
      },
      bindings: {
        DB: { kind: "d1" },
        DELETION_RECORDS: { kind: "r2" },
        COORDINATION: { kind: "durable-object", className: "CoordinationStore" },
        ...Object.fromEntries(
          PRODUCTION_RATE_LIMITS.map((limit): [string, BindingDescription] => [
            limit.name,
            { kind: "ratelimit", namespaceId: limit.namespaceId, limit: limit.limit, period: 60 },
          ]),
        ),
      },
      observability: {
        logs: true,
        headSamplingRate: 1,
        redactQueryString: true,
        traces: { enabled: false },
        invocationLogs: true,
        issues: true,
      },
    },
    osnDb: {
      name: "osn-db-prod",
      stage: "production",
      readReplication: "disabled",
      jurisdiction: "default",
      locationHint: null,
      migrations: join(input.generatedDir, "migrations", "osn-db"),
      importFiles: [],
    },
    osnDeletionRecords: deletionRecordsBucket("osn-deletion-records", "production"),
  };
}

/** The musubi stack on production: its sites, by logical id, and the build each uploads. */
interface MusubiProductionSites {
  readonly sites: Readonly<Record<string, SiteWorkerInput>>;
  readonly prebuilt: readonly PrebuiltSite[];
}

/**
 * What the musubi stack declares on production: each site `modes` does not
 * turn off, under today's production name, serving its production host,
 * or no host while `holds` holds it. Every build is the production build
 * and bakes in `hosts`, today's production hosts, held or not. osn-api and
 * its database are `musubiProductionApis`. Pure.
 */
export function musubiProductionSites(input: {
  readonly modes: Readonly<Record<SiteSurface, SiteMode>>;
  readonly holds: readonly HostHold[];
  readonly hosts: StageHosts;
}): MusubiProductionSites {
  const shipped = MUSUBI_SITES.filter((key) => input.modes[key] !== "off");
  return {
    sites: Object.fromEntries(
      shipped.map((key) => [
        SITE_LOGICAL_IDS[key],
        SITES[key].declare("production", siteDomain(key, input.modes[key], input.holds)),
      ]),
    ),
    prebuilt: shipped.map((key) => SITES[key].prebuilt(input.hosts)),
  };
}

/** The host each musubi Worker, site or API, is declared with on production, which the plan guard reads. */
export const PRODUCTION_DOMAINS: DeclaredDomains = (() => {
  const apis = musubiProductionApis({ hosts: PRODUCTION_STAGE_HOSTS, generatedDir: ".generated" });
  return declaredDomains(
    { ...SITE_LOGICAL_IDS, ...API_LOGICAL_IDS },
    {
      ...musubiProductionSites({
        modes: PRODUCTION_SITE_MODES,
        holds: PRODUCTION_HOST_HOLDS,
        hosts: PRODUCTION_STAGE_HOSTS,
      }).sites,
      [API_LOGICAL_IDS.osn_api]: apis.osnApi,
    },
  );
})();

/** The musubi stack's adopted resources on production, by logical id, as the live read and the plan guard compare them. */
export const PRODUCTION_ADOPTED: AdoptedResources = (() => {
  const apis = musubiProductionApis({ hosts: PRODUCTION_STAGE_HOSTS, generatedDir: ".generated" });
  return {
    workers: {
      [API_LOGICAL_IDS.osn_api]: adoptedWorkerOf(apis.osnApi),
    },
    databases: {
      OsnDb: {
        name: apis.osnDb.name,
        readReplication: apis.osnDb.readReplication,
        migrations: OSN_DB_PRODUCTION_MIGRATIONS,
        boundBy: [API_LOGICAL_IDS.osn_api],
      },
    },
    buckets: { OsnDeletionRecords: adoptedBucketOf(apis.osnDeletionRecords) },
  };
})();

function emailVerificationTrialVars(stage: string): EmailVerificationTrialVars {
  if (stage !== "dev") return {};
  return { OSN_EMAIL_VERIFICATION_API: "true" };
}

interface EmailVerificationTrialVars {
  readonly OSN_EMAIL_VERIFICATION_API?: "true";
}

/**
 * Every name, var, binding, domain and setting the musubi stack declares at
 * `stage`: osn-api and its database, the Musubi AI Worker and its database,
 * the Musubi support Worker and its database, musubi social and musubi
 * landing. Pure; every host comes from `hosts`. The production tier is
 * refused: `musubiProductionSites` and `musubiProductionApis` declare it, and
 * neither names the AI Worker or the support Worker.
 */
export function musubiDeclaration(input: {
  readonly stage: string;
  readonly hosts: StageHosts;
  readonly generatedDir: string;
}): MusubiDeclaration {
  const { stage, hosts, generatedDir } = input;
  refuseProductionTier(stage);
  const app = origin(hosts.musubiSocial);
  const osnSeed = join(generatedDir, "seeds", "osn-seed.sql");
  const supportFromCire = `support@${hosts.cireLanding}`;
  const supportFromMusubi = `support@${hosts.musubiSocial}`;
  return {
    osnApi: {
      worker: "osn-api",
      name: physicalName(
        { base: "osn-api", dev: "osn-api-dev", production: "osn-api-production" },
        stage,
      ),
      stage,
      main: "../../osn/api/src/entry.ts",
      bundle: true,
      assets: null,
      aot: { entry: "../../osn/api/src/aot-capture.ts" },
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
      domain: hosts.osnApi,
      crons: ["0 */6 * * *"],
      workersDev: false,
      // DEFER: preview URLs stay off until englishstreetventures/osn#1578 lands.
      previewUrls: false,
      vars: {
        OSN_ENV: "dev",
        OSN_RP_ID: hosts.musubiSocial,
        OSN_RP_NAME: `Musubi (${stage})`,
        OSN_ORIGIN: app,
        OSN_ISSUER_URL: origin(hosts.osnApi),
        OSN_CORS_ORIGIN: app,
        DEV_LOGIN_RETURN_ORIGINS: [
          hosts.musubiSocial,
          hosts.cireHost,
          hosts.cireVendor,
          hosts.cireInvites,
        ]
          .map(origin)
          .join(","),
        OSN_AUTHORIZE_UI_URL: `${app}/authorize`,
        ...emailVerificationTrialVars(stage),
        OSN_COOKIE_DOMAIN: hosts.musubiSocial,
        OSN_EMAIL_FROM: notAHost("Musubi (dev) <dev@musubi.social>"),
        CIRE_OIDC_CLIENT_ID: "cid_cire",
        ...deletionAppVars(hosts),
        AI_EXPECTED: "true",
        SUPPORT_EXPECTED: "true",
      },
      bindings: {
        DB: { kind: "d1" },
        DELETION_RECORDS: { kind: "r2" },
        COORDINATION: { kind: "durable-object", className: "CoordinationStore" },
        ...Object.fromEntries(
          RATE_LIMITS.map((limit): [string, BindingDescription] => [
            limit.name,
            { kind: "ratelimit", namespaceId: limit.namespaceId, limit: limit.limit, period: 60 },
          ]),
        ),
        AI: { kind: "service", target: MUSUBI_AI_ACCOUNT },
        SUPPORT: { kind: "service", target: MUSUBI_SUPPORT },
      },
      observability: {
        logs: true,
        headSamplingRate: 1,
        redactQueryString: true,
        traces: { enabled: true, headSamplingRate: 1 },
        invocationLogs: true,
        issues: true,
      },
    },
    osnDb: {
      name: physicalName({ base: "osn-db", dev: "osn-db-dev", production: "osn-db-prod" }, stage),
      stage,
      readReplication: "disabled",
      jurisdiction: "default",
      locationHint: "oc",
      migrations: join(generatedDir, "migrations", "osn-db"),
      importFiles: [osnSeed],
    },
    osnDeletionRecords: deletionRecordsBucket("osn-deletion-records", stage),
    musubiAi: {
      worker: "musubi-ai",
      name: physicalName(
        { base: "musubi-ai", dev: "musubi-ai-dev", production: "musubi-ai-production" },
        stage,
      ),
      stage,
      main: "../ai/src/entry.ts",
      bundle: true,
      assets: null,
      aot: null,
      compatibility: AI_WORKER_COMPATIBILITY,
      domain: null,
      crons: [],
      workersDev: false,
      previewUrls: false,
      vars: {
        OSN_ENV: "dev",
        AI_ENABLED: stage === "dev" ? "true" : "false",
        AI_DAILY_CAP: "5000000",
        AI_FREE_DAILY_CAP: "1000000",
        AI_FREE_OWNER_CAP: "200000",
      },
      bindings: {
        DB: { kind: "d1" },
        RL_AI_PROFILE_20_60: { kind: "ratelimit", namespaceId: 2108, limit: 20, period: 60 },
      },
      observability: {
        logs: true,
        headSamplingRate: 1,
        redactQueryString: true,
        traces: { enabled: true, headSamplingRate: 1 },
        invocationLogs: true,
        issues: true,
      },
    },
    musubiAiDb: {
      name: physicalName(
        { base: "musubi-ai-db", dev: "musubi-ai-db-dev", production: "musubi-ai-db-prod" },
        stage,
      ),
      stage,
      readReplication: "disabled",
      jurisdiction: "default",
      locationHint: "oc",
      migrations: join(generatedDir, "migrations", "musubi-ai-db"),
      importFiles: [],
    },
    musubiSupport: {
      worker: "musubi-support",
      name: physicalName(
        {
          base: "musubi-support",
          dev: "musubi-support-dev",
          production: "musubi-support-production",
        },
        stage,
      ),
      stage,
      main: "../support/src/entry.ts",
      bundle: true,
      assets: null,
      aot: null,
      compatibility: SUPPORT_WORKER_COMPATIBILITY,
      domain: hosts.musubiSupport,
      crons: [],
      workersDev: false,
      previewUrls: false,
      vars: {
        OSN_ENV: "dev",
        SUPPORT_ENABLED: stage === "dev" ? "true" : "false",
        SUPPORT_INBOX_ORIGIN: origin(hosts.musubiSupport),
        SUPPORT_FROM_CIRE: supportFromCire,
        SUPPORT_FROM_MUSUBI: supportFromMusubi,
        SUPPORT_HOST_HELP_URL: `${origin(hosts.cireHost)}/#/help`,
        SUPPORT_VENDOR_HELP_URL: `${origin(hosts.cireVendor)}/#/help`,
        SUPPORT_ACCOUNT_HELP_URL: `${app}/`,
      },
      bindings: {
        DB: { kind: "d1" },
        EMAIL: { kind: "send-email", senders: [supportFromCire, supportFromMusubi] },
      },
      observability: {
        logs: true,
        headSamplingRate: 1,
        redactQueryString: true,
        traces: { enabled: true, headSamplingRate: 1 },
        invocationLogs: false,
        issues: true,
      },
    },
    musubiSupportDb: {
      name: physicalName(
        {
          base: "musubi-support-db",
          dev: "musubi-support-db-dev",
          production: "musubi-support-db-prod",
        },
        stage,
      ),
      stage,
      readReplication: "disabled",
      jurisdiction: "default",
      locationHint: "oc",
      migrations: join(generatedDir, "migrations", "musubi-support-db"),
      importFiles: [],
    },
    musubiSocial: socialSite(stage, hosts.musubiSocial),
    musubiLanding: landingSite(stage, hosts.musubiLanding),
    seeds: { osn: osnSeed },
    prebuilt: MUSUBI_SITES.map((key) => SITES[key].prebuilt(hosts)),
  };
}
