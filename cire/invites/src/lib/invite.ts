import type { InviteCustomisation } from "../frames/types";
import { resolveApiUrl } from "./api-origin";

/** cire-api URL, baked in at build time, with a local-dev default. */
export const API_URL = resolveApiUrl(import.meta.env.PUBLIC_API_URL);

/** Where `/` sends visitors when `PUBLIC_MARKETING_URL` is unset or unusable. */
export const DEFAULT_MARKETING_URL = "https://cireweddings.com";

/**
 * Resolve the bare-domain (`/`) redirect target from its env value.
 *
 * A plain `??` is NOT enough here, and the failure is severe: `??` falls back
 * only on `undefined`, so an env var present-but-empty (`PUBLIC_MARKETING_URL=`,
 * which is exactly what copying `.env.example` to `.env` produces) survives as
 * `""`. An empty `Location` resolves against the request URL — so `/` redirects
 * to `/`, forever, and the guest site's root is down until someone notices. A
 * relative or non-http(s) value loops or breaks the same way.
 *
 * So anything that isn't an absolute http(s) URL degrades to the production
 * apex. A misconfigured build lands somewhere sensible instead of failing.
 *
 * Taking the raw value as an ARGUMENT rather than reading `import.meta.env`
 * inside is deliberate: the env var is inlined at build time, so a module-level
 * constant is fixed at import and no test can vary it. As a function, every
 * branch is reachable from a table test — the same shape as `apiPreconnectHref`
 * in `./api-origin`.
 */
export function resolveMarketingUrl(raw: string | undefined): string {
  if (typeof raw !== "string" || raw.trim() === "") return DEFAULT_MARKETING_URL;
  try {
    const { protocol, href } = new URL(raw.trim());
    if (protocol !== "http:" && protocol !== "https:") return DEFAULT_MARKETING_URL;
    return href;
  } catch {
    return DEFAULT_MARKETING_URL;
  }
}

/**
 * Marketing-site origin — where the bare domain (`/`) sends visitors, since a
 * multi-tenant guest site has no one wedding to show there.
 */
export const MARKETING_URL = resolveMarketingUrl(import.meta.env.PUBLIC_MARKETING_URL);

/**
 * The answer to the bare domain: a redirect to the marketing site that any
 * cache, a browser's or a shared one, may keep for five minutes. A repeat visit
 * in that time need not reach the Worker, and a changed destination reaches
 * everyone soon after it.
 *
 * Built by hand, not with `Astro.redirect`: that returns a response of its own
 * and drops any header the page set.
 */
export function marketingRedirect(): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: MARKETING_URL, "Cache-Control": "public, max-age=300" },
  });
}

/** Discriminated result of a server-side invite fetch for a slug. */
type InviteFetch =
  | { kind: "ok"; invite: InviteCustomisation }
  | { kind: "not-found" }
  | { kind: "error" };

const namesNoWedding = (slug: string): boolean => slug.includes(".");

/**
 * Fetch a wedding's invite customisation server-side (per request) from the
 * public invite endpoint. The `[slug]` route uses the result to render the hero
 * with the real image + copy in the SSR'd HTML, and to return a real 404 when
 * the slug doesn't map to a wedding.
 *
 *  - 200            → `{ kind: "ok", invite }`
 *  - 404            → `{ kind: "not-found" }` (unknown slug → the route 404s)
 *  - a `.` in slug  → `{ kind: "not-found" }`, with no request: no wedding slug
 *    holds one, and the file paths that browsers and bots probe for do
 *  - non-OK / throw → `{ kind: "error" }` (API unreachable → render with defaults)
 *
 * `cache: "no-store"` so an organiser edit surfaces on the next load (matches
 * the islands' browser-side retry + the endpoint's own `cache-control: no-store`).
 */
export async function fetchInvite(slug: string): Promise<InviteFetch> {
  if (namesNoWedding(slug)) return { kind: "not-found" };
  try {
    const res = await fetch(`${API_URL}/api/invite/${encodeURIComponent(slug)}`, {
      cache: "no-store",
    });
    if (res.status === 404) return { kind: "not-found" };
    if (!res.ok) return { kind: "error" };
    return { kind: "ok", invite: (await res.json()) as InviteCustomisation };
  } catch {
    return { kind: "error" };
  }
}

/**
 * Resolve a query-routed page through a fixed API path. A slug holding a `.` is
 * `not-found` with no request.
 */
export async function fetchInviteForQueryRoute(slug: string): Promise<InviteFetch> {
  if (namesNoWedding(slug)) return { kind: "not-found" };
  try {
    const res = await fetch(`${API_URL}/api/invite/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug }),
      cache: "no-store",
    });
    if (res.status === 404) return { kind: "not-found" };
    if (!res.ok) return { kind: "error" };
    return { kind: "ok", invite: (await res.json()) as InviteCustomisation };
  } catch {
    return { kind: "error" };
  }
}

/**
 * A wedding's invitation page for newly generated links.
 *
 * Exists because the invite is now linked TO, not only landed on: the gift list
 * lives at its own route (`giftRegistryPath`) and its way home has to be the
 * same string the couple hand out. Encode the slug as a query value.
 */
export function invitePath(slug: string): string {
  return `/cire/invite?slug=${encodeURIComponent(slug)}`;
}
