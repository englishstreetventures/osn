/** The local cire-api: `bun run dev` in `cire/api` (src/local.ts, port 8787). */
export const LOCAL_API_URL = "http://localhost:8787";

/**
 * `PUBLIC_CIRE_API_URL`, else the legacy `PUBLIC_API_URL`, else the local API.
 * `??` on purpose: an empty value stays empty, and the header rewrite then fails
 * the build instead of quietly picking the next name.
 */
export function resolveApiUrl(canonical: string | undefined, legacy: string | undefined): string {
  return canonical ?? legacy ?? LOCAL_API_URL;
}
