import { ORIGIN_TRIAL_TOKENS, originTrialHeader } from "@cire/build-tools/origin-trial";

import { apiPreconnectHref } from "./api-origin";
import { API_URL } from "./invite";

/**
 * The origin of the cire-api this build calls — the `PUBLIC_API_URL` baked in
 * at build time (`lib/invite.ts`), so each tier's policy names its own API and
 * its own report collector: production, dev, the portless devloop's
 * `api.cire.localhost`, or `http://localhost:8787` when the env is unset. The
 * build fails on an API URL that is not a plain https origin, or http on a
 * loopback host (the shared integration `lib/tier-headers.ts` wires in,
 * `@cire/build-tools/tier-headers`), so the fallback here only keeps a module
 * load from throwing; it never ships.
 * It is the URL itself rather than a second origin literal, so the server
 * bundle names no API it was not built for, and the build's check that it
 * names the header's origin means something.
 */
export const API_ORIGIN = apiPreconnectHref(API_URL) ?? API_URL;

const ORIGINS = {
  pinterestScript: "https://assets.pinterest.com",
  pinterestConnect: "https://widgets.pinterest.com",
  pinterestImg: "https://i.pinimg.com",
  pinterestFrame: "https://assets.pinterest.com",
  googleMapsFrame: "https://www.google.com",
  googleMapsImg: "https://maps.gstatic.com",
  googleMapsImg2: "https://maps.googleapis.com",
  turnstile: "https://challenges.cloudflare.com",
  visitCountScript: "https://static.cloudflareinsights.com/beacon.min.js",
  visitCountEndpoint: "https://cloudflareinsights.com/cdn-cgi/rum",
} as const;

/**
 * The first-party CSP violation-report collector for `apiOrigin` — the
 * `POST /api/csp-report` route on that cire-api. The guest CSP's `report-uri`
 * (legacy, widely supported) and `report-to` (modern Reporting API) both
 * target it; the `report-to` group is named by {@link REPORTING_ENDPOINT_NAME}
 * and resolved via the `Reporting-Endpoints` response header
 * ({@link reportingEndpointsHeader}). Each tier reports to its own API, so dev
 * reports never reach the production collector.
 *
 * NB: while the policy is Report-Only it STILL sends reports — that is the whole
 * point of pointing it at a collector.
 */
export function cspReportEndpoint(apiOrigin: string = API_ORIGIN): string {
  return `${apiOrigin}/api/csp-report`;
}

/** This build's collector. */
export const CSP_REPORT_ENDPOINT = cspReportEndpoint();

const REPORTING_ENDPOINT_NAME = "csp-endpoint" as const;

/**
 * The Content-Security-Policy as a structured, ordered map of
 * directive -> source list. Built into the header string by {@link buildCsp}.
 *
 * INLINE SCRIPT / STYLE HANDLING (why the two `'unsafe-inline'` relaxations):
 *
 *  - `script-src` keeps `'unsafe-inline'`. Astro's SSR island hydration emits
 *    small inline `<script>` blocks (the `<astro-island>` custom-element
 *    definition + the per-directive `client:load` / `client:visible` bootstrap),
 *    and an invite's head carries up to three of its own, all constants:
 *    `EDGE_BOOT_SCRIPT`, `HERO_PHOTO_BOOT_SCRIPT` with a hero photo, and
 *    `ENVELOPE_BOOT_SCRIPT` with an envelope. The gift page's head carries
 *    `giftListHeadScript`, whose one variable part is the list's address, with
 *    the slug percent-encoded.
 *    These cannot be covered by a hash or nonce from a single response header
 *    (Astro's own CSP hashing only works via a `<meta>` tag that cannot express
 *    `frame-ancestors` and would conflict with this header). `'unsafe-inline'`
 *    is therefore required for hydration to work — but `script-src` stays
 *    host-restricted (no wildcard; only `'self'` + the three audited third-party
 *    scripts), so injected *external* scripts are still blocked. This is
 *    the documented, provably-working relaxation.
 *
 *  - `style-src` / `style-src-attr` keep `'unsafe-inline'`. The invite renders
 *    many element `style={{...}}` theme variables (governed by `style-src-attr`),
 *    Astro emits an inline `<style>` island reset, each design pack writes the
 *    hero's styles into its head (`data-critical`, which the first paint needs),
 *    and Tailwind/Astro inject inline styles. Element style attributes needing `'unsafe-inline'` is
 *    expected and low-risk (they cannot execute script).
 *
 * Locked-down directives: `frame-ancestors 'none'` (clickjacking — note this is
 * header-only; it is ignored inside a `<meta>` CSP, another reason the policy
 * lives in the response header), `object-src 'none'`, `base-uri 'self'`.
 */
export function cspDirectives(apiOrigin: string = API_ORIGIN) {
  return {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      "'unsafe-inline'",
      ORIGINS.pinterestScript,
      ORIGINS.turnstile,
      ORIGINS.visitCountScript,
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "style-src-attr": ["'unsafe-inline'"],
    "font-src": ["'self'"],
    "img-src": [
      "'self'",
      "data:",
      "blob:",
      apiOrigin,
      ORIGINS.pinterestImg,
      ORIGINS.googleMapsImg,
      ORIGINS.googleMapsImg2,
    ],
    "connect-src": ["'self'", apiOrigin, ORIGINS.pinterestConnect, ORIGINS.visitCountEndpoint],
    "frame-src": ["'self'", ORIGINS.googleMapsFrame, ORIGINS.pinterestFrame, ORIGINS.turnstile],
    "frame-ancestors": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "report-uri": [cspReportEndpoint(apiOrigin)],
    "report-to": [REPORTING_ENDPOINT_NAME],
  } as const satisfies Record<string, readonly string[]>;
}

/** This build's policy, as a directive map. */
export const CSP_DIRECTIVES = cspDirectives();

/** Serialise the directive map into a single CSP header value. */
export function buildCsp(directives: Record<string, readonly string[]> = CSP_DIRECTIVES): string {
  return Object.entries(directives)
    .map(([name, sources]) => (sources.length > 0 ? `${name} ${sources.join(" ")}` : name))
    .join("; ");
}

const CSP_ENFORCE = false;

/** The CSP header name for the current rollout mode. */
export function cspHeaderName(): "Content-Security-Policy" | "Content-Security-Policy-Report-Only" {
  return CSP_ENFORCE ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
}

/**
 * The `Reporting-Endpoints` header value that resolves the CSP `report-to`
 * group name to the first-party collector URL — `csp-endpoint="<url>"`. Required
 * for the modern Reporting API path to deliver anything (the legacy `report-uri`
 * directive needs no companion header). Mirrors {@link cspReportEndpoint}.
 */
export function reportingEndpointsHeader(apiOrigin: string = API_ORIGIN): string {
  return `${REPORTING_ENDPOINT_NAME}="${cspReportEndpoint(apiOrigin)}"`;
}

/**
 * The full set of security headers attached to every SSR HTML response. The CSP,
 * `Reporting-Endpoints` and the four hardening headers mirror `public/_headers`,
 * because that file does not apply to SSR Worker responses (see the module doc
 * above).
 *
 * `X-Robots-Tag` is the exception: SSR-only, and deliberately absent from
 * `public/_headers`. The SSR routes include path and query variants of the
 * invite and gift page, plus the bare-domain redirect. Guest pages carry a
 * couple's names and photo and are meant for invited guests, so they stay out
 * of search indexes. It is a header rather than a `robots.txt` disallow because
 * a crawler that obeys a disallow never fetches the page to see a `noindex`,
 * and a disallowed URL can still be indexed from links elsewhere. The
 * prerendered `/privacy` and `/terms` never reach the middleware, so they stay
 * indexable. `Origin-Trial` is SSR-only for the same reason: the legal pages do
 * not use the trial.
 *
 * The CSP ships in Report-Only mode until {@link CSP_ENFORCE} is flipped — see
 * its doc. The non-CSP headers are always enforced (they carry no breakage
 * risk).
 */
export function securityHeaders(apiOrigin: string = API_ORIGIN) {
  return {
    [cspHeaderName()]: buildCsp(cspDirectives(apiOrigin)),
    "Reporting-Endpoints": reportingEndpointsHeader(apiOrigin),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Robots-Tag": "noindex, nofollow",
    "Origin-Trial": originTrialHeader(
      ORIGIN_TRIAL_TOKENS.htmlInCanvas,
      ORIGIN_TRIAL_TOKENS.htmlInCanvasDev,
    ),
  } satisfies Record<string, string>;
}

const SECURITY_HEADER_ENTRIES = Object.entries(securityHeaders());

/**
 * Apply the security headers to a response's `Headers`. Only sets a header that
 * is not already present, so a route that deliberately set its own value wins.
 */
export function applySecurityHeaders(headers: Headers): void {
  for (const [name, value] of SECURITY_HEADER_ENTRIES) {
    if (!headers.has(name)) headers.set(name, value);
  }
}
