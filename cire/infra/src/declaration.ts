import { join } from "node:path";

import type * as Cloudflare from "@alchemy.run/cloudflare";
import {
  BILLING_SERVICE,
  declaredDomains,
  adoptedBucketOf,
  deletionRecordsBucket,
  adoptedWorkerOf,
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
} from "@shared/infra";

/** A Worker binding described as data; the stack turns each into an Alchemy value. */
export type BindingDescription =
  | { readonly kind: "d1" }
  | { readonly kind: "r2" }
  | { readonly kind: "images" }
  /** A Durable Object namespace whose class the Worker itself exports. */
  | { readonly kind: "durable-object"; readonly className: string }
  | {
      readonly kind: "ratelimit";
      readonly namespaceId: number;
      readonly limit: number;
      readonly period: 10 | 60;
    }
  /** A service binding to an entrypoint of a Worker another stack deploys on the same stage. */
  | { readonly kind: "service"; readonly target: ServiceTarget };

/** cire-api's Worker input apart from the values only the stack holds: resources and secrets. */
interface CireApiDeclaration extends Omit<ApiWorkerInput, "bindings" | "secrets"> {
  readonly bindings: Readonly<Record<string, BindingDescription>>;
}

/** cire-invites' Worker input apart from its secrets, which the stack reads. */
type CireInvitesDeclaration = Omit<ApiWorkerInput, "secrets">;

interface CireDeclaration {
  readonly cireApi: CireApiDeclaration;
  readonly cireDb: RetainedD1Input;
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

// The Astro adapter's output for the guest site: the Worker's server modules,
// its entry, and its assets.
const INVITES_SERVER = "../invites/dist/server";
const INVITES_ENTRY = "entry.mjs";
const INVITES_CLIENT = "../invites/dist/client";
const HOST_DIST = "../host/dist";
const VENDOR_DIST = "../vendor/dist";
const LANDING_DIST = "../landing/dist";

/** cire/db's dev seed, imported after the migrations on every tier but production. */
const DEV_SEED = "../db/seed/dev-seed.sql";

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

/**
 * cire-api's per-IP and per-session limiters, each over 60 seconds. A
 * namespace id is an account-scoped counter, so dev's ids (1101-1106) are
 * never production's (1001-1006, `cire/api/wrangler.toml`).
 */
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
];

/**
 * cire-api on dev. Its request paths carry wedding slugs and names, so
 * invocation logs stay off. Dev traces every request with query strings
 * redacted: the OIDC callback takes its code in one.
 */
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

/**
 * Production's one lifecycle rule on `cire-assets` and `cire-sheets`: abort
 * incomplete multipart uploads after 7 days, every prefix. Alchemy's
 * `BucketLifecycleRule` (`@alchemy.run/cloudflare` src/R2/Bucket.ts) takes `id`,
 * `enabled` and `prefix`, and its `toLifecyclePutPayload` sends `prefix` as
 * `conditions.prefix` and the transition as it is, which is Cloudflare's own
 * shape.
 */
const ABORT_INCOMPLETE_UPLOADS: NonNullable<Cloudflare.R2.BucketProps["lifecycleRules"]>[number] = {
  id: "Default Multipart Abort Rule",
  enabled: true,
  prefix: "",
  abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 7 * 24 * 60 * 60 } },
};

/** A bucket with production's settings: Standard, default jurisdiction, ENAM, private, no CORS or custom domain. */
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

/**
 * A static cire site, with the not-found handling its spec gives it. Each
 * ships a `_headers` and no `_redirects`, and none builds a `404.html`.
 */
const site = (spec: CireSiteSpec, stage: string, domain: string | null): SiteWorkerInput => ({
  name: physicalName(spec.names, stage),
  stage,
  directory: spec.directory,
  redirectsFile: true,
  entry: null,
  domain,
  workersDev: false,
  // Off until per-pull-request previews (englishstreetventures/osn#1578):
  // each version's preview URL is a public workers.dev host that no
  // Access application covers.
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

/**
 * Each cire site's names, build output and the hosts its build bakes in,
 * from what each deploy build sets: the organiser portal cire-api, the
 * account app (PUBLIC_OSN_ACCOUNT_URL) and the guest site
 * (PUBLIC_CIRE_WEB_URL); the vendor portal cire-api and the account app;
 * the marketing site itself (SITE) and the organiser portal
 * (PUBLIC_ORGANISER_URL).
 */
interface CireSiteSpec {
  readonly names: StageNames;
  readonly site: string;
  readonly directory: string;
  /**
   * What an unknown path answers. The organiser and vendor portals route in
   * the browser, so each serves its own `index.html` there, as its Pages
   * project does; the organiser portal must, since cire-api's enquiry emails
   * link `/vendors/enquiries/<id>`, which no file answers. The marketing site
   * answers 404: every page it links is a file.
   */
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

/** What a site's build for `hosts` must hold. */
const sitePrebuilt = (key: CireSite, hosts: StageHosts): PrebuiltSite => ({
  site: SITES[key].site,
  directory: SITES[key].directory,
  origins: SITES[key].baked(hosts).map(origin),
});

/** Each cire API Worker's logical id, the dev ones, which key its state row on every stage. */
export const API_LOGICAL_IDS = {
  cire_api: "CireApi",
  cire_invites: "CireInvites",
} as const satisfies Readonly<Partial<Record<ApiSurface, string>>>;

/** The adopted storage and Workers the cire stack declares on production, by logical id, with each kind for the plan guard. */
const ADOPTED_KINDS = {
  CireApi: "api-worker",
  CireInvites: "api-worker",
  CireDb: "d1",
  CireAssets: "r2",
  CireSheets: "r2",
  CireDeletionRecords: "r2",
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

/**
 * cire-api's production limiters: the namespace ids and budgets
 * `[env.production]` in `cire/api/wrangler.toml` declares, each over 60 seconds.
 */
const PRODUCTION_RATE_LIMITS: typeof RATE_LIMITS = RATE_LIMITS.map((limit) => ({
  ...limit,
  namespaceId: limit.namespaceId - 100,
}));

/**
 * cire-api on production, as `[env.production.observability]` deploys it:
 * logs on, every request sampled, query strings redacted, native traces off,
 * invocation logs off (its paths name weddings).
 */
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
  readonly cireInvites: CireInvitesDeclaration;
  readonly invitesServer: CireDeclaration["invitesServer"];
  readonly prebuilt: readonly PrebuiltSite[];
}

/** A production bucket as it is live: Standard, default jurisdiction, private, no CORS or custom domain, the one lifecycle rule; no location hint, since it is adopted. */
const productionBucket = (name: string): RetainedBucketInput => ({
  ...bucket({ base: name, dev: `${name}-dev`, production: name }, "production"),
  locationHint: null,
});

/**
 * What the cire stack declares on production beside its sites: cire-api with
 * its database and buckets, and the guest site's Worker, each under today's
 * name and adopted in place. Every var, binding, domain, cron and setting is
 * `[env.production]`'s in `cire/api/wrangler.toml` and `cire/invites/wrangler.jsonc`
 * (tests/parity.test.ts holds them equal), plus `legacy_module_registry` for
 * the bundled Worker. No secret: production's stay on the Workers. Alchemy
 * migrates the database from `CIRE_DB_PRODUCTION_MIGRATIONS`, flattened into
 * `generatedDir`, in the stack job's migrate step before the deploy. Pure;
 * every host comes from `hosts`.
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
      compatibility: {
        date: "2025-03-01",
        flags: ["nodejs_compat", "nodejs_compat_populate_process_env", "legacy_module_registry"],
      },
      domain: hosts.cireApi,
      // The daily run and the retired-account hand-back, which `scheduled`
      // tells apart by expression (cire/api/src/lib/crons.ts).
      crons: ["0 4 * * *", "30 4 * * *"],
      workersDev: false,
      previewUrls: false,
      vars: {
        OSN_ENV: "production",
        // Guest site, organiser portal, vendor portal, in that order (cire/api/src/lib/web-origin.ts).
        WEB_ORIGIN: [hosts.cireInvites, hosts.cireHost, hosts.cireVendor].map(origin).join(","),
        OSN_JWKS_URL: `${issuer}/.well-known/jwks.json`,
        OSN_ISSUER_URL: issuer,
        OSN_AUDIENCE: "osn-access",
        CIRE_API_ORIGIN: api,
        CIRE_OIDC_CLIENT_ID: "cid_cire",
        ZAP_API_URL: origin(hosts.zapApi),
        GROWTHBOOK_API_HOST: "https://cdn.growthbook.io",
        CIRE_R2_RECONCILE_DISABLED: "false",
      },
      bindings: {
        DB: { kind: "d1" },
        SHEETS: { kind: "r2" },
        ASSETS: { kind: "r2" },
        DELETION_RECORDS: { kind: "r2" },
        IMAGES: { kind: "images" },
        // The class Wrangler made under migration tag v1; the first Alchemy
        // upload reuses it because the binding keeps its name.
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
    cireInvites: {
      worker: "cire-invites",
      name: "cire-invites",
      stage,
      main: join(invitesServer, INVITES_ENTRY),
      bundle: false,
      assets: {
        directory: INVITES_CLIENT,
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "none",
        runWorkerFirst: false,
      },
      compatibility: { date: "2026-04-15", flags: ["nodejs_compat"] },
      domain: hosts.cireInvites,
      crons: [],
      workersDev: false,
      previewUrls: false,
      vars: {},
      bindings: {},
      observability: GUEST_OBSERVABILITY,
    },
    invitesServer: { source: INVITES_SERVER, main: INVITES_ENTRY, target: invitesServer },
    // What production-release.yml's guest-site build bakes in (PUBLIC_API_URL,
    // PUBLIC_SITE_URL, PUBLIC_MARKETING_URL).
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
  },
);

/**
 * Every name, var, binding, domain and setting the cire stack declares at
 * `stage`: cire-api with its database and buckets, cire-invites, and the
 * host, vendor and landing sites. Pure; every host comes from `hosts`.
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
  return {
    cireApi: {
      worker: "cire-api",
      name: physicalName(
        { base: "cire-api", dev: "cire-api-dev", production: "cire-api-production" },
        stage,
      ),
      stage,
      // The module that exports the Worker's handler and the realtime hub's
      // Durable Object class, as `cire/api/wrangler.toml`'s `main` does.
      main: "../api/src/entry.ts",
      bundle: true,
      assets: null,
      // Wrangler's flags plus the module registry Wrangler deploys with; a
      // bundled Worker gets the new registry unless this flag is listed.
      compatibility: {
        date: "2025-03-01",
        flags: ["nodejs_compat", "nodejs_compat_populate_process_env", "legacy_module_registry"],
      },
      domain: hosts.cireApi,
      // The daily run and the retired-account hand-back, which `scheduled`
      // tells apart by expression (cire/api/src/lib/crons.ts).
      crons: ["0 4 * * *", "30 4 * * *"],
      workersDev: false,
      // Off until per-pull-request previews (englishstreetventures/osn#1578):
      // each version's preview URL is a public workers.dev host that no
      // Access application covers.
      previewUrls: false,
      vars: {
        OSN_ENV: "dev",
        // cire-api reads the entries by position: guest site, organiser
        // portal, vendor portal (cire/api/src/lib/web-origin.ts).
        WEB_ORIGIN: [hosts.cireInvites, hosts.cireHost, hosts.cireVendor].map(origin).join(","),
        OSN_JWKS_URL: `${issuer}/.well-known/jwks.json`,
        OSN_ISSUER_URL: issuer,
        OSN_AUDIENCE: "osn-access",
        // Builds the OIDC redirect URI the musubi stack seeds for cid_cire.
        CIRE_API_ORIGIN: origin(hosts.cireApi),
        CIRE_OIDC_CLIENT_ID: "cid_cire",
        GROWTHBOOK_API_HOST: "https://cdn.growthbook.io",
        CIRE_R2_RECONCILE_DISABLED: "false",
        // A var on dev, derived from the dev domain; production holds it as a secret.
        OSN_API_URL: issuer,
        // Vendor billing (cire/api/src/index.ts): the routes are mounted, so a
        // vendor admin can read their organisation's billing state from the
        // billing Worker; the enquiry gate stays off and INR prices hidden.
        // Checkout itself answers checkout_disabled while the billing
        // Worker's own BILLING_CHECKOUT_ENABLED is off.
        VENDOR_BILLING_CHECKOUT_ENABLED: "true",
        VENDOR_BILLING_ENFORCED: "false",
        VENDOR_BILLING_INR_ENABLED: "false",
      },
      bindings: {
        DB: { kind: "d1" },
        SHEETS: { kind: "r2" },
        ASSETS: { kind: "r2" },
        DELETION_RECORDS: { kind: "r2" },
        IMAGES: { kind: "images" },
        // `@shared/realtime`'s hub, one object per wedding topic. Alchemy
        // declares a class this Worker hosts SQLite-backed, the one storage
        // backend Workers Free allows, and asks Cloudflare to delete it on the
        // first deploy in which no binding names it. Removing this entry is
        // not how push turns off: wiki/cire/cire.md §Turning realtime push off.
        REALTIME_HUB: { kind: "durable-object", className: "TopicHub" },
        // The billing Worker's BillingService, which the musubi stack deploys
        // on this stage: a stage it has not deployed fails this plan.
        BILLING: { kind: "service", target: BILLING_SERVICE },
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
    cireInvites: {
      worker: "cire-invites",
      name: physicalName(
        { base: "cire-invites", dev: "cire-invites-dev", production: "cire-invites" },
        stage,
      ),
      stage,
      // The Astro adapter's build, staged: its modules byte for byte and
      // their source maps as Wrangler's `upload_source_maps` sends them. The
      // stack job builds it with the dev site values and a fixed ASTRO_KEY
      // before the deploy.
      main: join(invitesServer, INVITES_ENTRY),
      bundle: false,
      // The adapter's generated `dist/server/wrangler.json` declares only
      // `"assets": { "binding": "ASSETS", "directory": "../client" }`, so
      // Wrangler's defaults apply, each written out here; the build emits no
      // `404.html`. The adapter's `dist/client/.assetsignore` (`wrangler.json`,
      // `.dev.vars`) applies under Alchemy as under Wrangler.
      assets: {
        directory: INVITES_CLIENT,
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "none",
        runWorkerFirst: false,
      },
      // `cire/invites/wrangler.jsonc`, verbatim: a prebuilt Worker's flags reach Cloudflare as listed.
      compatibility: { date: "2026-04-15", flags: ["nodejs_compat"] },
      domain: hosts.cireInvites,
      crons: [],
      workersDev: false,
      // Off until per-pull-request previews (englishstreetventures/osn#1578):
      // each version's preview URL is a public workers.dev host that no
      // Access application covers.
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
    // Each site's build bakes in what deploy.yml's build step sets. The
    // guest site's client output names cire-api only in its `_headers` CSP;
    // its server output names cire-api, itself and the marketing site
    // (PUBLIC_API_URL, PUBLIC_SITE_URL, PUBLIC_MARKETING_URL). SITES says
    // what the other three hold.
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
    },
    databases: {
      CireDb: {
        name: apis.cireDb.name,
        readReplication: apis.cireDb.readReplication,
        migrations: CIRE_DB_PRODUCTION_MIGRATIONS,
      },
    },
    buckets: {
      CireAssets: adoptedBucketOf(apis.cireAssets),
      CireSheets: adoptedBucketOf(apis.cireSheets),
      CireDeletionRecords: adoptedBucketOf(apis.cireDeletionRecords),
    },
  };
})();
