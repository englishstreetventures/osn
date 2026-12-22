import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { getClientIp, isUnresolvedIp } from "../lib/client-ip";
import { metricOrganiserSessionRevoked } from "../metrics";
import { runCire } from "../observability";
import { organiserSessionService } from "../services/organiser-session";

const PREFIX = "/internal";

/**
 * Back-channel organiser-session revocation.
 *
 * An organiser's cire session is a 7-day opaque cookie minted from an OSN OIDC
 * sign-in; cire holds no other live credential for them. Left alone it lives out
 * its full TTL whatever happens on the OSN side. osn-api calls this endpoint,
 * once per profile of the account, when the account signs out everywhere else,
 * revokes cire's connection, changes its email, disowns a recovery or asks for
 * its deletion, and for a profile deleted from an account that lives on
 * (`osn/api/src/services/cire-organiser-revoke.ts`),
 * without touching the normal 7-day sliding window. It maps 1:1 onto
 * `revokeAllForProfile`.
 *
 * The body is `{ osnProfileId, osnAccountId?, links?, requestId? }`. With the
 * account id, the address kept for the account's guest links goes whichever
 * profile made them; without it, only where this profile made one. For one
 * profile of an account that lives on, osn-api sends `links` in its place, and
 * no address goes: `"delete"`, for a profile that is gone, deletes the guest
 * links it made, and `"keep"` leaves them. A body with `linksProfileId` and no
 * `links` is read as `"keep"` when it names the profile itself, and as
 * `"delete"` when it names another. A body that names the account and says what
 * becomes of the links, in either form, asks for two different things and
 * answers 400.
 * `requestId` is a UUID, the same in every try of one request, so a try of a
 * request already carried out changes nothing; a request without one is always
 * new. A field the route does not know is ignored, because the two Workers
 * deploy apart.
 *
 * **Auth.** cire-api is otherwise only an ARC *client* (it signs tokens to call
 * osn-api) and has no inbound ARC verifier — standing up osn-api key
 * distribution + a workerd-safe ARC receiver here is out of proportion to one
 * revoke hook. So this mirrors OSN's documented internal-bootstrap posture
 * (`Authorization: Bearer <shared secret>`, see `[[wiki/osn/arc-tokens]]`):
 * a single shared secret (`CIRE_INTERNAL_REVOKE_SECRET`, a wrangler secret),
 * compared in constant time. An absent secret, or one shorter than
 * {@link MIN_REVOKE_SECRET_LENGTH} characters, leaves the route DISABLED (503),
 * never open. osn-api holds the same secret and sends it as the bearer token;
 * the inventory shares one value between the two Workers.
 *
 * **Rate limit.** Only a refused caller spends the per-IP limiter. osn-api's
 * requests come through Cloudflare's Worker egress, which Cloudflare documents
 * as one address shared by every Worker, so a bucket every request spent could
 * be emptied by anyone's Worker and would then refuse the real caller; a
 * caller holding the secret is never limited. A
 * wrong or missing secret spends the bucket first, so guessing stays slow,
 * and an unresolved client address is refused as everywhere else.
 *
 * Mounted BEFORE the app-wide CSRF origin guard (same as the CSP-report
 * collector): this is a server-to-server POST with no browser `Origin`, so the
 * guard — which 403s a state-changing request lacking an allowlisted Origin —
 * must not gate it. The bearer secret is what authenticates it, not an Origin.
 */

export interface InternalRevokeRouteOptions {
  /**
   * Shared secret the caller (osn-api) must present as `Authorization: Bearer`.
   * `null`/absent, or shorter than {@link MIN_REVOKE_SECRET_LENGTH}, ⇒ the
   * endpoint is disabled and answers 503.
   */
  revokeSecret: string | null;
  /** Per-IP limiter for refused callers (fail-closed on an unresolved IP). */
  limiter: RateLimiterBackend;
}

const bearer = (header: string | null): string | null => {
  if (!header) return null;
  const prefix = "Bearer ";
  if (!header.startsWith(prefix)) return null;
  const token = header.slice(prefix.length).trim();
  return token.length > 0 ? token : null;
};

/** The shortest secret the route accepts; a shorter one leaves it disabled (503). */
export const MIN_REVOKE_SECRET_LENGTH = 32;

const ProfileId = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^usr_[A-Za-z0-9_]+$/),
);

const RevokeBody = Schema.Struct({
  osnProfileId: ProfileId,
  links: Schema.optional(Schema.Literals(["delete", "keep"])),
  linksProfileId: Schema.optional(ProfileId),
  osnAccountId: Schema.optional(
    Schema.String.check(Schema.isMaxLength(64), Schema.isPattern(/^acc_[A-Za-z0-9_]+$/)),
  ),
  requestId: Schema.optional(
    Schema.String.check(Schema.isPattern(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)),
  ),
});

export const createInternalRevokeRoutes = (
  db: Db,
  { revokeSecret, limiter }: InternalRevokeRouteOptions,
) =>
  new Elysia({ prefix: PREFIX }).post(
    "/revoke-organiser-sessions",
    { parse: () => ({}) },
    async ({ request, set }) => {
      if (!revokeSecret || revokeSecret.length < MIN_REVOKE_SECRET_LENGTH) {
        metricOrganiserSessionRevoked("disabled");
        set.status = 503;
        return { error: "revocation_unavailable" };
      }

      const presented = bearer(request.headers.get("authorization"));
      if (!presented || !timingSafeEqualString(revokeSecret, presented)) {
        const ip = getClientIp(request.headers);
        if (isUnresolvedIp(ip) || !(await limiter.check(ip))) {
          set.status = 429;
          set.headers["retry-after"] = "60";
          return { error: "Too many requests" };
        }
        metricOrganiserSessionRevoked("unauthorised");
        set.status = 401;
        return { error: "unauthorised" };
      }

      const raw: unknown = await request.json().catch(() => null);
      const body = Schema.decodeUnknownOption(RevokeBody)(raw);
      if (Option.isNone(body)) {
        metricOrganiserSessionRevoked("error");
        set.status = 400;
        return { error: "invalid_request" };
      }
      const { osnProfileId, osnAccountId, requestId, linksProfileId } = body.value;
      let { links } = body.value;
      // DEFER: bounded until englishstreetventures/osn#2865 lands.
      if (linksProfileId !== undefined) {
        links ??= linksProfileId === osnProfileId ? "keep" : "delete";
      }
      if (links !== undefined && osnAccountId !== undefined) {
        metricOrganiserSessionRevoked("error");
        set.status = 400;
        return { error: "invalid_request" };
      }

      const ok = await runCire(
        organiserSessionService
          .revokeAllForProfile(osnProfileId, osnAccountId, requestId, links)
          .pipe(
            Effect.as(true),
            Effect.provideService(DbService, db),
            Effect.catchTag("OrganiserSessionWriteError", () => Effect.succeed(false)),
          ),
      );
      if (!ok) {
        metricOrganiserSessionRevoked("error");
        set.status = 500;
        return { error: "revoke_failed" };
      }

      metricOrganiserSessionRevoked("ok");
      return { ok: true };
    },
  );
