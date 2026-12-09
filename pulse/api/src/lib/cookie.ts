import { buildClearCookie, buildCookie, parseCookie } from "@shared/osn-auth-client/cookie";
import type { SessionCookieOptions } from "@shared/osn-auth-client/cookie";

const SESSION_COOKIE_NAME = "pulse_web_session";
const OIDC_TX_COOKIE_NAME = "pulse_oidc_tx";

export function buildWebSessionCookie(token: string, opts: SessionCookieOptions): string {
  return buildCookie(SESSION_COOKIE_NAME, token, opts);
}

export function clearWebSessionCookie(opts: { secure: boolean }): string {
  return buildClearCookie(SESSION_COOKIE_NAME, opts);
}

export function parseWebSessionToken(cookieHeader: string | null): string | null {
  return parseCookie(cookieHeader, SESSION_COOKIE_NAME);
}

/** True when the request carries a Pulse session cookie at all — the CSRF signal the origin guard keys on. */
export function hasWebSessionCookie(cookieHeader: string | null): boolean {
  return parseWebSessionToken(cookieHeader) !== null;
}

/**
 * The transaction value is `<base64url JSON>.<base64url HMAC>` — HMAC-signed by
 * `@shared/osn-auth-client/oidc-rp` so a planted or tampered cookie is rejected
 * (session-fixation guard). Both halves are base64url and the single dot is
 * cookie-safe.
 */
export function buildOidcTxCookie(value: string, opts: SessionCookieOptions): string {
  return buildCookie(OIDC_TX_COOKIE_NAME, value, opts);
}

export function clearOidcTxCookie(opts: { secure: boolean }): string {
  return buildClearCookie(OIDC_TX_COOKIE_NAME, opts);
}

export function parseOidcTxCookie(cookieHeader: string | null): string | null {
  return parseCookie(cookieHeader, OIDC_TX_COOKIE_NAME);
}
