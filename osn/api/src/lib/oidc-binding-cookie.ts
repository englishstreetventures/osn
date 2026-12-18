import { duration } from "./clock";
import type { CookieSessionConfig } from "./cookie-session";

const BINDING_COOKIE_MAX_AGE = duration({ minutes: 10 });

const BINDING_COOKIE_MAX_AGE_SEC = BINDING_COOKIE_MAX_AGE.total("seconds");

function bindingCookieName(requestId: string, config: CookieSessionConfig): string {
  return config.secure ? `__Host-osn_${requestId}` : `osn_${requestId}`;
}

/** Builds the Set-Cookie value binding `requestId` to this browser. */
export function buildBindingCookie(
  requestId: string,
  secret: string,
  config: CookieSessionConfig,
): string {
  const parts = [
    `${bindingCookieName(requestId, config)}=${secret}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${BINDING_COOKIE_MAX_AGE_SEC}`,
  ];
  if (config.secure) parts.push("Secure");
  return parts.join("; ");
}

/** Builds the Set-Cookie value that clears a consumed binding. */
export function buildClearBindingCookie(requestId: string, config: CookieSessionConfig): string {
  const parts = [
    `${bindingCookieName(requestId, config)}=`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    "Max-Age=0",
  ];
  if (config.secure) parts.push("Secure");
  return parts.join("; ");
}

/** Reads the binding secret for `requestId` out of the Cookie header. */
export function readBindingCookie(
  cookieHeader: string | undefined,
  requestId: string,
  config: CookieSessionConfig,
): string | null {
  if (!cookieHeader) return null;
  const prefix = `${bindingCookieName(requestId, config)}=`;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length);
      return value || null;
    }
  }
  return null;
}
