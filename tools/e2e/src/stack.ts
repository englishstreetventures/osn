import { resolve } from "node:path";

import {
  CHANGE_NOTICE_SECRET,
  CHANGE_NOTICES_FILE,
  CIRE_INTERNAL_REVOKE_SECRET,
  CIRE_OIDC,
  CIRE_RSVP_DEADLINE,
  CLOCK_T0,
  DB_FILES,
  DEV_LOGIN_SECRET,
  E2E_RESEND_KEY,
  INTERNAL_SERVICE_SECRET,
  ORIGINS,
  OSN_ARC_KID_SECRET,
  PORTS,
  PULSE_OIDC,
  REPO_ROOT,
  STATE_DIR,
  TURNSTILE_TEST_SITEKEY,
  STRIPE_CONNECT_WEBHOOK_SECRET,
  type AppName,
} from "./config";
import type { CireArcKey } from "./seed";

export const CLOCK_MODULE = resolve(import.meta.dirname, "clock.mjs");

const WRANGLER = resolve(REPO_ROOT, "node_modules/.bin/wrangler");

/** Where Wrangler finds Musubi's build and how it serves it. */
export const MUSUBI_WRANGLER_CONFIG = resolve(
  import.meta.dirname,
  "../musubi-social.wrangler.jsonc",
);

/**
 * The only variables a child inherits from the shell that starts the suite.
 * Everything else (a developer's `OSN_DATABASE_URL`, `OSN_ENV`, Turnstile keys,
 * `NODE_ENV=test`, an agent marker that sends `astro dev` to the background)
 * stays out, so a run on a laptop and a run in CI see the same environment.
 */
export const INHERITED_ENV = [
  "PATH",
  "HOME",
  "USER",
  "LANG",
  "TMPDIR",
  "BUN_INSTALL",
  "CI",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
] as const;

/** An API's `src/local.ts`, on the suite clock, ignoring the package's `.env` files. */
export const API_COMMAND = [
  "bun",
  "--no-env-file",
  "--preload",
  CLOCK_MODULE,
  "src/local.ts",
] as const;

export interface AppSpec {
  readonly name: AppName;
  /** Package directory, relative to the repository root. */
  readonly dir: string;
  /** Run to completion, in `dir` with `env`, before `command` starts; a failure stops the run. */
  readonly build?: readonly string[];
  readonly command: readonly string[];
  /** Polled until it answers with any status below 500: the server is listening and serving. */
  readonly readyUrl: string;
  readonly env: Readonly<Record<string, string>>;
}

/** The environment a child process starts with. */
export interface ChildEnv {
  [name: string]: string;
}

/** Variables every child gets: the shared clock, no CAPTCHA and no visit count. */
export function baseEnv(
  shell: Readonly<Record<string, string | undefined>>,
  realStart: number,
): ChildEnv {
  const env: ChildEnv = {};
  for (const key of INHERITED_ENV) {
    const value = shell[key];
    if (value !== undefined) env[key] = value;
  }
  return {
    ...env,
    PORTLESS: "0",
    E2E_CLOCK_T0: String(CLOCK_T0),
    E2E_CLOCK_R0: String(realStart),
    NODE_OPTIONS: `--import ${CLOCK_MODULE}`,
    ASTRO_DEV_BACKGROUND: "1",
    ASTRO_TELEMETRY_DISABLED: "1",
    WRANGLER_SEND_METRICS: "false",
    TURNSTILE_SECRET_KEY: "",
    VITE_TURNSTILE_SITEKEY: "",
    PUBLIC_TURNSTILE_SITEKEY: "",
    PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN: "",
  };
}

const API_HOSTNAME = "127.0.0.1";

const CIRE_STRIPE_KEY = "e2e-placeholder-no-stripe-account";

const CIRE_WEB_ORIGINS = [ORIGINS.cireInvites, ORIGINS.cireHost, ORIGINS.cireVendor].join(",");

/**
 * What cire-api holds in the run against Stripe's test mode
 * (`src/stripe-test-mode-launcher.ts`) in place of the stand-in's settings: the
 * sandbox's test key and the signing secret `stripe listen` printed.
 */
export interface StripeTestModeSettings {
  readonly secretKey: string;
  readonly webhookSecret: string;
}

function cireStripeEnv(testMode: StripeTestModeSettings | undefined): AppSpec["env"] {
  if (testMode !== undefined) {
    return { STRIPE_SECRET_KEY: testMode.secretKey, STRIPE_WEBHOOK_SECRET: testMode.webhookSecret };
  }
  return {
    STRIPE_SECRET_KEY: CIRE_STRIPE_KEY,
    STRIPE_API_URL: ORIGINS.stripe,
    STRIPE_CONNECT_URL: ORIGINS.stripe,
    STRIPE_WEBHOOK_SECRET: STRIPE_CONNECT_WEBHOOK_SECRET,
    STRIPE_CONNECT_CLIENT_ID: "ca_e2eStandIn",
  };
}

/**
 * Boot order matters: pulse-api registers its service key with osn-api once, at
 * start. `cireArc` is cire-api's ARC key, which `seedOsn` registered with
 * osn-api; without it cire-api finds no owner's address, mails no owner and
 * adds nobody to a wedding by handle.
 * `stripeTestMode` replaces cire-api's Stripe settings (`cireStripeEnv`).
 * The billing and support Workers run off the suite clock: workerd and the
 * Stripe the first talks to read the real one, and no flow compares their times
 * with the suite's. cire-api stamps a ticket with its database's clock, which
 * is the real one too.
 */
export function appSpecs(cireArc?: CireArcKey, stripeTestMode?: StripeTestModeSettings): AppSpec[] {
  const ownerAddresses: Record<string, string> = {};
  if (cireArc) {
    ownerAddresses.OSN_API_URL = ORIGINS.osnApi;
    ownerAddresses.CIRE_API_ARC_KEY_ID = cireArc.keyId;
    ownerAddresses.CIRE_API_ARC_PRIVATE_KEY = cireArc.privateJwk;
  }
  return [
    {
      name: "osnApi",
      dir: "osn/api",
      command: API_COMMAND,
      readyUrl: `${ORIGINS.osnApi}/.well-known/jwks.json`,
      env: {
        PORT: String(PORTS.osnApi),
        OSN_LOCAL_HOSTNAME: API_HOSTNAME,
        OSN_ENV: "local",
        OSN_DATABASE_URL: DB_FILES.osn,
        OSN_ISSUER_URL: ORIGINS.osnApi,
        OSN_RP_ID: "localhost",
        OSN_RP_NAME: "Musubi",
        OSN_ORIGIN: [ORIGINS.musubi, ORIGINS.pulseWeb].join(","),
        OSN_CORS_ORIGIN: [ORIGINS.musubi, ORIGINS.pulseWeb].join(","),
        INTERNAL_SERVICE_SECRET,
        OSN_ARC_KID_SECRET,
        PULSE_API_URL: ORIGINS.pulseApi,
        RESEND_API_KEY: E2E_RESEND_KEY,
        RESEND_API_URL: ORIGINS.mail,
        OSN_EMAIL_FROM: "Musubi <no-reply@e2e.test>",
        OSN_CHANGE_NOTICE_SECRET: CHANGE_NOTICE_SECRET,
        OSN_CHANGE_NOTICES_FILE: CHANGE_NOTICES_FILE,
        DEV_LOGIN_SECRET,
        DEV_LOGIN_RETURN_ORIGINS: ORIGINS.cireHost,
        BILLING_HTTP_URL: ORIGINS.billing,
        SUPPORT_HTTP_URL: ORIGINS.support,
        CIRE_API_URL: ORIGINS.cireApi,
        CIRE_INTERNAL_REVOKE_SECRET,
        CIRE_OIDC_CLIENT_ID: CIRE_OIDC.clientId,
        CIRE_ORGANISER_ORIGIN: ORIGINS.cireHost,
        OSN_DELETION_SWEEPER_INTERVAL_MS: "2000",
        OSN_E2E_CLIENT_ADDRESS: "1",
      },
    },
    {
      name: "osnApiEvt",
      dir: "osn/api",
      command: API_COMMAND,
      readyUrl: `${ORIGINS.osnApiEvt}/.well-known/jwks.json`,
      env: {
        PORT: String(PORTS.osnApiEvt),
        OSN_LOCAL_HOSTNAME: API_HOSTNAME,
        OSN_ENV: "local",
        OSN_DATABASE_URL: DB_FILES.osnEvt,
        OSN_ISSUER_URL: ORIGINS.osnApiEvt,
        OSN_RP_ID: "localhost",
        OSN_RP_NAME: "Musubi",
        OSN_ORIGIN: ORIGINS.musubi,
        OSN_CORS_ORIGIN: ORIGINS.musubi,
        INTERNAL_SERVICE_SECRET,
        RESEND_API_KEY: E2E_RESEND_KEY,
        RESEND_API_URL: ORIGINS.mail,
        OSN_EMAIL_FROM: "Musubi <no-reply@e2e.test>",
        OSN_EMAIL_VERIFICATION_API: "on",
        OSN_EMAIL_VERIFICATION_EMULATOR_URL: `http://127.0.0.1:${PORTS.issuer}`,
      },
    },
    {
      name: "pulseApi",
      dir: "pulse/api",
      command: API_COMMAND,
      readyUrl: `${ORIGINS.pulseApi}/`,
      env: {
        PORT: String(PORTS.pulseApi),
        PULSE_LOCAL_HOSTNAME: API_HOSTNAME,
        OSN_ENV: "local",
        PULSE_DATABASE_URL: DB_FILES.pulse,
        OSN_API_URL: ORIGINS.osnApi,
        OSN_ISSUER_URL: ORIGINS.osnApi,
        OSN_JWKS_URL: `${ORIGINS.osnApi}/.well-known/jwks.json`,
        PULSE_API_ORIGIN: ORIGINS.pulseApi,
        PULSE_CORS_ORIGIN: ORIGINS.pulseWeb,
        PULSE_LOGIN_URL: ORIGINS.pulseWeb,
        OSN_OIDC_CLIENT_ID: PULSE_OIDC.clientId,
        OSN_OIDC_CLIENT_SECRET: PULSE_OIDC.secret,
        INTERNAL_SERVICE_SECRET,
        OSN_ARC_KID_SECRET,
      },
    },
    {
      name: "cireApi",
      dir: "cire/api",
      command: API_COMMAND,
      readyUrl: `${ORIGINS.cireApi}/`,
      env: {
        PORT: String(PORTS.cireApi),
        CIRE_LOCAL_HOSTNAME: API_HOSTNAME,
        CIRE_LOCAL_DB_PATH: DB_FILES.cire,
        CIRE_E2E_RSVP_DEADLINE: CIRE_RSVP_DEADLINE,
        CIRE_E2E_REGISTRY: "1",
        CIRE_E2E_CLIENT_ADDRESS: "1",
        CIRE_E2E_UNMETERED_CHANGES: "1",
        CIRE_E2E_ORGANISER: "1",
        WEB_ORIGIN: CIRE_WEB_ORIGINS,
        OSN_ISSUER_URL: ORIGINS.osnApi,
        OSN_JWKS_URL: `${ORIGINS.osnApi}/.well-known/jwks.json`,
        CIRE_API_ORIGIN: ORIGINS.cireApi,
        CIRE_OIDC_CLIENT_ID: CIRE_OIDC.clientId,
        CIRE_OIDC_CLIENT_SECRET: CIRE_OIDC.secret,
        ...cireStripeEnv(stripeTestMode),
        RESEND_API_KEY: E2E_RESEND_KEY,
        RESEND_API_URL: ORIGINS.mail,
        ...ownerAddresses,
        CIRE_INTERNAL_REVOKE_SECRET,
        OSN_ARC_KID_SECRET,
        VENDOR_BILLING_ENFORCED: "true",
        BILLING_HTTP_URL: ORIGINS.billing,
        SUPPORT_HTTP_URL: ORIGINS.support,
        SUPPORT_OPEN: "true",
        WEDDING_UPGRADES_ENABLED: "true",
        CIRE_LOCAL_VENDOR_CHAT: "true",
        ZAP_API_URL: ORIGINS.zap,
      },
    },
    {
      name: "cireApiKeyOnly",
      dir: "cire/api",
      command: API_COMMAND,
      readyUrl: `${ORIGINS.cireApiKeyOnly}/`,
      env: {
        PORT: String(PORTS.cireApiKeyOnly),
        CIRE_LOCAL_HOSTNAME: API_HOSTNAME,
        CIRE_LOCAL_DB_PATH: DB_FILES.cireKeyOnly,
        CIRE_E2E_REGISTRY: "1",
        WEB_ORIGIN: CIRE_WEB_ORIGINS,
        STRIPE_SECRET_KEY: CIRE_STRIPE_KEY,
        STRIPE_API_URL: ORIGINS.stripe,
        STRIPE_CONNECT_URL: ORIGINS.stripe,
      },
    },
    {
      name: "billing",
      dir: "tools/local-billing",
      command: ["bun", "--no-env-file", "src/main.ts"],
      readyUrl: `${ORIGINS.billing}/__local/calls`,
      env: {
        BILLING_LOCAL_HOST: API_HOSTNAME,
        BILLING_LOCAL_PORT: String(PORTS.billing),
        BILLING_LOCAL_STATE: resolve(STATE_DIR, "billing"),
        BILLING_LOCAL_CRON: "off",
        BILLING_RETURN_ORIGINS: ORIGINS.cireVendor,
        BILLING_PURCHASE_RETURN_ORIGINS: ORIGINS.cireHost,
        BILLING_EVENTS_URL: `http://${API_HOSTNAME}:${PORTS.cireApi}`,
      },
    },
    {
      name: "support",
      dir: "tools/local-support",
      command: ["bun", "--no-env-file", "src/main.ts"],
      readyUrl: `${ORIGINS.support}/search`,
      env: {
        SUPPORT_LOCAL_PORT: String(PORTS.support),
        SUPPORT_LOCAL_STATE: resolve(STATE_DIR, "support"),
      },
    },
    {
      name: "musubi",
      dir: "musubi/social",
      build: ["bun", "run", "build"],
      command: [
        WRANGLER,
        "dev",
        "--config",
        MUSUBI_WRANGLER_CONFIG,
        "--port",
        String(PORTS.musubi),
        "--ip",
        "localhost",
        // WARNING: unset, Wrangler and cire invites' astro dev both pick an inspector port from 9229 and can take the same one, and Musubi exits with "Address already in use".
        "--inspector-port",
        "0",
        "--show-interactive-dev-session=false",
      ],
      readyUrl: `${ORIGINS.musubi}/`,
      env: {
        VITE_OSN_ISSUER_URL: ORIGINS.osnApi,
        VITE_TURNSTILE_SITEKEY: TURNSTILE_TEST_SITEKEY,
      },
    },
    {
      name: "pulseWeb",
      dir: "pulse/web",
      command: ["bun", "run", "dev:app"],
      readyUrl: `${ORIGINS.pulseWeb}/`,
      env: {
        PORT: String(PORTS.pulseWeb),
        VITE_API_URL: ORIGINS.pulseApi,
        VITE_OSN_ISSUER_URL: ORIGINS.osnApi,
      },
    },
    {
      name: "cireInvites",
      dir: "cire/invites",
      command: ["bun", "run", "dev:app", "--ignore-lock"],
      readyUrl: `${ORIGINS.cireInvites}/`,
      env: {
        PORT: String(PORTS.cireInvites),
        PUBLIC_API_URL: ORIGINS.cireApi,
        PUBLIC_MARKETING_URL: ORIGINS.cireLanding,
      },
    },
    {
      name: "cireHost",
      dir: "cire/host",
      command: ["bun", "run", "dev:app", "--ignore-lock"],
      readyUrl: `${ORIGINS.cireHost}/login`,
      env: {
        PORT: String(PORTS.cireHost),
        PUBLIC_CIRE_API_URL: ORIGINS.cireApi,
        PUBLIC_CIRE_WEB_URL: ORIGINS.cireInvites,
        PUBLIC_MARKETING_URL: ORIGINS.cireLanding,
        PUBLIC_OSN_ACCOUNT_URL: ORIGINS.musubi,
      },
    },
    {
      name: "cireLanding",
      dir: "cire/landing",
      build: ["bunx", "--bun", "astro", "build"],
      command: [
        "bunx",
        "--bun",
        "astro",
        "preview",
        "--port",
        String(PORTS.cireLanding),
        "--ignore-lock",
      ],
      readyUrl: `${ORIGINS.cireLanding}/privacy`,
      env: {},
    },
    {
      name: "cireVendor",
      dir: "cire/vendor",
      command: ["bun", "run", "dev:app", "--ignore-lock"],
      readyUrl: `${ORIGINS.cireVendor}/`,
      env: {
        PORT: String(PORTS.cireVendor),
        PUBLIC_CIRE_API_URL: ORIGINS.cireApi,
        PUBLIC_OSN_ACCOUNT_URL: ORIGINS.musubi,
      },
    },
  ];
}

export function appDir(spec: AppSpec): string {
  return resolve(REPO_ROOT, spec.dir);
}
