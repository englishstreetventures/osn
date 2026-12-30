#!/usr/bin/env bun

import { appendFileSync } from "node:fs";

import {
  HOST_HOLDS_FILE,
  type HostHold,
  PRODUCTION_HOST_HOLDS,
} from "../shared/infra/src/production-sites";
import type { SurfaceKey } from "./deploy-surfaces";

export type Expectation =
  | {
      readonly kind: "json";
      readonly fields: Readonly<Record<string, string | boolean>>;
      readonly status?: number;
    }
  | { readonly kind: "jwks" }
  | { readonly kind: "redirect"; readonly to: string }
  | {
      readonly kind: "page";
      /**
       * Refuse a page whose HTML names Cloudflare's visit-counting script. The
       * guest site adds its own copy in the browser, so one in the HTML is what
       * Cloudflare's automatic setup put there, and no guest can switch that off
       * (wiki/shared/production-deploy.md §3.3b).
       */
      readonly uncounted?: true;
    }
  | { readonly kind: "html" }
  | { readonly kind: "jsonObject" }
  | { readonly kind: "jsonFile" }
  | { readonly kind: "robots" }
  | { readonly kind: "image" }
  | { readonly kind: "access" };

export interface Probe {
  readonly url: string;
  /** A JSON body to POST; the probe is a GET when unset. */
  readonly post?: string;
  readonly expects: Expectation;
  /**
   * The environment variable whose value this probe, and only this probe,
   * sends as `Authorization: Bearer`. The check refuses to start without it.
   */
  readonly bearer?: "INTERNAL_SERVICE_SECRET";
}

/** The origins a dev target's probes are built from, as the stack job passes them. */
export interface DevOrigins {
  readonly origin: string;
  readonly marketing?: string;
  /**
   * The release's guest site adds Cloudflare Web Analytics itself, for guests
   * who have not switched it off. Production only.
   */
  readonly countsVisits?: boolean;
}

/** A dev Worker, which the stack deploys on a host the dev-hosts step derives. */
export interface DevSmokeTarget {
  /** The Worker's dev script name, which a rollback acts on. */
  readonly worker: string;
  /**
   * A browser host behind Cloudflare Access; never an API host. Its check
   * sends the service token, and also asks `/` without it to see Access answer.
   */
  readonly access: boolean;
  readonly probes: (origins: DevOrigins) => readonly Probe[];
  /** The probes need SMOKE_MARKETING_ORIGIN as well as SMOKE_ORIGIN. */
  readonly needsMarketing: boolean;
}

/**
 * A production Worker a production stack deploys, API or site. The stack job
 * passes the origin of its host (production-hosts), as on dev, and what its
 * compare found.
 */
export interface ProductionSmokeTarget {
  /** The Worker's production script name, which a rollback acts on. */
  readonly worker: string;
  readonly probes: (origins: DevOrigins) => readonly Probe[];
  /** The probes need SMOKE_MARKETING_ORIGIN as well as SMOKE_ORIGIN. */
  readonly needsMarketing: boolean;
}

interface SmokeTargets {
  readonly dev?: DevSmokeTarget;
  /** The Worker a production stack deploys. */
  readonly production?: ProductionSmokeTarget;
}

const health = (origin: string): Probe => ({
  url: `${origin}/health`,
  expects: { kind: "json", fields: { status: "ok" } },
});

const jwks = (origin: string): Probe => ({
  url: `${origin}/.well-known/jwks.json`,
  expects: { kind: "jwks" },
});

const coordination = (origin: string): Probe => ({
  url: `${origin}/health/coordination`,
  expects: { kind: "json", fields: { ok: true } },
  bearer: "INTERNAL_SERVICE_SECRET",
});

const aiWorker = (osnApi: string): Probe => ({
  url: `${osnApi}/health/ai`,
  expects: { kind: "json", fields: { ok: true } },
  bearer: "INTERNAL_SERVICE_SECRET",
});

const supportWorker = (osnApi: string): Probe => ({
  url: `${osnApi}/health/support`,
  expects: { kind: "json", fields: { ok: true } },
  bearer: "INTERNAL_SERVICE_SECRET",
});

const cireSession = (origin: string): Probe => ({
  url: `${origin}/api/auth/session`,
  expects: { kind: "json", fields: { signedIn: false } },
});

/**
 * The first line of cire/invites/public/robots.txt. Cloudflare's managed
 * robots.txt answers with a file of its own when the origin has none, so only
 * a line of ours shows that the upload served it.
 */
export const GUEST_ROBOTS_LINE =
  "# Invite and gift pages send X-Robots-Tag: noindex. A crawler only sees that";

const VISIT_COUNT_HOST = "cloudflareinsights";

const guestSite = (origin: string, marketing: string, countsVisits: boolean): readonly Probe[] => {
  const uncounted = countsVisits ? { uncounted: true as const } : {};
  return [
    { url: `${origin}/`, expects: { kind: "redirect", to: marketing } },
    {
      url: `${origin}/smoke-check-no-such-wedding`,
      expects: { kind: "page", ...uncounted },
    },
    { url: `${origin}/robots.txt`, expects: { kind: "robots" } },
    { url: `${origin}/favicon.ico`, expects: { kind: "image" } },
    ...(countsVisits
      ? [{ url: `${origin}/privacy/`, expects: { kind: "page" as const, ...uncounted } }]
      : []),
  ];
};

const unsignedWebhook = (origin: string): Probe => ({
  url: `${origin}/webhook`,
  post: "{}",
  expects: { kind: "json", status: 400, fields: { outcome: "invalid_signature" } },
});

const sitePage = (origin: string, path: string): Probe => ({
  url: `${origin}${path}`,
  expects: { kind: "html" },
});

const organiserPortal = (origin: string): readonly Probe[] => [
  sitePage(origin, "/"),
  sitePage(origin, "/vendors/enquiries/smoke-check"),
];

const appleAssociation = (origin: string): Probe => ({
  url: `${origin}/.well-known/apple-app-site-association`,
  expects: { kind: "jsonFile" },
});

const accessGate = (origin: string): Probe => ({
  url: `${origin}/`,
  expects: { kind: "access" },
});

function marketingOf(origins: DevOrigins): string {
  if (origins.marketing === undefined)
    throw new Error("the guest site's probes need its marketing origin");
  return origins.marketing;
}

/**
 * No target names a host: the stack job passes the origin its dev-hosts or
 * production-hosts step derives (SMOKE_ORIGIN, and the guest site's
 * SMOKE_MARKETING_ORIGIN); the Musubi AI Worker has no host and the support
 * Worker's own answers its owner alone, so the origin of both is osn-api's.
 * Each Worker is the script name the stack declares;
 * scripts/tests/smoke-targets.test.ts holds the production names to the
 * Wrangler configs' and the stacks' tests to their declarations.
 */
export const SMOKE_TARGETS = {
  cire_api: {
    production: {
      worker: "cire-api-production",
      probes: ({ origin }) => [cireSession(origin)],
      needsMarketing: false,
    },
    dev: {
      worker: "cire-api-dev",
      access: false,
      probes: ({ origin }) => [cireSession(origin)],
      needsMarketing: false,
    },
  },
  cire_invites: {
    production: {
      worker: "cire-invites",
      probes: (origins) =>
        guestSite(origins.origin, marketingOf(origins), origins.countsVisits === true),
      needsMarketing: true,
    },
    dev: {
      worker: "cire-invites-dev",
      access: true,
      probes: (origins) => guestSite(origins.origin, marketingOf(origins), false),
      needsMarketing: true,
    },
  },
  cire_billing: {
    production: {
      worker: "billing-api-cire-production",
      probes: ({ origin }) => [unsignedWebhook(origin)],
      needsMarketing: false,
    },
    dev: {
      worker: "billing-api-cire-dev",
      access: false,
      probes: ({ origin }) => [unsignedWebhook(origin)],
      needsMarketing: false,
    },
  },
  osn_api: {
    production: {
      worker: "osn-api-production",
      probes: ({ origin }) => [health(origin), jwks(origin), coordination(origin)],
      needsMarketing: false,
    },
    dev: {
      worker: "osn-api-dev",
      access: false,
      probes: ({ origin }) => [health(origin), jwks(origin), coordination(origin)],
      needsMarketing: false,
    },
  },
  musubi_ai: {
    dev: {
      worker: "musubi-ai-dev",
      access: false,
      probes: ({ origin }) => [aiWorker(origin)],
      needsMarketing: false,
    },
  },
  musubi_support: {
    dev: {
      worker: "musubi-support-dev",
      access: false,
      probes: ({ origin }) => [supportWorker(origin)],
      needsMarketing: false,
    },
  },
  zap_api: {
    production: {
      worker: "zap-api-production",
      probes: ({ origin }) => [health(origin)],
      needsMarketing: false,
    },
    dev: {
      worker: "zap-api-dev",
      access: false,
      probes: ({ origin }) => [health(origin)],
      needsMarketing: false,
    },
  },
  cire_host: {
    production: {
      worker: "cire-host",
      probes: ({ origin }) => organiserPortal(origin),
      needsMarketing: false,
    },
    dev: {
      worker: "cire-host-dev",
      access: true,
      probes: ({ origin }) => organiserPortal(origin),
      needsMarketing: false,
    },
  },
  cire_vendor: {
    production: {
      worker: "cire-vendor",
      probes: ({ origin }) => [sitePage(origin, "/")],
      needsMarketing: false,
    },
    dev: {
      worker: "cire-vendor-dev",
      access: true,
      probes: ({ origin }) => [sitePage(origin, "/")],
      needsMarketing: false,
    },
  },
  cire_landing: {
    production: {
      worker: "cire-landing",
      probes: ({ origin }) => [sitePage(origin, "/")],
      needsMarketing: false,
    },
    dev: {
      worker: "cire-landing-dev",
      access: true,
      probes: ({ origin }) => [sitePage(origin, "/")],
      needsMarketing: false,
    },
  },
  osn_social: {
    production: {
      worker: "osn-social",
      probes: ({ origin }) => [
        sitePage(origin, "/"),
        sitePage(origin, "/smoke-check-deep-link"),
        appleAssociation(origin),
      ],
      needsMarketing: false,
    },
    dev: {
      worker: "osn-social-dev",
      access: true,
      probes: ({ origin }) => [sitePage(origin, "/"), sitePage(origin, "/smoke-check-deep-link")],
      needsMarketing: false,
    },
  },
  musubi_landing: {
    production: {
      worker: "musubi-landing",
      probes: ({ origin }) => [sitePage(origin, "/")],
      needsMarketing: false,
    },
    dev: {
      worker: "musubi-landing-dev",
      access: true,
      probes: ({ origin }) => [sitePage(origin, "/")],
      needsMarketing: false,
    },
  },
  pulse_landing: {
    production: {
      worker: "pulse-landing",
      probes: ({ origin }) => [
        sitePage(origin, "/"),
        { url: `${origin}/api/geo`, expects: { kind: "jsonObject" } },
      ],
      needsMarketing: false,
    },
    dev: {
      worker: "pulse-landing-dev",
      access: true,
      probes: ({ origin }) => [
        sitePage(origin, "/"),
        { url: `${origin}/api/geo`, expects: { kind: "jsonObject" } },
      ],
      needsMarketing: false,
    },
  },
} as const satisfies Record<SurfaceKey, SmokeTargets>;

export type WorkerSurface = keyof typeof SMOKE_TARGETS;

/** The production target for a surface, or undefined when no production stack deploys a Worker for it. */
export function productionTarget(surface: SurfaceKey): ProductionSmokeTarget | undefined {
  const tiers: SmokeTargets = SMOKE_TARGETS[surface];
  return tiers.production;
}

/** The dev target for a surface, or undefined when dev deploys no Worker for it. */
export function devTarget(surface: SurfaceKey): DevSmokeTarget | undefined {
  const tiers: SmokeTargets = SMOKE_TARGETS[surface];
  return tiers.dev;
}

export type Outcome =
  | { readonly kind: "pass" }
  | { readonly kind: "wrong"; readonly reason: string }
  | { readonly kind: "unreachable"; readonly reason: string }
  | { readonly kind: "blocked"; readonly reason: string }
  | { readonly kind: "open"; readonly reason: string };

const PASS: Outcome = { kind: "pass" };

const oneLine = (text: string, max = 200) => text.replaceAll(/\s+/g, " ").trim().slice(0, max);

function locationOf(response: Response, base: string): URL | undefined {
  const location = response.headers.get("location");
  if (location === null || location === "") return undefined;
  try {
    return new URL(location, base);
  } catch {
    return undefined;
  }
}

const isRedirect = (status: number) => [301, 302, 303, 307, 308].includes(status);

const isAccessRedirect = (status: number) => [301, 302, 303, 307].includes(status);

type ScalarFields = ReadonlyMap<string, string | boolean>;

function scalarFields(body: string): ScalarFields {
  try {
    const parsed = JSON.parse(body) as object | null;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return new Map();
    return new Map(
      Object.entries(parsed).filter(
        (entry): entry is [string, string | boolean] =>
          typeof entry[1] === "string" || typeof entry[1] === "boolean",
      ),
    );
  } catch {
    return new Map();
  }
}

function isJsonObject(body: string): boolean {
  try {
    const parsed = JSON.parse(body) as object | null;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

const mediaTypeOf = (contentType: string) => (contentType.split(";")[0] ?? "").trim().toLowerCase();

const linesOf = (body: string) => body.split(/\r\n|\r|\n/);

function everyCrawlerRules(body: string) {
  let hasGroup = false;
  let disallow: string | undefined;
  let readingAgents = false;
  let inGroup = false;
  for (const line of linesOf(body)) {
    const [field = "", ...rest] = (line.split("#")[0] ?? "").split(":");
    const key = field.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") {
      inGroup = (readingAgents && inGroup) || value === "*";
      hasGroup ||= inGroup;
      readingAgents = true;
    } else if (key === "allow" || key === "disallow") {
      readingAgents = false;
      if (inGroup && key === "disallow" && value !== "") disallow ??= value;
    }
  }
  return { hasGroup, disallow };
}

function robotsFault(body: string): string | undefined {
  const seen = body === "" ? "" : `: ${oneLine(body)}`;
  if (!linesOf(body).some((line) => line.trim() === GUEST_ROBOTS_LINE)) {
    return `without our file's line "${GUEST_ROBOTS_LINE}"${seen}`;
  }
  const { hasGroup, disallow } = everyCrawlerRules(body);
  if (!hasGroup) return `with no "User-agent: *" group${seen}`;
  if (disallow === undefined) return undefined;
  return `whose "User-agent: *" rules hold Disallow: ${oneLine(disallow, 80)}`;
}

interface Jwk {
  readonly kty: string;
  readonly crv: string;
  readonly alg: string;
  readonly pub: string;
}

function jwkSet(body: string): readonly Jwk[] {
  try {
    const parsed = JSON.parse(body) as { keys?: unknown } | null;
    if (!Array.isArray(parsed?.keys)) return [];
    return parsed.keys.map((item) => {
      const key = item as { kty?: unknown; crv?: unknown; alg?: unknown; pub?: unknown } | null;
      const text = (value: unknown) => (typeof value === "string" ? value : "");
      return {
        kty: text(key?.kty),
        crv: text(key?.crv),
        alg: text(key?.alg),
        pub: text(key?.pub),
      };
    });
  } catch {
    return [];
  }
}

const MLDSA_ALGS: ReadonlySet<string> = new Set(["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"]);

const isSupportedSigningJwk = (key: Jwk) =>
  (key.kty === "EC" && key.crv === "P-256" && key.alg === "ES256") ||
  (key.kty === "AKP" && MLDSA_ALGS.has(key.alg) && key.pub.length > 0);

/**
 * What one answer says about the Worker. `access` marks a host behind
 * Cloudflare Access, where a 401 or 403 comes from Access, not the Worker.
 *
 * A 429 is never the Worker's verdict on itself. The three probed routes that
 * rate-limit, osn-api's `/health/coordination`, `/health/ai` and
 * `/health/support`, each allow more calls than a check makes, and Cloudflare
 * answers 429 for every Worker on the account once its daily request cap is
 * spent — which anyone can bring about from the public hosts. Counting it as
 * wrong would let them turn a release into a rollback.
 */
export function judge(probe: Probe, response: Response, body: string, access: boolean): Outcome {
  const { status } = response;
  const location = locationOf(response, probe.url);
  const { expects } = probe;
  if (expects.kind === "access") {
    return isAccessRedirect(status) && location?.hostname.endsWith(".cloudflareaccess.com") === true
      ? PASS
      : {
          kind: "open",
          reason: `answered ${status}${location === undefined ? "" : ` to ${location.origin}`} to a request with no service token, where Cloudflare Access redirects to its sign-in on a cloudflareaccess.com host`,
        };
  }
  if (isRedirect(status) && location?.hostname.endsWith(".cloudflareaccess.com")) {
    return {
      kind: "blocked",
      reason: `Cloudflare Access answered (${status} to ${location.origin}), not the Worker`,
    };
  }
  const mitigated = response.headers.get("cf-mitigated");
  if (mitigated !== null) {
    return {
      kind: "blocked",
      reason: `Cloudflare answered ${status} in the Worker's place (cf-mitigated: ${oneLine(mitigated, 40)})`,
    };
  }
  if (status === 429) {
    return {
      kind: "blocked",
      reason:
        "answered 429: a rate limit or the account's daily request cap, not the Worker's code",
    };
  }
  if (status === 401 && probe.bearer !== undefined) {
    return {
      kind: "blocked",
      reason: `answered 401 to the ${probe.bearer} bearer: the value this job holds is not the Worker's, a secret to fix rather than code to roll back`,
    };
  }
  if (access && (status === 401 || status === 403)) {
    return {
      kind: "blocked",
      reason: `Cloudflare Access refused the service token (${status})`,
    };
  }

  const wrong = (expected: string): Outcome => ({
    kind: "wrong",
    reason: `answered ${status}, expected ${expected}${body === "" ? "" : `: ${oneLine(body)}`}`,
  });
  switch (expects.kind) {
    case "json": {
      const expected = expects.status ?? 200;
      const want = `${expected} with ${JSON.stringify(expects.fields)}`;
      if (status !== expected) return wrong(want);
      const fields = scalarFields(body);
      return Object.entries(expects.fields).every(([field, value]) => fields.get(field) === value)
        ? PASS
        : wrong(want);
    }
    case "jwks": {
      const want = "200 with a supported ES256 or ML-DSA signing key";
      return status === 200 && jwkSet(body).some(isSupportedSigningJwk) ? PASS : wrong(want);
    }
    case "redirect": {
      const want = `a redirect to ${expects.to}`;
      if (!isRedirect(status)) return wrong(want);
      if (location === undefined)
        return { kind: "wrong", reason: `answered ${status} with no Location` };
      return location.origin === new URL(expects.to).origin
        ? PASS
        : { kind: "wrong", reason: `answered ${status} to ${location.origin}, expected ${want}` };
    }
    case "page": {
      const type = response.headers.get("content-type") ?? "";
      if (!((status === 200 || status === 404) && type.startsWith("text/html"))) {
        return {
          kind: "wrong",
          reason: `answered ${status} ${oneLine(type, 80) || "with no content type"}, expected an HTML page, 200 or 404`,
        };
      }
      return expects.uncounted === true && body.includes(VISIT_COUNT_HOST)
        ? {
            kind: "blocked",
            reason: `the HTML names ${VISIT_COUNT_HOST}: Cloudflare Web Analytics' Automatic setup adds a script of its own, which counts guests who switched counting off. Turn it off in the dashboard (wiki/shared/production-deploy.md §3.3b); a rollback would not`,
          }
        : PASS;
    }
    case "html": {
      const type = response.headers.get("content-type") ?? "";
      return status === 200 && type.startsWith("text/html")
        ? PASS
        : {
            kind: "wrong",
            reason: `answered ${status} ${oneLine(type, 80) || "with no content type"}, expected a 200 HTML page`,
          };
    }
    case "jsonObject":
      return status === 200 && isJsonObject(body) ? PASS : wrong("200 with a JSON object");
    case "jsonFile": {
      const type = response.headers.get("content-type") ?? "";
      return status === 200 && type.startsWith("application/json") && isJsonObject(body)
        ? PASS
        : {
            kind: "wrong",
            reason: `answered ${status} ${oneLine(type, 80) || "with no content type"}, expected 200 application/json holding a JSON object`,
          };
    }
    case "robots": {
      const type = response.headers.get("content-type") ?? "";
      const answered = `answered ${status} ${oneLine(type, 80) || "with no content type"}`;
      if (status !== 200 || mediaTypeOf(type) !== "text/plain") {
        return {
          kind: "wrong",
          reason: `${answered}, expected 200 text/plain${body === "" ? "" : `: ${oneLine(body)}`}`,
        };
      }
      const fault = robotsFault(body);
      return fault === undefined ? PASS : { kind: "wrong", reason: `${answered}, ${fault}` };
    }
    case "image": {
      const type = response.headers.get("content-type") ?? "";
      return status === 200 && /^image\/./.test(mediaTypeOf(type))
        ? PASS
        : {
            kind: "wrong",
            reason: `answered ${status} ${oneLine(type, 80) || "with no content type"}, expected a 200 image`,
          };
    }
  }
}

/**
 * The user agent every check of a deployed host sends: this one,
 * scripts/guest-route-parity.ts, cire/api/scripts/d1-latency-probe.ts and
 * scripts/production-operator.ts. Cloudflare's Bot Fight Mode answers a
 * request from a GitHub runner that carries Bun's own (`Bun/<version>`) with
 * a challenge in the Worker's place; it lets this one through.
 * production-operator.ts imports this module in a job that holds
 * INTERNAL_SERVICE_SECRET, under `bun --no-install`: a package import here
 * fails that job, and its test R14 fails first.
 */
export const CI_USER_AGENT = "osn-smoke-check";

/**
 * Ask once. Never follows a redirect: a login page is not the Worker. A body
 * cut off part-way counts as no answer, the same as a connection that drops.
 */
export async function probeOnce(
  probe: Probe,
  options: {
    readonly fetch: typeof fetch;
    readonly headers: Readonly<Record<string, string>>;
    readonly access: boolean;
    readonly timeoutMs: number;
  },
): Promise<Outcome> {
  try {
    const headers = new Headers({ "user-agent": CI_USER_AGENT, ...options.headers });
    if (probe.post !== undefined && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    const response = await options.fetch(probe.url, {
      method: probe.post === undefined ? "GET" : "POST",
      redirect: "manual",
      headers,
      body: probe.post,
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    return judge(probe, response, await response.text(), options.access);
  } catch (error) {
    return {
      kind: "unreachable",
      reason: `no answer: ${oneLine(error instanceof Error ? error.message : String(error))}`,
    };
  }
}

/**
 * How long the check keeps asking, how often, and how long one request may
 * take. With every request at its timeout, a check, its rollback and the
 * re-check end within 186 s, inside the five minutes each production site's
 * smoke step allows (SB4 in scripts/tests/smoke-check.test.ts).
 */
export const TIMING = {
  budgetMs: 60_000,
  intervalMs: 10_000,
  requestMs: 10_000,
} as const;

const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";

/** Cloudflare's refusal to restore a version whose secrets have changed since. */
export const SECRETS_CHANGED = 10_220;

/** Cloudflare's answer for a Worker that does not exist on the account. */
export const NO_SUCH_WORKER = 10_007;

/** One entry of a Worker's deployment history. */
export interface Deployment {
  readonly id: string;
  readonly created_on: string;
  readonly versions: readonly { readonly version_id: string; readonly percentage: number }[];
  /** `workers/message` is the note a deploy or a rollback was made with. */
  readonly annotations?: { readonly "workers/message"?: string };
}

/** The start of the note a smoke-check rollback leaves on the deployment it makes. */
export const ROLLBACK_MESSAGE_PREFIX = "Smoke check failed";

/** Whether a deployment is a smoke check's rollback, by the note rollbackMessage writes. */
export function isSmokeRollback(deployment: Deployment): boolean {
  return deployment.annotations?.["workers/message"]?.startsWith(ROLLBACK_MESSAGE_PREFIX) === true;
}

/**
 * A deployment id as the Cloudflare deployments API returns it: a UUID.
 * Anything else in SMOKE_DEPLOYMENT (bar `unchanged` and `unknown`), or read
 * back from the API, is refused rather than compared or written to
 * $GITHUB_OUTPUT, so a typo is never taken for an id.
 */
export const DEPLOYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ApiAnswer<T> =
  | { readonly ok: true; readonly result: T }
  | { readonly ok: false; readonly codes: readonly number[]; readonly reason: string };

export interface Cloudflare {
  readonly fetch: typeof fetch;
  /** How a read of the deployments waits before its next attempt. */
  readonly sleep: (ms: number) => Promise<void>;
  readonly token: string;
  readonly account: string;
}

/** The job's Cloudflare credentials, or why there are none. */
export function cloudflareCredentials(
  env: Readonly<Record<string, string | undefined>>,
  fetcher: typeof fetch,
  sleep: (ms: number) => Promise<void>,
): Cloudflare | string {
  const token = env.CLOUDFLARE_API_TOKEN ?? "";
  const account = env.CLOUDFLARE_ACCOUNT_ID ?? "";
  if (token === "" || account === "") {
    return "CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are not both set";
  }
  if (!/^[0-9a-f]{32}$/i.test(account)) return "CLOUDFLARE_ACCOUNT_ID is not an account ID";
  return { fetch: fetcher, sleep, token, account };
}

/** The waits before a deployments read's second and third attempts. */
export const READ_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000];

type DeploymentsCall =
  | { readonly method: "GET" }
  | { readonly method: "POST"; readonly body: unknown };

interface Attempt<T> {
  readonly answer: ApiAnswer<T>;
  readonly transient: boolean;
}

async function deploymentsApi<T>(
  api: Cloudflare,
  worker: string,
  init: DeploymentsCall,
): Promise<ApiAnswer<T>> {
  const first = await attemptDeployments<T>(api, worker, init);
  if (init.method === "POST") return first.answer;
  const retry = async (attempt: Attempt<T>, delays: readonly number[]): Promise<ApiAnswer<T>> => {
    const [delay, ...rest] = delays;
    if (!attempt.transient || delay === undefined) return attempt.answer;
    await api.sleep(delay);
    return retry(await attemptDeployments<T>(api, worker, init), rest);
  };
  return retry(first, READ_RETRY_DELAYS_MS);
}

async function attemptDeployments<T>(
  api: Cloudflare,
  worker: string,
  init: DeploymentsCall,
): Promise<Attempt<T>> {
  const url = `${CLOUDFLARE_API}/accounts/${api.account}/workers/scripts/${encodeURIComponent(worker)}/deployments`;
  try {
    const response = await api.fetch(url, {
      method: init.method,
      headers: { authorization: `Bearer ${api.token}`, "content-type": "application/json" },
      body: init.method === "POST" ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMING.requestMs),
    });
    const envelope = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      errors?: readonly { code?: number; message?: string }[];
      result?: T;
    };
    if (response.ok && envelope.success === true) {
      return { answer: { ok: true, result: envelope.result as T }, transient: false };
    }
    const errors = envelope.errors ?? [];
    return {
      answer: {
        ok: false,
        codes: errors.flatMap((e) => (typeof e.code === "number" ? [e.code] : [])),
        reason: oneLine(
          errors.map((e) => `${e.message ?? "error"} [code: ${e.code ?? "none"}]`).join("; ") ||
            `Cloudflare answered ${response.status}`,
        ),
      },
      transient: response.status === 429 || response.status >= 500,
    };
  } catch (error) {
    return {
      answer: {
        ok: false,
        codes: [],
        reason: `no answer from the Cloudflare API: ${oneLine(error instanceof Error ? error.message : String(error))}`,
      },
      transient: true,
    };
  }
}

/** A Worker's deployments, newest first, as `wrangler rollback` orders them. */
export async function readDeployments(
  api: Cloudflare,
  worker: string,
): Promise<ApiAnswer<readonly Deployment[]>> {
  const answer = await deploymentsApi<{ deployments?: readonly Deployment[] }>(api, worker, {
    method: "GET",
  });
  if (!answer.ok) return answer;
  const deployments = answer.result.deployments ?? [];
  return {
    ok: true,
    result: deployments.toSorted((a, b) => b.created_on.localeCompare(a.created_on)),
  };
}

/** A Worker's custom domains, as `workerDomains` read them. */
export type WorkerDomains =
  | { readonly kind: "found"; readonly hosts: readonly string[] }
  | { readonly kind: "failed"; readonly reason: string };

/**
 * The custom domains `worker` holds now, sorted: none for a Worker that does
 * not exist yet. A read is tried again as a deployments read is. The reason
 * a read failed names the status and Cloudflare's error codes, never its
 * message.
 */
export async function workerDomains(api: Cloudflare, worker: string): Promise<WorkerDomains> {
  const url = `${CLOUDFLARE_API}/accounts/${api.account}/workers/domains?service=${encodeURIComponent(worker)}`;
  const attempt = async (): Promise<{
    readonly answer: WorkerDomains;
    readonly transient: boolean;
  }> => {
    try {
      const response = await api.fetch(url, {
        headers: { authorization: `Bearer ${api.token}` },
        signal: AbortSignal.timeout(TIMING.requestMs),
      });
      const envelope = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        errors?: readonly { code?: number; message?: string }[];
        result?: unknown;
      };
      const codes = (envelope.errors ?? []).flatMap((e) =>
        typeof e.code === "number" ? [e.code] : [],
      );
      if (response.ok && envelope.success === true && Array.isArray(envelope.result)) {
        const hosts = (envelope.result as { hostname?: unknown; service?: unknown }[]).flatMap(
          (domain) =>
            domain.service === worker && typeof domain.hostname === "string"
              ? [domain.hostname]
              : [],
        );
        return {
          answer: { kind: "found", hosts: [...new Set(hosts)].toSorted() },
          transient: false,
        };
      }
      if (codes.includes(NO_SUCH_WORKER)) {
        return { answer: { kind: "found", hosts: [] }, transient: false };
      }
      return {
        answer: {
          kind: "failed",
          reason: `Cloudflare answered ${response.status}${codes.length > 0 ? ` (codes ${codes.join(", ")})` : ""}`,
        },
        transient: response.status === 429 || response.status >= 500,
      };
    } catch {
      return {
        answer: { kind: "failed", reason: "no answer from the Cloudflare API" },
        transient: true,
      };
    }
  };
  const retry = async (delays: readonly number[]): Promise<WorkerDomains> => {
    const { answer, transient } = await attempt();
    const [delay, ...rest] = delays;
    if (!transient || delay === undefined) return answer;
    await api.sleep(delay);
    return retry(rest);
  };
  return retry(READ_RETRY_DELAYS_MS);
}

/**
 * What a rollback would restore, read before the first probe: the newest
 * deployment, which must be the one this job's stack deploy made, and the
 * version that served at 100% in the newest one before it — the choice
 * `wrangler rollback` makes. `refused` marks a plan that a deploy by something
 * else, or no deploy at all, made unsafe.
 */
export type RestorePlan =
  | { readonly ok: true; readonly newest: string; readonly version: string }
  | { readonly ok: false; readonly refused: boolean; readonly reason: string };

/**
 * What a rollback would restore, read before the first probe, judged by the
 * deployment the stack deploy made (SMOKE_DEPLOYMENT): never a Worker the
 * deploy left unchanged or could not read, never once another deployment has
 * replaced this run's, and otherwise the version that served at 100% in the
 * newest deployment before it.
 */
export function restorePlan(
  newestFirst: readonly Deployment[],
  deployment: string,
  worker: string,
): RestorePlan {
  if (deployment === "unchanged") {
    return { ok: false, refused: true, reason: `this run deployed nothing to ${worker}` };
  }
  if (deployment === "unknown") {
    return {
      ok: false,
      refused: true,
      reason: `the deployment this run made to ${worker} could not be read, so what to restore is not known`,
    };
  }
  const [newest, ...earlier] = newestFirst;
  if (newest === undefined) {
    return { ok: false, refused: false, reason: "the Worker has no deployments" };
  }
  if (newest.id !== deployment) {
    return {
      ok: false,
      refused: true,
      reason: `${worker} was deployed again since this run deployed ${deployment} (its newest deployment is ${newest.id})`,
    };
  }
  const before = earlier
    .map((d) => d.versions.find((v) => v.percentage === 100))
    .find((version) => version !== undefined);
  return before === undefined
    ? {
        ok: false,
        refused: false,
        reason: "no earlier version served all traffic — a first deploy has none",
      }
    : { ok: true, newest: newest.id, version: before.version_id };
}

type Rollback =
  | { readonly kind: "done"; readonly version: string }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "failed"; readonly reason: string };

async function rollBack(
  api: Cloudflare | string,
  worker: string,
  plan: RestorePlan | undefined,
  message: string,
): Promise<Rollback> {
  if (typeof api === "string") return { kind: "failed", reason: api };
  if (plan === undefined) return { kind: "failed", reason: "the deployments were never read" };
  if (!plan.ok) return { kind: plan.refused ? "refused" : "failed", reason: plan.reason };
  const now = await readDeployments(api, worker);
  if (!now.ok) return { kind: "failed", reason: `reading the deployments: ${now.reason}` };
  const newest = now.result[0]?.id;
  if (newest !== plan.newest) {
    return {
      kind: "refused",
      reason: `${worker} was deployed again during the check (deployment ${newest ?? "none"}), so the version to restore is no longer known`,
    };
  }
  const answer = await deploymentsApi<unknown>(api, worker, {
    method: "POST",
    body: {
      strategy: "percentage",
      versions: [{ version_id: plan.version, percentage: 100 }],
      annotations: { "workers/message": message },
    },
  });
  if (answer.ok) return { kind: "done", version: plan.version };
  if (answer.codes.includes(SECRETS_CHANGED)) {
    return {
      kind: "refused",
      reason: `the secrets of ${worker} changed since version ${plan.version} served, and restoring it would put the old values back (${answer.reason})`,
    };
  }
  return { kind: "failed", reason: answer.reason };
}

const PASSES_NEEDED = 2;

const MESSAGE_LIMIT = 120;

export function rollbackMessage(env: Readonly<Record<string, string | undefined>>): string {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT } = env;
  if (!GITHUB_REPOSITORY || !GITHUB_RUN_ID) {
    return `${ROLLBACK_MESSAGE_PREFIX} outside GitHub Actions`;
  }
  const server = GITHUB_SERVER_URL || "https://github.com";
  const attempt = GITHUB_RUN_ATTEMPT ? `/attempts/${GITHUB_RUN_ATTEMPT}` : "";
  return `${ROLLBACK_MESSAGE_PREFIX}: ${server}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}${attempt}`.slice(
    0,
    MESSAGE_LIMIT,
  );
}

const escapeData = (text: string) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

/**
 * A GitHub workflow command on one line, escaped as @actions/core escapes it,
 * so no text from an answer can end the line and start a command of its own.
 */
export function annotation(
  level: "error" | "warning" | "notice",
  message: string,
  title?: string,
): string {
  const property = (value: string) =>
    escapeData(value).replaceAll(":", "%3A").replaceAll(",", "%2C");
  return `::${level}${title === undefined ? "" : ` title=${property(title)}`}::${escapeData(message)}\n`;
}

export interface SmokeCheckInput {
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly out: (text: string) => void;
  /** The host holds, PRODUCTION_HOST_HOLDS unless a test passes its own. */
  readonly holds?: readonly HostHold[];
}

async function checkHeld(held: {
  readonly surface: string;
  readonly worker: string;
  readonly hold: HostHold;
  readonly input: SmokeCheckInput;
}): Promise<number> {
  const { surface, worker, hold, input } = held;
  const label = `${surface} (production)`;
  const holding = `${hold.host} is held off ${worker} by PRODUCTION_HOST_HOLDS in ${HOST_HOLDS_FILE}`;
  const summary = (line: string) => {
    if (input.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(input.env.GITHUB_STEP_SUMMARY, `- **${label}**: ${line}\n`);
    }
  };
  const fail = (message: string): number => {
    input.out(annotation("error", `${label}: ${message}`));
    summary(message);
    return 1;
  };
  const api = cloudflareCredentials(input.env, input.fetch, input.sleep);
  if (typeof api === "string") {
    return fail(
      `${holding}, but ${api}, so the check cannot read that no custom domain of the Worker is that host.`,
    );
  }
  const domains = await workerDomains(api, worker);
  if (domains.kind === "failed") {
    return fail(`${holding}, but its custom domains could not be read: ${domains.reason}.`);
  }
  if (domains.hosts.includes(hold.host)) {
    return fail(
      `${worker} still serves ${hold.host}, which PRODUCTION_HOST_HOLDS in ${HOST_HOLDS_FILE} holds off: take it off the Worker in the Cloudflare dashboard. Nothing was rolled back.`,
    );
  }
  const line = `${holding} (${hold.reason}), and no custom domain of the Worker is that host, so there is nothing to probe.`;
  input.out(annotation("notice", `${label}: ${line}`));
  summary(line);
  return 0;
}

const isWorkerSurface = (value: string): value is WorkerSurface =>
  Object.hasOwn(SMOKE_TARGETS, value);

function isHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value;
  } catch {
    return false;
  }
}

interface Checked {
  readonly worker: string;
  readonly probes: readonly Probe[];
  readonly access: boolean;
  readonly gate: Probe | undefined;
}

type Round = readonly Outcome[];

export async function runSmokeCheck(input: SmokeCheckInput): Promise<number> {
  const { env, out } = input;
  const usage = (message: string): number => {
    out(annotation("error", `smoke-check: ${message}`));
    return 2;
  };

  if (input.args.length !== 2) return usage("usage: smoke-check.ts <surface> <tier>");
  const [surface = "", tier = ""] = input.args;
  if (!isWorkerSurface(surface)) {
    return usage(
      `'${surface}' is not a surface; use one of ${Object.keys(SMOKE_TARGETS).join(", ")}`,
    );
  }
  if (tier !== "dev" && tier !== "production")
    return usage(`tier must be dev or production, not '${tier}'`);
  const budgetMs = TIMING.budgetMs;

  const site = tier === "production" ? productionTarget(surface) : undefined;
  const holds = input.holds ?? PRODUCTION_HOST_HOLDS;
  const hold =
    site === undefined ? undefined : holds.find((candidate) => candidate.site === surface);
  if (site !== undefined && hold !== undefined) {
    return checkHeld({ surface, worker: site.worker, hold, input });
  }

  const origin = (name: string): string | undefined => {
    const value = env[name] ?? "";
    return isHttpsOrigin(value) ? value : undefined;
  };
  const badOrigin = (name: string): number =>
    usage(
      env[name] === undefined || env[name] === ""
        ? `${name} is not set: the stack job passes each check of a Worker it deploys its origin`
        : `${name} must be an https:// origin with no path, query or trailing slash, not '${oneLine(env[name] ?? "", 100)}'`,
    );

  const readDeployment = (): string | number => {
    const value = env.SMOKE_DEPLOYMENT ?? "";
    if (value !== "unchanged" && value !== "unknown" && !DEPLOYMENT_ID.test(value)) {
      return usage(
        `SMOKE_DEPLOYMENT must be the deployment id worker-deployments.ts compare wrote, 'unchanged' or 'unknown', not '${oneLine(value, 100)}'`,
      );
    }
    return value;
  };

  let checked: Checked;
  let deployment: string;
  if (tier === "production") {
    if (site === undefined) return usage(`${surface} has no production Worker`);
    const productionOrigin = origin("SMOKE_ORIGIN");
    if (productionOrigin === undefined) return badOrigin("SMOKE_ORIGIN");
    const marketing = site.needsMarketing ? origin("SMOKE_MARKETING_ORIGIN") : undefined;
    if (site.needsMarketing && marketing === undefined) return badOrigin("SMOKE_MARKETING_ORIGIN");
    const found = readDeployment();
    if (typeof found === "number") return found;
    deployment = found;
    checked = {
      worker: site.worker,
      probes: site.probes(
        marketing === undefined
          ? { origin: productionOrigin }
          : {
              origin: productionOrigin,
              marketing,
              countsVisits: (env.PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN ?? "").trim() !== "",
            },
      ),
      access: false,
      gate: undefined,
    };
  } else {
    const target = devTarget(surface);
    if (target === undefined) return usage(`${surface} has no dev Worker`);
    const devOrigin = origin("SMOKE_ORIGIN");
    if (devOrigin === undefined) return badOrigin("SMOKE_ORIGIN");
    const marketing = target.needsMarketing ? origin("SMOKE_MARKETING_ORIGIN") : undefined;
    if (target.needsMarketing && marketing === undefined)
      return badOrigin("SMOKE_MARKETING_ORIGIN");
    const found = readDeployment();
    if (typeof found === "number") return found;
    deployment = found;
    checked = {
      worker: target.worker,
      probes: target.probes(
        marketing === undefined ? { origin: devOrigin } : { origin: devOrigin, marketing },
      ),
      access: target.access,
      gate: target.access ? accessGate(devOrigin) : undefined,
    };
  }

  const bearers = new Map<string, string>();
  for (const { bearer } of checked.probes) {
    if (bearer === undefined) continue;
    const value = env[bearer] ?? "";
    if (value === "") {
      return usage(
        `${bearer} is not set: ${surface}'s probes send it as a bearer, so the job passes it from its Environment`,
      );
    }
    bearers.set(bearer, value);
  }

  const label = `${surface} (${tier})`;
  const workflow = tier === "production" ? "Production release" : "Deploy";
  const summary = (line: string) => {
    if (env.GITHUB_STEP_SUMMARY) {
      appendFileSync(env.GITHUB_STEP_SUMMARY, `- **${label}**: ${line}\n`);
    }
  };
  const accessId = env.CF_ACCESS_CLIENT_ID ?? "";
  const accessSecret = env.CF_ACCESS_CLIENT_SECRET ?? "";
  const accessToken = accessId !== "" && accessSecret !== "";
  const headers: Record<string, string> = {};
  if (checked.access && accessToken) {
    headers["cf-access-client-id"] = accessId;
    headers["cf-access-client-secret"] = accessSecret;
  }
  if (deployment === "unknown") {
    out(
      annotation(
        "warning",
        `${label}: the deployment this run made to ${checked.worker} could not be read, so the check probes it but rolls nothing back.`,
      ),
    );
  }

  const unreadableUnchanged = (reason: string): number => {
    out(
      annotation(
        "error",
        `${label}: this run deployed nothing to ${checked.worker}, and its deployment history could not be read (${reason}), so the check cannot tell whether an earlier smoke check restored ${checked.worker}. Not probed and not rolled back; dispatch ${workflow} to check it again.`,
        "Smoke check failed",
      ),
    );
    summary("this run deployed nothing, and the deployment history could not be read; not probed.");
    return 1;
  };

  const api = cloudflareCredentials(env, input.fetch, input.sleep);
  if (deployment === "unchanged" && typeof api === "string") return unreadableUnchanged(api);
  let plan: RestorePlan | undefined;
  if (typeof api !== "string") {
    {
      const deployments = await readDeployments(api, checked.worker);
      if (deployment === "unchanged" && !deployments.ok) {
        return unreadableUnchanged(deployments.reason);
      }
      const [newest] = deployments.ok ? deployments.result : [];
      if (deployment === "unchanged" && newest !== undefined && isSmokeRollback(newest)) {
        out(
          annotation(
            "error",
            `${label}: an earlier smoke check restored ${checked.worker}, and this run deployed nothing over it, so it does not serve what this commit declares. The next run sees that rollback and re-uploads the Worker with --force; dispatch ${workflow} to run it now.`,
            "Smoke check failed",
          ),
        );
        summary(
          "an earlier smoke check's rollback still serves, and this run deployed nothing over it; not probed.",
        );
        return 1;
      }
      if (!deployments.ok) {
        plan = {
          ok: false,
          refused: false,
          reason: `reading the deployments before the check: ${deployments.reason}`,
        };
      } else {
        plan = restorePlan(deployments.result, deployment, checked.worker);
      }
    }
  }

  const probes: Probe[] = [...checked.probes];
  if (checked.gate !== undefined) probes.push(checked.gate);
  const ask = (): Promise<Round> =>
    Promise.all(
      probes.map((probe) =>
        probeOnce(probe, {
          fetch: input.fetch,
          headers:
            probe.expects.kind === "access"
              ? {}
              : probe.bearer === undefined
                ? headers
                : { ...headers, authorization: `Bearer ${bearers.get(probe.bearer) ?? ""}` },
          access: checked.access,
          timeoutMs: TIMING.requestMs,
        }),
      ),
    );
  const passed = (round: Round) => round.every((outcome) => outcome.kind === "pass");

  const start = input.now();
  const check = async (
    rounds: number,
    streak: number,
  ): Promise<{ readonly healthy: boolean; readonly rounds: number; readonly last: Round }> => {
    const round = await ask();
    const next = passed(round) ? streak + 1 : 0;
    if (next >= PASSES_NEEDED) return { healthy: true, rounds: rounds + 1, last: round };
    if (next === 0 && input.now() - start + TIMING.intervalMs > budgetMs) {
      return { healthy: false, rounds: rounds + 1, last: round };
    }
    await input.sleep(TIMING.intervalMs);
    return check(rounds + 1, next);
  };
  const result = await check(0, 0);
  if (result.healthy) {
    out(`Smoke check passed: ${label}, ${probes.length} probes, ${result.rounds} rounds.\n`);
    return 0;
  }

  const { last } = result;
  const failures = probes.flatMap((probe, index) => {
    const outcome = last[index];
    return outcome === undefined || outcome.kind === "pass" ? [] : [{ probe, outcome }];
  });
  for (const { probe, outcome } of failures) {
    out(annotation("error", `${probe.url}: ${outcome.reason}`));
  }
  if (checked.access && failures.some(({ outcome }) => outcome.kind === "blocked")) {
    out(
      annotation(
        "error",
        accessToken
          ? `${label}: Cloudflare answered in the Worker's place. Check that CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET on this Environment hold a service token the Access application allows.`
          : `${label}: Cloudflare answered in the Worker's place, and CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET are not both set on this Environment. A host behind Cloudflare Access needs that service token for its check.`,
        "Cloudflare Access",
      ),
    );
  }

  if (failures.some(({ outcome }) => outcome.kind === "open")) {
    out(
      annotation(
        "error",
        `${label}: ${checked.gate?.url ?? "/"} answered a request with no service token without Cloudflare Access's sign-in, so the host may be open to anyone. Check that a dev Access application covers this host. The Worker is not what failed, so this never rolls it back.`,
        "Cloudflare Access",
      ),
    );
  }

  if (!failures.some(({ outcome }) => outcome.kind === "wrong")) {
    const accessOnly = failures.every(({ outcome }) => outcome.kind === "open");
    out(
      annotation(
        "error",
        accessOnly
          ? `${label}: the Worker answers as a working one does, but Cloudflare Access does not guard its host — not rolling back.`
          : `${label} did not answer as a working Worker does within ${budgetMs / 1000} s, but the Worker never answered wrongly — not rolling back. See the probes above.`,
        "Smoke check failed",
      ),
    );
    summary(
      accessOnly
        ? "the Worker answers as it should, but Cloudflare Access does not guard its host; not rolled back."
        : "smoke check failed without a wrong answer from the Worker; not rolled back.",
    );
    return 1;
  }

  out(
    annotation(
      "error",
      `${label} answered wrongly for ${budgetMs / 1000} s; rolling the Worker back.`,
      "Smoke check failed",
    ),
  );
  const rollback = await rollBack(api, checked.worker, plan, rollbackMessage(env));
  const lookFirst = `Check what ${checked.worker} serves (its Deployments tab) before acting.`;
  const byHand =
    plan?.ok !== true
      ? lookFirst
      : `${lookFirst} The version that served before this deploy is ${plan.version}.`;
  if (rollback.kind === "refused") {
    out(annotation("error", `Not rolled back: ${rollback.reason}. ${byHand}`, "Rollback refused"));
    summary(`smoke check failed; rollback refused: ${rollback.reason}.`);
    return 1;
  }
  if (rollback.kind === "failed") {
    out(
      annotation("error", `The rollback failed: ${rollback.reason}. ${byHand}`, "Rollback failed"),
    );
    summary(`smoke check failed, and the rollback failed: ${rollback.reason}.`);
    return 1;
  }

  await input.sleep(TIMING.intervalMs);
  const after = await ask();
  const restored = after.slice(0, checked.probes.length);
  if (passed(restored)) {
    out(
      annotation(
        "notice",
        `${label} rolled back to version ${rollback.version}; the restored version answers healthy.`,
      ),
    );
    summary("smoke check failed; rolled back, and the restored version answers healthy.");
  } else {
    out(
      annotation(
        "error",
        `${label} rolled back to version ${rollback.version}, and the restored version is still failing: the cause is not this deploy's code (a secret, a binding, D1, an upstream).`,
        "Still failing after rollback",
      ),
    );
    summary("smoke check failed; rolled back, and the restored version is still failing.");
  }
  return 1;
}

if (import.meta.main) {
  const code = await runSmokeCheck({
    args: process.argv.slice(2),
    env: process.env,
    fetch,
    now: () => Date.now(),
    sleep: (ms) => Bun.sleep(ms),
    out: (text) => process.stdout.write(text),
  });
  process.exit(code);
}
