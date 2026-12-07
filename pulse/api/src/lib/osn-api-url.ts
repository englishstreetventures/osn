/**
 * osn-api's origin, for every server-to-server call Pulse makes. Read at each
 * call, never while a module loads: workerd fills `process.env` only inside a
 * handler, so a value read at load is always the local default there.
 *
 * Throws for an origin that is not `https:` outside local development — when
 * `OSN_ENV` is set to anything but `"local"`, the test `index.ts` applies to
 * the JWKS and issuer URLs, or when `NODE_ENV` is `"production"` — so an ARC
 * token or the service secret never crosses in the clear. Either one alone
 * marks a deployed tier: the Bun host knows its tier by `OSN_ENV`, and a
 * Worker bundle by `NODE_ENV`, which `wrangler deploy` compiles in as
 * `"production"` when the shell sets none, as Alchemy's bundler does.
 */
function osnApiUrl(): string {
  const url = process.env.OSN_API_URL ?? "http://localhost:4000";
  const osnEnv = process.env.OSN_ENV;
  const local = (!osnEnv || osnEnv === "local") && process.env.NODE_ENV !== "production";
  if (!local && !url.startsWith("https://")) {
    throw new Error(`OSN_API_URL must use https:// outside local development (got: ${url})`);
  }
  return url;
}

/**
 * The one way Pulse calls osn-api: `path` joined onto `osnApiUrl()`, with
 * `redirect: "manual"` set over whatever `init` holds, so the request goes to
 * that origin alone and a 3xx answer comes back as itself, which every caller
 * fails on. The origin check rejects the returned promise; the caller's own
 * error type carries it: a bridge call fails, and the Bun host fails at boot,
 * when it registers its key.
 */
export async function osnFetch(
  path: `/${string}`,
  init: Omit<RequestInit, "redirect"> = {},
): Promise<Response> {
  return fetch(`${osnApiUrl()}${path}`, { ...init, redirect: "manual" });
}
