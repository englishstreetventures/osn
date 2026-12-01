/**
 * Session introspection + revocation client.
 *
 * Drives the Settings → Sessions panel: list the account's active
 * sessions, revoke a specific device, or sign out everywhere else.
 *
 * Revocation uses the server's public "session handle" (16 hex chars),
 * never a full SHA-256 hash — that way a log capture can't be weaponised
 * to forge a DELETE.
 */

import { OsnApiError } from "./api-error";
import { reach, readJson, responseError } from "./auth-fetch";
import type { AuthFetch } from "./runtime";

export interface SessionsClientConfig {
  /** OSN issuer base URL, e.g. http://localhost:4000 */
  issuerUrl: string;
  /** The page runtime's `authFetch` (`createOsnAuthRuntime`). */
  authFetch: AuthFetch;
}

export class SessionsError extends OsnApiError {
  constructor(message: string, status: number, code?: string) {
    super(message, status, code);
    this.name = "SessionsError";
  }
}

export interface SessionSummary {
  id: string;
  uaLabel: string | null;
  /** When the device signed in, kept across every renewal. Unix seconds. */
  signedInAt: number;
  /** Unix seconds — null only on a row written before osn-api recorded it. */
  lastUsedAt: number | null;
  /** Unix seconds */
  expiresAt: number;
  /**
   * True for every session of the caller's device: the family of the session
   * the request's cookie names, while that session is live or was rotated out
   * within the rotation grace window.
   */
  isCurrent: boolean;
}

/**
 * A rejection of `authFetch` about the session, or the caller's abort,
 * reaches the caller unchanged (`./auth-fetch.ts`); every other failure is a
 * `SessionsError`.
 */
export interface SessionsClient {
  list(): Promise<{ sessions: SessionSummary[] }>;
  revoke(input: { id: string }): Promise<{ revokedSelf: boolean }>;
  revokeAllOther(): Promise<{ success: true }>;
}

// The cookie rides along: it is how the server marks the caller's own sessions.
const INIT: RequestInit = {
  credentials: "include",
  headers: { "Content-Type": "application/json" },
};

export function createSessionsClient(config: SessionsClientConfig): SessionsClient {
  const base = config.issuerUrl.replace(/\/$/, "");
  const send = (url: string, init: RequestInit) =>
    reach(SessionsError, url, init, config.authFetch);

  return {
    list: async () => {
      const res = await send(`${base}/sessions`, INIT);
      const json = await readJson<{ sessions?: SessionSummary[] }>(SessionsError, res);
      if (!Array.isArray(json.sessions)) throw responseError(SessionsError, res, json);
      return { sessions: json.sessions };
    },
    revoke: async (input) => {
      const res = await send(`${base}/sessions/${encodeURIComponent(input.id)}`, {
        ...INIT,
        method: "DELETE",
      });
      const json = await readJson<{ success?: boolean; revokedSelf?: boolean }>(SessionsError, res);
      if (json.success !== true) throw responseError(SessionsError, res, json);
      return { revokedSelf: json.revokedSelf === true };
    },
    revokeAllOther: async () => {
      const res = await send(`${base}/sessions/revoke-all-other`, {
        ...INIT,
        method: "POST",
        body: "{}",
      });
      const json = await readJson<{ success?: boolean }>(SessionsError, res);
      if (json.success !== true) throw responseError(SessionsError, res, json);
      return { success: true };
    },
  };
}
