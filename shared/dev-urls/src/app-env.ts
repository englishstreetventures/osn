import { DEV_APPS, devOriginList, devRpId, devUrls, type DevAppId, type DevEnv } from "./index";

type Urls = Record<DevAppId, string>;

const portlessHttps = (url: string): boolean => {
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && hostname.endsWith(".localhost");
};

// WARNING: cire-api and osn-api refuse any other origin in AI_HTTP_URL and do not start.
const localAiUrl = (urls: Urls): Record<string, string> => {
  const url = urls["@tools/local-ai"];
  return portlessHttps(url) ? { AI_HTTP_URL: url } : {};
};

// WARNING: cire-api and osn-api refuse any other origin in SUPPORT_HTTP_URL and do not start.
const localSupportUrl = (urls: Urls): Record<string, string> => {
  const url = urls["@tools/local-support"];
  return portlessHttps(url) ? { SUPPORT_HTTP_URL: url } : {};
};

const openSupport = (urls: Urls): Record<string, string> => {
  const local = localSupportUrl(urls);
  return local.SUPPORT_HTTP_URL === undefined ? local : { ...local, SUPPORT_OPEN: "true" };
};

// WARNING: cire-api and osn-api refuse any other origin in BILLING_HTTP_URL and do not start.
const localBillingUrl = (urls: Urls): Record<string, string> => {
  const url = urls["@tools/local-billing"];
  return portlessHttps(url) ? { BILLING_HTTP_URL: url } : {};
};

const weddingUpgrades = (urls: Urls): Record<string, string> =>
  portlessHttps(urls["@tools/local-billing"]) ? { WEDDING_UPGRADES_ENABLED: "true" } : {};

// WARNING: the local billing Worker refuses any other origin in BILLING_EVENTS_URL and does not start.
const billingEventsUrl = (urls: Urls): Record<string, string> => {
  const url = urls["@cire/api"];
  return portlessHttps(url) ? { BILLING_EVENTS_URL: url } : {};
};

/**
 * Keyed by package name; each entry returns the env vars that app needs.
 *
 * When adding a variable here, check the consumer actually reads that exact
 * name — every one of them has a `?? "http://localhost:<port>"` default, so a
 * typo does not throw, it just leaves that one hop pointing at a dead port.
 */
export const DEV_ENV = {
  "@osn/api": (urls: Urls, self: DevAppId, env: DevEnv) => {
    const browsers = devOriginList(
      ["@musubi/social", "@pulse/web", "@cire/invites", "@cire/host", "@cire/vendor"],
      self,
      env,
    );
    return {
      OSN_ISSUER_URL: urls["@osn/api"],
      OSN_RP_ID: devRpId(self, env),
      OSN_ORIGIN: browsers,
      OSN_CORS_ORIGIN: browsers,
      DEV_LOGIN_RETURN_ORIGINS: devOriginList(
        ["@musubi/social", "@cire/host", "@cire/vendor", "@cire/invites"],
        self,
        env,
      ),
      PULSE_API_URL: urls["@pulse/api"],
      ZAP_API_URL: urls["@zap/api"],
      CIRE_API_URL: urls["@cire/api"],
      ...localBillingUrl(urls),
      ...localAiUrl(urls),
      ...localSupportUrl(urls),
    };
  },
  "@cire/api": (urls: Urls, self: DevAppId, env: DevEnv) => ({
    WEB_ORIGIN: devOriginList(["@cire/invites", "@cire/host", "@cire/vendor"], self, env),
    MARKETING_ORIGIN: urls["@cire/landing"],
    OSN_ISSUER_URL: urls["@osn/api"],
    OSN_JWKS_URL: `${urls["@osn/api"]}/.well-known/jwks.json`,
    CIRE_API_ORIGIN: urls["@cire/api"],
    ZAP_API_URL: urls["@zap/api"],
    ...localBillingUrl(urls),
    ...localAiUrl(urls),
    ...openSupport(urls),
    ...weddingUpgrades(urls),
  }),
  "@pulse/api": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    OSN_ISSUER_URL: urls["@osn/api"],
    OSN_JWKS_URL: `${urls["@osn/api"]}/.well-known/jwks.json`,
    OSN_API_URL: urls["@osn/api"],
    PULSE_API_ORIGIN: urls["@pulse/api"],
    PULSE_CORS_ORIGIN: urls["@pulse/web"],
    PULSE_LOGIN_URL: `${urls["@pulse/web"]}/`,
  }),
  "@zap/api": (urls: Urls, self: DevAppId, env: DevEnv) => ({
    OSN_API_URL: urls["@osn/api"],
    OSN_ISSUER_URL: urls["@osn/api"],
    OSN_JWKS_URL: `${urls["@osn/api"]}/.well-known/jwks.json`,
    ZAP_CORS_ORIGIN: devOriginList(["@pulse/web", "@musubi/social"], self, env),
  }),
  "@musubi/social": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    VITE_OSN_ISSUER_URL: urls["@osn/api"],
  }),
  "@musubi/landing": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    PUBLIC_APP_URL: urls["@musubi/social"],
  }),
  "@pulse/web": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    VITE_API_URL: urls["@pulse/api"],
    VITE_OSN_ISSUER_URL: urls["@osn/api"],
  }),
  "@pulse/landing": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    PUBLIC_APP_URL: urls["@pulse/web"],
  }),
  "@cire/invites": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    PUBLIC_API_URL: urls["@cire/api"],
    PUBLIC_MARKETING_URL: urls["@cire/landing"],
    PUBLIC_SITE_URL: urls["@cire/invites"],
  }),
  "@cire/host": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    PUBLIC_API_URL: urls["@cire/api"],
    PUBLIC_CIRE_API_URL: urls["@cire/api"],
    PUBLIC_CIRE_WEB_URL: urls["@cire/invites"],
    PUBLIC_MARKETING_URL: urls["@cire/landing"],
    PUBLIC_OSN_ACCOUNT_URL: urls["@musubi/social"],
  }),
  "@cire/vendor": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    PUBLIC_API_URL: urls["@cire/api"],
    PUBLIC_CIRE_API_URL: urls["@cire/api"],
    PUBLIC_OSN_ACCOUNT_URL: urls["@musubi/social"],
  }),
  "@cire/landing": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    PUBLIC_ORGANISER_URL: urls["@cire/host"],
    PUBLIC_DEMO_INVITE_URL: urls["@cire/invites"],
  }),
  "@tools/local-billing": (urls: Urls, _self: DevAppId, _env: DevEnv) => ({
    BILLING_RETURN_ORIGINS: urls["@cire/vendor"],
    BILLING_PURCHASE_RETURN_ORIGINS: urls["@cire/host"],
    ...billingEventsUrl(urls),
  }),
  "@tools/local-ai": () => ({}),
  "@tools/local-support": () => ({}),
  "@tools/lab": () => ({}),
  "@tools/metrics": () => ({}),
} satisfies Record<DevAppId, (urls: Urls, self: DevAppId, env: DevEnv) => Record<string, string>>;

/**
 * The env vars to add for `self`, or `{}` when the devloop is not behind
 * portless — there is no `PORTLESS_URL` then, and every app keeps the fixed
 * localhost defaults it had before.
 */
export function buildDevEnv(self: DevAppId, env: DevEnv = process.env): Record<string, string> {
  if (!env.PORTLESS_URL) return {};
  return DEV_ENV[self](devUrls(self, env), self, env);
}

/**
 * Map a package name to its `DEV_APPS` key.
 *
 * Throws rather than guessing: a package the launcher does not know is one
 * whose siblings it cannot address, and falling through silently would give a
 * dev server that boots and then talks to dead origins.
 */
export function resolveSelfId(packageName: string | undefined): DevAppId {
  if (!packageName || !(packageName in DEV_APPS)) {
    throw new Error(
      `dev-env: ${packageName || "this package"} is not in DEV_APPS (shared/dev-urls/src/index.ts). Add it there, in that package's "portless" key, and in DEV_ENV (src/app-env.ts).`,
    );
  }
  return packageName as DevAppId;
}
