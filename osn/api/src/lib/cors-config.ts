const LOCAL_DEV_CORS_ORIGINS = [
  "http://localhost:1420",
  "http://localhost:1422",
  "http://localhost:4321",
  "http://localhost:4322",
] as const;

type CorsEnv = Readonly<Record<string, string | undefined>>;

function normaliseOrigin(raw: string): string {
  const trimmed = raw.trim();
  const withoutSlash = trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
  return withoutSlash.toLowerCase();
}

/**
 * `secure` is the single non-local predicate — in a secure env the
 * fallback is never used, so a deploy that forgets both `OSN_ENV` and
 * `OSN_CORS_ORIGIN` still fails closed at `assertCorsOriginsConfigured`.
 */
export function resolveCorsOrigins(env: CorsEnv, secure: boolean): string[] {
  const raw = env.OSN_CORS_ORIGIN;
  if (raw) {
    return raw
      .split(",")
      .map(normaliseOrigin)
      .filter((o) => o.length > 0);
  }
  return secure ? [] : [...LOCAL_DEV_CORS_ORIGINS];
}

/**
 * Refuse to boot a non-local deploy with an empty CORS allowlist —
 * the Origin guard would silently allow every request through if it did.
 */
export function assertCorsOriginsConfigured(origins: readonly string[], secure: boolean): void {
  if (secure && origins.length === 0) {
    throw new Error(
      "OSN_CORS_ORIGIN must be set in non-local environments — Origin guard is mandatory for CSRF protection",
    );
  }
}
