import {
  buildClearCookie,
  buildClearHostCookies,
  buildCookie,
  buildHostCookie,
  buildHostCookieSet,
  hostCookieName,
  parseCookie,
  parseHostCookie,
} from "@shared/osn-auth-client/cookie";
import type { SessionCookieOptions } from "@shared/osn-auth-client/cookie";

const GUEST_COOKIE_NAME = "cire_session";
const ORGANISER_COOKIE_NAME = "cire_org_session";
const OIDC_TX_COOKIE_NAME = "cire_oidc_tx";
const removalCookieName = (secure: boolean) => hostCookieName("cire_removal", secure);

export function buildSessionCookie(token: string, opts: SessionCookieOptions): string {
  return buildHostCookie(GUEST_COOKIE_NAME, token, opts);
}

export function buildSessionCookies(token: string, opts: SessionCookieOptions): string[] {
  return buildHostCookieSet(GUEST_COOKIE_NAME, token, opts);
}

export function clearSessionCookie(opts: { secure: boolean }): string {
  return buildClearCookie(hostCookieName(GUEST_COOKIE_NAME, opts.secure), opts);
}

export function clearSessionCookies(opts: { secure: boolean }): string[] {
  return buildClearHostCookies(GUEST_COOKIE_NAME, opts);
}

export function parseSessionToken(
  cookieHeader: string | null,
  secure: boolean = false,
): string | null {
  return parseHostCookie(cookieHeader, GUEST_COOKIE_NAME, secure);
}

export function buildOrganiserSessionCookie(token: string, opts: SessionCookieOptions): string {
  return buildHostCookie(ORGANISER_COOKIE_NAME, token, opts);
}

export function buildOrganiserSessionCookies(token: string, opts: SessionCookieOptions): string[] {
  return buildHostCookieSet(ORGANISER_COOKIE_NAME, token, opts);
}

export function clearOrganiserSessionCookie(opts: { secure: boolean }): string {
  return buildClearCookie(hostCookieName(ORGANISER_COOKIE_NAME, opts.secure), opts);
}

export function clearOrganiserSessionCookies(opts: { secure: boolean }): string[] {
  return buildClearHostCookies(ORGANISER_COOKIE_NAME, opts);
}

export function parseOrganiserSessionToken(
  cookieHeader: string | null,
  secure: boolean = false,
): string | null {
  return parseHostCookie(cookieHeader, ORGANISER_COOKIE_NAME, secure);
}

/**
 * The transaction value is `<base64url JSON>.<base64url HMAC>` — HMAC-signed by
 * `@shared/osn-auth-client/oidc-rp` so a planted/tampered cookie is rejected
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

export function buildRemovalCookie(value: string, opts: SessionCookieOptions): string {
  return buildCookie(removalCookieName(opts.secure), value, opts);
}

export function clearRemovalCookie(opts: { secure: boolean }): string {
  return buildClearCookie(removalCookieName(opts.secure), opts);
}

export function parseRemovalCookie(cookieHeader: string | null, secure: boolean): string | null {
  return parseCookie(cookieHeader, removalCookieName(secure));
}
