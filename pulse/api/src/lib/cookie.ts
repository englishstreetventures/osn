import {
  buildClearCookie,
  buildClearHostCookies,
  buildHostCookie,
  buildHostCookieSet,
  hostCookieName,
  parseHostCookie,
} from "@shared/osn-auth-client/cookie";
import type { SessionCookieOptions } from "@shared/osn-auth-client/cookie";

const SESSION_COOKIE_NAME = "pulse_web_session";
const OIDC_TX_COOKIE_NAME = "pulse_oidc_tx";

export function buildWebSessionCookie(token: string, opts: SessionCookieOptions): string {
  return buildHostCookie(SESSION_COOKIE_NAME, token, opts);
}

export function buildWebSessionCookies(token: string, opts: SessionCookieOptions): string[] {
  return buildHostCookieSet(SESSION_COOKIE_NAME, token, opts);
}

export function clearWebSessionCookie(opts: { secure: boolean }): string {
  return buildClearCookie(hostCookieName(SESSION_COOKIE_NAME, opts.secure), opts);
}

export function clearWebSessionCookies(opts: { secure: boolean }): string[] {
  return buildClearHostCookies(SESSION_COOKIE_NAME, opts);
}

export function parseWebSessionToken(
  cookieHeader: string | null,
  secure: boolean = false,
): string | null {
  return parseHostCookie(cookieHeader, SESSION_COOKIE_NAME, secure);
}

/** True when the request carries a Pulse session cookie at all — the CSRF signal the origin guard keys on. */
export function hasWebSessionCookie(cookieHeader: string | null, secure: boolean = false): boolean {
  return parseWebSessionToken(cookieHeader, secure) !== null;
}

/**
 * The transaction value is `<base64url JSON>.<base64url HMAC>` — HMAC-signed by
 * `@shared/osn-auth-client/oidc-rp` so a planted or tampered cookie is rejected
 * (session-fixation guard). Both halves are base64url and the single dot is
 * cookie-safe.
 */
export function buildOidcTxCookie(value: string, opts: SessionCookieOptions): string {
  return buildHostCookie(OIDC_TX_COOKIE_NAME, value, opts);
}

export function buildOidcTxCookies(value: string, opts: SessionCookieOptions): string[] {
  return buildHostCookieSet(OIDC_TX_COOKIE_NAME, value, opts);
}

export function clearOidcTxCookie(opts: { secure: boolean }): string {
  return buildClearCookie(hostCookieName(OIDC_TX_COOKIE_NAME, opts.secure), opts);
}

export function clearOidcTxCookies(opts: { secure: boolean }): string[] {
  return buildClearHostCookies(OIDC_TX_COOKIE_NAME, opts);
}

export function parseOidcTxCookie(
  cookieHeader: string | null,
  secure: boolean = false,
): string | null {
  return parseHostCookie(cookieHeader, OIDC_TX_COOKIE_NAME, secure);
}
