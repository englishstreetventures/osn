/**
 * True in local development, false on a deployed tier: `OSN_ENV` unset or
 * `"local"` (the test `index.ts` applies to the JWKS and issuer URLs), and
 * `NODE_ENV` not `"production"`. Either one alone marks a deployed tier: the
 * Bun host knows its tier by `OSN_ENV`, and a Worker bundle by `NODE_ENV`,
 * which `wrangler deploy` compiles in from the shell, as `"production"` when
 * the shell sets none, as Alchemy's bundler does. Read at each call: workerd
 * fills `process.env` only inside a handler.
 */
export function isLocalDevelopment(): boolean {
  const osnEnv = process.env.OSN_ENV;
  return (!osnEnv || osnEnv === "local") && process.env.NODE_ENV !== "production";
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isLoopbackHttp(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "http:" && LOOPBACK_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

function osnApiUrl(): string {
  const url = process.env.OSN_API_URL ?? "http://localhost:4000";
  if (url.startsWith("https://")) return url;
  if (isLocalDevelopment() && isLoopbackHttp(url)) return url;
  throw new Error(
    `OSN_API_URL must use https://, or http:// to this machine in local development (got: ${url})`,
  );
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
