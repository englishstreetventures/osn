import { oauthConsents, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { and, eq, exists } from "drizzle-orm";
import { Effect, Schedule } from "effect";

import {
  metricCireSessionRevocation,
  type CireSessionRevokeResult,
  type CireSessionRevokeTrigger,
} from "../metrics";
import type { ProfileDeleteWritten } from "./profile";

/**
 * Ending an account's cire organiser sessions from osn-api.
 *
 * cire-api signs an organiser in through OSN's OIDC provider and then holds
 * its own 7-day session, keyed on the raw OSN profile id. Nothing on the OSN
 * side reaches that session, so when the account signs out everywhere else,
 * revokes the cire connection, changes its email, disowns a recovery or asks
 * for its deletion, osn-api asks cire-api to end it through
 * `POST /internal/revoke-organiser-sessions` (`cire/api/src/routes/internal-revoke.ts`):
 * one request per live profile of the account, each naming one profile id and
 * the account id, by which cire finds the account's guest links whichever
 * profile made them, authenticated by a shared bearer secret. An
 * account that has never signed in to cire holds no cire session, so nothing
 * about it is sent. Deleting one profile of an account that lives on sends one
 * request for that profile, so that cire deletes its guest links, and the
 * account-wide request for each of the account's others when the consent to
 * cire went with it ({@link revokeCireSessionsOfProfile}).
 *
 * Best effort and never in the user's way: callers fork this with
 * `forkBackground`, and every failure is an error log and a counter. A request
 * cire did not answer, or answered with a 5xx, is sent twice more within a few
 * seconds, under the same random id, so cire acts on one of them alone; after
 * that nothing retries, and signing out everywhere else sends every request
 * again. The whole run, its profile lookup included, ends after 25 seconds,
 * inside the 30 that `waitUntil` allows a request's background work.
 */

export interface CireOrganiserRevokeConfig {
  /**
   * cire-api's origin, no trailing slash (`CIRE_API_URL`, the one variable
   * for it: the account deletion reaches cire there too).
   */
  readonly url: string | null;
  /** The bearer secret cire-api's `CIRE_INTERNAL_REVOKE_SECRET` holds. */
  readonly secret: string | null;
  /** cire's OIDC client id (`CIRE_OIDC_CLIENT_ID`): revoking this connection ends cire sessions. */
  readonly clientId: string | null;
}

/** Nothing configured: every revoke that could be cire's is skipped with a warning. */
export const DISABLED_CIRE_ORGANISER_REVOKE: CireOrganiserRevokeConfig = {
  url: null,
  secret: null,
  clientId: null,
};

const MIN_REVOKE_SECRET_LENGTH = 32;

const REVOKE_PATH = "/internal/revoke-organiser-sessions";
const REQUEST_TIMEOUT_MS = 5_000;
const CONCURRENCY = 5;
const RUN_LIMIT = "25 seconds";
const RETRY = { times: 2, schedule: Schedule.exponential("500 millis", 4) };

interface Ask {
  readonly osnProfileId: string;
  readonly osnAccountId?: string;
  readonly links?: "delete" | "keep";
}

class CireServerError extends Error {
  constructor(readonly status: number) {
    super("cire-api answered with a server error");
  }
}

const isLoopbackHost = (hostname: string): boolean =>
  hostname === "localhost" ||
  hostname.endsWith(".localhost") ||
  hostname === "127.0.0.1" ||
  hostname === "[::1]";

const usableUrl = (raw: string): string | null => {
  if (!URL.canParse(raw)) return null;
  const { protocol, hostname } = new URL(raw);
  if (protocol === "https:") return raw;
  return protocol === "http:" && isLoopbackHost(hostname) ? raw : null;
};

/**
 * Reads the three settings. Each is `null` when unset or empty; the URL is
 * also `null` unless it is HTTPS (or HTTP to a loopback host), and the secret
 * unless it holds at least {@link MIN_REVOKE_SECRET_LENGTH} characters. The
 * secret is never trimmed.
 */
export function cireOrganiserRevokeConfig(env: {
  readonly CIRE_API_URL?: string;
  readonly CIRE_INTERNAL_REVOKE_SECRET?: string;
  readonly CIRE_OIDC_CLIENT_ID?: string;
}): CireOrganiserRevokeConfig {
  const url = env.CIRE_API_URL?.trim().replace(/\/+$/, "");
  const secret = env.CIRE_INTERNAL_REVOKE_SECRET;
  return {
    url: url ? usableUrl(url) : null,
    secret: secret && secret.length >= MIN_REVOKE_SECRET_LENGTH ? secret : null,
    clientId: env.CIRE_OIDC_CLIENT_ID ? env.CIRE_OIDC_CLIENT_ID : null,
  };
}

/**
 * Whether revoking the connection to `clientId` goes on to cire: it is cire's
 * client, or cire's client id is not configured, so no revoke can be told
 * apart from cire's. In the second case the revoke logs the back-channel as
 * unconfigured and sends nothing.
 */
export function revokeReachesCire(config: CireOrganiserRevokeConfig, clientId: string): boolean {
  return config.clientId === null || config.clientId === clientId;
}

const record = (trigger: CireSessionRevokeTrigger, result: CireSessionRevokeResult) =>
  Effect.sync(() => metricCireSessionRevocation(trigger, result));

const errorName = (cause: unknown): string =>
  cause instanceof Error || (typeof cause === "object" && cause !== null && "name" in cause)
    ? String((cause as { name: unknown }).name)
    : typeof cause;

const rejected = (trigger: CireSessionRevokeTrigger, status: number): Effect.Effect<void> =>
  Effect.logError("cire organiser-session revoke rejected").pipe(
    Effect.annotateLogs({ trigger, status }),
    Effect.andThen(record(trigger, "rejected")),
  );

const failed = (
  trigger: CireSessionRevokeTrigger,
  reason: string,
  result: CireSessionRevokeResult,
): Effect.Effect<void> =>
  Effect.logError("cire organiser-session revoke failed").pipe(
    Effect.annotateLogs({ trigger, reason }),
    Effect.andThen(record(trigger, result)),
  );

const revokeOne = (
  url: string,
  secret: string,
  ask: Ask,
  trigger: CireSessionRevokeTrigger,
): Effect.Effect<void> => {
  const requestId = crypto.randomUUID();
  return Effect.tryPromise({
    try: async () => {
      const res = await fetch(`${url}${REVOKE_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
        body: JSON.stringify({ ...ask, requestId }),
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      await res.body?.cancel();
      if (res.status >= 500) throw new CireServerError(res.status);
      return res.status;
    },
    catch: (cause) => cause,
  }).pipe(
    Effect.retry(RETRY),
    Effect.matchEffect({
      onSuccess: (status) =>
        status >= 200 && status < 300 ? record(trigger, "ok") : rejected(trigger, status),
      onFailure: (cause) => {
        if (cause instanceof CireServerError) return rejected(trigger, cause.status);
        const reason = errorName(cause);
        const timedOut = reason === "TimeoutError" || reason === "AbortError";
        return failed(trigger, reason, timedOut ? "timeout" : "error");
      },
    }),
  );
};

const revokeEach = <R>(
  config: CireOrganiserRevokeConfig,
  trigger: CireSessionRevokeTrigger,
  asksOf: (cireClientId: string) => Effect.Effect<readonly Ask[], unknown, R>,
): Effect.Effect<void, never, R> => {
  const { url, secret, clientId } = config;
  if (url === null || secret === null || clientId === null) {
    const missing = [
      url === null ? "CIRE_API_URL" : null,
      secret === null ? "CIRE_INTERNAL_REVOKE_SECRET" : null,
      clientId === null ? "CIRE_OIDC_CLIENT_ID" : null,
    ]
      .filter((name) => name !== null)
      .join(", ");
    return Effect.logWarning("cire organiser sessions not revoked: back-channel unconfigured").pipe(
      Effect.annotateLogs({ trigger, missing }),
      Effect.andThen(record(trigger, "unconfigured")),
      Effect.withSpan("auth.cire_session.revoke", { attributes: { trigger } }),
    );
  }

  return asksOf(clientId).pipe(
    Effect.flatMap((asks) =>
      Effect.forEach(asks, (ask) => revokeOne(url, secret, ask, trigger), {
        concurrency: CONCURRENCY,
        discard: true,
      }),
    ),
    Effect.catch((cause) =>
      Effect.logError("cire organiser sessions not revoked: profile lookup failed").pipe(
        Effect.annotateLogs({ trigger, reason: errorName(cause) }),
        Effect.andThen(record(trigger, "error")),
      ),
    ),
    Effect.timeoutOrElse({
      duration: RUN_LIMIT,
      orElse: () => failed(trigger, "deadline", "timeout"),
    }),
    Effect.withSpan("auth.cire_session.revoke", { attributes: { trigger } }),
  );
};

/**
 * Asks cire-api to end the organiser sessions of every live profile of
 * `accountId`, when the account has ever signed in to cire. Never fails. Logs
 * neither the secret, the account id nor any profile id.
 */
export const revokeCireOrganiserSessions = (
  config: CireOrganiserRevokeConfig,
  accountId: string,
  trigger: CireSessionRevokeTrigger,
): Effect.Effect<void, never, Db> =>
  revokeEach(config, trigger, (cireClientId) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const cireConsent = and(
        eq(oauthConsents.accountId, accountId),
        eq(oauthConsents.clientId, cireClientId),
      );
      return yield* Effect.tryPromise({
        try: async () =>
          db
            .select({ osnProfileId: users.id, osnAccountId: users.accountId })
            .from(users)
            .where(
              and(
                eq(users.accountId, accountId),
                exists(db.select({ id: oauthConsents.id }).from(oauthConsents).where(cireConsent)),
              ),
            ),
        catch: (cause) => cause,
      });
    }),
  );

/**
 * Asks cire-api to end the organiser sessions of one profile of an account that
 * lives on, from what its deletion wrote, and to delete the guest links it made
 * once it is `"deleted"`. While the outcome is `"unknown"` the profile may
 * still stand, so cire keeps the links. Sent whether or not the account holds a
 * consent to cire, since a guest link outlives that. When the consent to cire
 * named this profile it went too, and no later sign out or email change would
 * reach cire for the account, so each other profile is asked for now as
 * {@link revokeCireOrganiserSessions} asks: its sessions end, and cire forgets
 * the address it keeps for the account's guest links until the next sign-in
 * there. Reads no database. Never fails, and logs no id.
 */
export const revokeCireSessionsOfProfile = (
  config: CireOrganiserRevokeConfig,
  osnAccountId: string,
  osnProfileId: string,
  written: ProfileDeleteWritten,
  trigger: CireSessionRevokeTrigger,
): Effect.Effect<void> =>
  revokeEach(config, trigger, (cireClientId) =>
    Effect.succeed<readonly Ask[]>([
      { osnProfileId, links: written.outcome === "deleted" ? "delete" : "keep" },
      ...(written.consentsOf.includes(cireClientId)
        ? written.otherProfileIds.map((other) => ({ osnProfileId: other, osnAccountId }))
        : []),
    ]),
  );
