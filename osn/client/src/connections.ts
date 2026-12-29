import { OsnApiError } from "./api-error";
import { reach, readJson, responseError } from "./auth-fetch";
import type { AuthFetch } from "./runtime";

export interface ConnectionsClientConfig {
  /** OSN issuer base URL, e.g. https://id.musubi.social */
  issuerUrl: string;
  /** The page runtime's `authFetch` (`createOsnAuthRuntime`). */
  authFetch: AuthFetch;
}

export class ConnectionsError extends OsnApiError {
  constructor(message: string, status: number, code?: string) {
    super(message, status, code);
    this.name = "ConnectionsError";
  }
}

export interface OidcConnection {
  clientId: string;
  /** Null only if the client row was deleted out from under the connection. */
  clientName: string | null;
  logoUrl: string | null;
  /** The profile the app is on for: an app two profiles use is listed twice. */
  profileId: string;
  /** Space-separated granted scopes; empty when none were asked for. */
  scope: string;
  /** Unix seconds. */
  grantedAt: number;
  /**
   * The app's own screen for removing the person's data from it, or null.
   * osn-api sends one only on an origin the app's registration holds; a page
   * still checks the scheme before it draws a link.
   */
  manageDataUrl: string | null;
}

/**
 * A rejection of `authFetch` about the session, or the caller's abort,
 * reaches the caller unchanged (`./auth-fetch.ts`); every other failure is
 * a `ConnectionsError`.
 */
export interface ConnectionsClient {
  list(): Promise<{ connections: OidcConnection[] }>;
  /** Turns the app off for that profile alone. */
  revoke(input: { clientId: string; profileId: string }): Promise<{ success: true }>;
}

const INIT: RequestInit = {
  credentials: "include",
  headers: { "Content-Type": "application/json" },
};

export function createConnectionsClient(config: ConnectionsClientConfig): ConnectionsClient {
  const base = config.issuerUrl.replace(/\/$/, "");
  const send = (url: string, init: RequestInit) =>
    reach(ConnectionsError, url, init, config.authFetch);

  return {
    list: async () => {
      const res = await send(`${base}/oidc/connections`, INIT);
      const json = await readJson<{ connections?: OidcConnection[] }>(ConnectionsError, res);
      if (!Array.isArray(json.connections)) throw responseError(ConnectionsError, res, json);
      return { connections: json.connections };
    },
    revoke: async (input) => {
      const query = new URLSearchParams({ profileId: input.profileId });
      const res = await send(
        `${base}/oidc/connections/${encodeURIComponent(input.clientId)}?${query}`,
        { ...INIT, method: "DELETE" },
      );
      const json = await readJson<{ success?: boolean }>(ConnectionsError, res);
      if (json.success !== true) throw responseError(ConnectionsError, res, json);
      return { success: true };
    },
  };
}
