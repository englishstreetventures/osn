/**
 * Out-of-band security event client (M-PK1b).
 *
 * Backs the banner that surfaces "did you do this?" prompts for account-level
 * security actions. Where that banner mounts is the host application's
 * choice; `@musubi/social` puts it in the application shell, so it is seen
 * without being looked for. The banner renders what's on the audit trail even
 * if the confirmation email was suppressed by an attacker holding the inbox.
 */

import { OsnApiError } from "./api-error";
import { reach, readJson, responseError } from "./auth-fetch";
import type { AuthFetch } from "./runtime";

export interface SecurityEventsClientConfig {
  /** OSN issuer base URL, e.g. http://localhost:4000 */
  issuerUrl: string;
  /** The page runtime's `authFetch` (`createOsnAuthRuntime`). */
  authFetch: AuthFetch;
}

export class SecurityEventsError extends OsnApiError {
  constructor(message: string, status: number, code?: string) {
    super(message, status, code);
    this.name = "SecurityEventsError";
  }
}

/**
 * Every kind of security event osn-api records: the same set as
 * `SECURITY_EVENT_KIND_VALUES` in `@shared/observability/metrics`, which
 * `tests/security-event-kinds-contract.test.ts` holds. The list endpoint
 * types `kind` as a plain string, so a kind osn-api adds later still reaches
 * the client; the banner gives it a general headline until it is listed here.
 */
export const SECURITY_EVENT_KIND_VALUES = [
  "recovery_code_generate",
  "recovery_code_consume",
  "recovery_code_lockout",
  "account_recovered",
  "recovery_otp_lockout",
  "recovery_link_declined",
  "step_up_link_lockout",
  "step_up_link_declined",
  "passkey_register",
  "passkey_delete",
  "passkey_reclaimed",
  "recovery_disowned",
  "totp_enrolled",
  "totp_disabled",
  "cross_device_login",
  "account_deletion_scheduled",
  "account_deletion_cancelled",
  "account_deletion_completed",
  "app_deletion_scheduled",
  "app_deletion_cancelled",
  "app_deletion_completed",
  "email_changed",
] as const;

/** One kind of security event (`SECURITY_EVENT_KIND_VALUES`). */
export type SecurityEventKind = (typeof SECURITY_EVENT_KIND_VALUES)[number];

export interface SecurityEventSummary {
  id: string;
  kind: SecurityEventKind;
  /** Unix seconds */
  createdAt: number;
  uaLabel: string | null;
  ipHash: string | null;
}

/**
 * A rejection of `authFetch` about the session, or the caller's abort,
 * reaches the caller unchanged (`./auth-fetch.ts`); every other failure is
 * a `SecurityEventsError`.
 */
export interface SecurityEventsClient {
  list(): Promise<{ events: SecurityEventSummary[] }>;
  /**
   * Acknowledges a single security event. Requires a fresh step-up token —
   * the banner is the defence against a compromised access token, so the
   * access token alone cannot dismiss it.
   */
  acknowledge(input: { id: string; stepUpToken: string }): Promise<{ acknowledged: boolean }>;
  /**
   * Dismisses every unacknowledged event in a single call. One step-up
   * ceremony → the entire banner clears. Matches the UX pattern used by
   * `POST /sessions/revoke-all-other`.
   */
  acknowledgeAll(input: { stepUpToken: string }): Promise<{ acknowledged: number }>;
}

const INIT: RequestInit = {
  credentials: "include",
  headers: { "Content-Type": "application/json" },
};

export function createSecurityEventsClient(
  config: SecurityEventsClientConfig,
): SecurityEventsClient {
  const base = config.issuerUrl.replace(/\/$/, "");
  const send = (url: string, init: RequestInit) =>
    reach(SecurityEventsError, url, init, config.authFetch);

  return {
    list: async () => {
      const res = await send(`${base}/account/security-events`, INIT);
      const json = await readJson<{ events?: SecurityEventSummary[] }>(SecurityEventsError, res);
      if (!Array.isArray(json.events)) throw responseError(SecurityEventsError, res, json);
      return { events: json.events };
    },
    acknowledge: async (input) => {
      const res = await send(
        `${base}/account/security-events/${encodeURIComponent(input.id)}/ack`,
        {
          ...INIT,
          method: "POST",
          body: JSON.stringify({ step_up_token: input.stepUpToken }),
        },
      );
      const json = await readJson<{ acknowledged?: boolean }>(SecurityEventsError, res);
      return { acknowledged: json.acknowledged === true };
    },
    acknowledgeAll: async (input) => {
      const res = await send(`${base}/account/security-events/ack-all`, {
        ...INIT,
        method: "POST",
        body: JSON.stringify({ step_up_token: input.stepUpToken }),
      });
      const json = await readJson<{ acknowledged?: number }>(SecurityEventsError, res);
      if (typeof json.acknowledged !== "number") {
        throw responseError(SecurityEventsError, res, json);
      }
      return { acknowledged: json.acknowledged };
    },
  };
}
