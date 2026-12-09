import { buildClearCookie, buildCookie, parseCookie } from "@shared/osn-auth-client/cookie";
import type { SessionCookieOptions } from "@shared/osn-auth-client/cookie";

const GUEST_COOKIE_NAME = "cire_session";
const ORGANISER_COOKIE_NAME = "cire_org_session";
const OIDC_TX_COOKIE_NAME = "cire_oidc_tx";
const removalCookieName = (secure: boolean) => (secure ? "__Host-cire_removal" : "cire_removal");

export function buildSessionCookie(token: string, opts: SessionCookieOptions): string {
  return buildCookie(GUEST_COOKIE_NAME, token, opts);
}

export function clearSessionCookie(opts: { secure: boolean }): string {
  return buildClearCookie(GUEST_COOKIE_NAME, opts);
}

export function parseSessionToken(cookieHeader: string | null): string | null {
  return parseCookie(cookieHeader, GUEST_COOKIE_NAME);
}

export function buildOrganiserSessionCookie(token: string, opts: SessionCookieOptions): string {
  return buildCookie(ORGANISER_COOKIE_NAME, token, opts);
}

export function clearOrganiserSessionCookie(opts: { secure: boolean }): string {
  return buildClearCookie(ORGANISER_COOKIE_NAME, opts);
}

export function parseOrganiserSessionToken(cookieHeader: string | null): string | null {
  return parseCookie(cookieHeader, ORGANISER_COOKIE_NAME);
}

/**
 * The transaction value is `<base64url JSON>.<base64url HMAC>` — HMAC-signed by
 * `@shared/osn-auth-client/oidc-rp` so a planted/tampered cookie is rejected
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

export function buildRemovalCookie(value: string, opts: SessionCookieOptions): string {
  return buildCookie(removalCookieName(opts.secure), value, opts);
}

export function clearRemovalCookie(opts: { secure: boolean }): string {
  return buildClearCookie(removalCookieName(opts.secure), opts);
}

export function parseRemovalCookie(cookieHeader: string | null, secure: boolean): string | null {
  return parseCookie(cookieHeader, removalCookieName(secure));
}
