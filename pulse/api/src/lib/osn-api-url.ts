/**
 * osn-api's origin, for every server-to-server call Pulse makes. Read at each
 * call, never while a module loads: workerd fills `process.env` only inside a
 * handler, so a value read at load is always the local default there.
 *
 * Throws for an origin that is not `https:` outside local development — when
 * `OSN_ENV` is set to anything but `"local"`, the test `index.ts` applies to
 * the JWKS and issuer URLs, or when `NODE_ENV` is `"production"` — so an ARC
 * token or the service secret never crosses in the clear. A deployed Worker
 * sets `OSN_ENV` and no `NODE_ENV`. The caller's own error type carries the
 * throw: a bridge call fails, and the Bun host fails at boot, when it
 * registers its key.
 */
export function osnApiUrl(): string {
  const url = process.env.OSN_API_URL ?? "http://localhost:4000";
  const osnEnv = process.env.OSN_ENV;
  const local = (!osnEnv || osnEnv === "local") && process.env.NODE_ENV !== "production";
  if (!local && !url.startsWith("https://")) {
    throw new Error(`OSN_API_URL must use https:// outside local development (got: ${url})`);
  }
  return url;
}
