/**
 * osn-api's origin, for every server-to-server call Pulse makes. Read at each
 * call, never while a module loads: workerd fills `process.env` only inside a
 * handler, so a value read at load is always the local default there.
 *
 * Throws in production for an origin that is not `https:`, so an ARC token
 * never crosses in the clear. The caller's own error type carries it: a bridge
 * call fails, and the Bun host fails at boot, when it registers its key.
 */
export function osnApiUrl(): string {
  const url = process.env.OSN_API_URL ?? "http://localhost:4000";
  if (process.env.NODE_ENV === "production" && !url.startsWith("https://")) {
    throw new Error(`OSN_API_URL must use https:// in production (got: ${url})`);
  }
  return url;
}
