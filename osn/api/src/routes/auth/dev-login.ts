import { accounts, organisationMembers, organisations, passkeys, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import { commitBatch } from "@shared/db-utils";
import { createRateLimiter, isUnresolvedIp } from "@shared/rate-limit";
import { sql } from "drizzle-orm";
import { Effect } from "effect";
import { Elysia, t } from "elysia";

import { now, toDbDate } from "../../lib/clock";
import type { AuthRouteContext } from "./context";
import { toTokenResponseCookieOnly } from "./context";
import { errorResponse, publicProfile, tokenResponse } from "./response-schemas";

/**
 * The one account this route can ever sign in as. `profileId` is the exact id
 * the cire dev seed writes as the seeded wedding's owner
 * (`DEV_OWNER_PROFILE_ID` in `cire/db/seed/data/wedding.ts`), so the organiser
 * portal opens on real seeded data rather than an empty dashboard for a
 * stranger.
 *
 * `handle` is in `RESERVED_HANDLES`, so no real dev-tier registration can take
 * it first and silently divert the provisioning insert.
 */
export const DEV_PRINCIPAL = {
  accountId: "acc_dev_bootstrap",
  profileId: "usr_dev_bootstrap_owner",
  organisationId: "org_dev_bootstrap",
  membershipId: "orgm_dev_bootstrap",
  email: "dev@seed.osn.dev",
  passkeyUserId: "pku_dev_bootstrap",
  handle: "dev_bootstrap",
  displayName: "Dev Bootstrap",
  organisationHandle: "dev_bootstrap_org",
  organisationName: "Dev Bootstrap Org",
  /**
   * The principal's passkey, which no authenticator holds: an ordinary
   * session counts only on an account that holds a passkey
   * (`ordinarySessionAllowed`), and nobody can enrol one for this account.
   * The id has the shape of any passkey's. Renaming or removing it takes a
   * passkey step-up, so a second, real passkey on the account (one enrolled
   * behind an emailed step-up may act on it only after 72 hours); the next
   * sign-in writes it again. The public key is not a key, so no assertion
   * ever verifies against it.
   */
  passkeyId: "pk_000000000001",
  passkeyCredentialId: "ZGV2LWxvZ2luLXByaW5jaXBhbC1uby1hdXRoZW50aWNhdG9y",
} as const;

export interface DevLoginConfig {
  /** `DEV_LOGIN_SECRET`. Compared in constant time. */
  secret: string;
  /**
   * Origins a `return_to` may redirect to, from `DEV_LOGIN_RETURN_ORIGINS`
   * (comma-separated). Its own var rather than the tier's CORS allowlist: the
   * portals that want a redirect (the dev cire organiser portal) are not the
   * origins that make credentialed fetches to the identity Worker, and
   * widening `OSN_CORS_ORIGIN` to cover them would widen the CSRF origin guard
   * for every route. Empty ⇒ no `return_to` is ever accepted. An off-list
   * target is a 400, never a redirect.
   */
  allowedReturnOrigins: readonly string[];
}

const provision = Effect.gen(function* () {
  const { db } = yield* Db;
  const ts = toDbDate(now());
  yield* Effect.tryPromise(() =>
    commitBatch(db, [
      db
        .insert(accounts)
        .values({
          id: DEV_PRINCIPAL.accountId,
          email: DEV_PRINCIPAL.email,
          passkeyUserId: DEV_PRINCIPAL.passkeyUserId,
          createdAt: ts,
          updatedAt: ts,
        })
        .onConflictDoNothing(),
      db
        .insert(users)
        .values({
          id: DEV_PRINCIPAL.profileId,
          accountId: DEV_PRINCIPAL.accountId,
          handle: DEV_PRINCIPAL.handle,
          displayName: DEV_PRINCIPAL.displayName,
          isDefault: sql<boolean>`(NOT EXISTS (SELECT 1 FROM ${users} WHERE ${users.accountId} = ${DEV_PRINCIPAL.accountId} AND ${users.isDefault} = 1))`,
          createdAt: ts,
          updatedAt: ts,
        })
        .onConflictDoNothing(),
      db
        .insert(organisations)
        .values({
          id: DEV_PRINCIPAL.organisationId,
          handle: DEV_PRINCIPAL.organisationHandle,
          name: DEV_PRINCIPAL.organisationName,
          ownerId: DEV_PRINCIPAL.profileId,
          createdAt: ts,
          updatedAt: ts,
        })
        .onConflictDoNothing(),
      db
        .insert(organisationMembers)
        .values({
          id: DEV_PRINCIPAL.membershipId,
          organisationId: DEV_PRINCIPAL.organisationId,
          profileId: DEV_PRINCIPAL.profileId,
          role: "admin",
          createdAt: ts,
        })
        .onConflictDoNothing(),
    ]),
  );
});

const ensurePasskey = Effect.gen(function* () {
  const { db } = yield* Db;
  yield* Effect.tryPromise(() =>
    db
      .insert(passkeys)
      .values({
        id: DEV_PRINCIPAL.passkeyId,
        accountId: DEV_PRINCIPAL.accountId,
        credentialId: DEV_PRINCIPAL.passkeyCredentialId,
        publicKey: "AAAA",
        counter: 0,
        createdAt: toDbDate(now()),
        label: "Dev sign-in (no device)",
        provenanceAmr: "webauthn",
      })
      .onConflictDoNothing({ target: passkeys.id }),
  );
});

function returnToAllowed(target: string, allowed: readonly string[]): boolean {
  try {
    return allowed.includes(new URL(target).origin);
  } catch {
    return false;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function devLoginPage(returnTo: string): string {
  const hidden = returnTo
    ? `<input type="hidden" name="return_to" value="${escapeHtml(returnTo)}">`
    : "";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Dev sign-in</title><body><form method="post" action="/dev/login/form"><label>Dev login secret <input type="password" name="secret" required autocomplete="off"></label>${hidden}<button type="submit">Sign in</button></form></body></html>`;
}

export function createDevLoginRoutes(ctx: AuthRouteContext, config: DevLoginConfig) {
  const { auth, run, handleError, resolveIp, socketIpOf, sessionMetaFrom, replaceSession } = ctx;

  const limiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
  const UNRESOLVED_BUCKET = "dev-login:unresolved";

  const signInEffect = (headers: Record<string, string | undefined>, socketIp: string | null) =>
    Effect.gen(function* () {
      yield* Effect.logWarning("dev-login: minting a session for the dev principal", {
        profileId: DEV_PRINCIPAL.profileId,
      });

      let profile = yield* auth.findProfileById(DEV_PRINCIPAL.profileId);
      if (!profile) {
        yield* provision.pipe(
          Effect.catch((cause) => Effect.logError("dev-login: provisioning failed", { cause })),
        );
        profile = yield* auth.findProfileById(DEV_PRINCIPAL.profileId);
      }
      if (!profile) return null;
      const keyed = yield* ensurePasskey.pipe(
        Effect.as(true),
        Effect.catch((cause) =>
          Effect.logError("dev-login: the principal's passkey could not be written", {
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
      if (!keyed) return null;

      const session = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
        undefined,
        sessionMetaFrom(headers, socketIp),
        null,
      );
      return { profile, session };
    });

  async function signIn(
    secret: string | undefined,
    headers: Record<string, string | undefined>,
    socketIp: string | null,
  ) {
    const ip = resolveIp(headers, socketIp);
    if (!limiter.check(isUnresolvedIp(ip) ? UNRESOLVED_BUCKET : ip)) {
      return { ok: false, status: 429, body: { error: "rate_limited" } } as const;
    }
    if (!secret || !timingSafeEqualString(secret, config.secret)) {
      return { ok: false, status: 401, body: { error: "unauthorized" } } as const;
    }

    const result = await run(signInEffect(headers, socketIp));
    if (!result) {
      return { ok: false, status: 500, body: { error: "provisioning_failed" } } as const;
    }
    const { profile, session } = result;

    return {
      ok: true,
      cookies: await replaceSession(headers.cookie, session.refreshToken),
      body: { session: toTokenResponseCookieOnly(session), profile: publicProfileOf(profile) },
    } as const;
  }

  const publicProfileOf = (p: {
    id: string;
    handle: string;
    email: string;
    displayName: string | null;
    avatarUrl: string | null;
  }) => ({
    id: p.id,
    handle: p.handle,
    email: p.email,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
  });

  return new Elysia({ prefix: "/dev" })
    .get(
      "/login",
      {
        query: t.Object({ return_to: t.Optional(t.String()) }),
        response: {
          200: t.String(),
          400: errorResponse,
          422: errorResponse,
        },
        detail: {
          summary: "Dev sign-in form (local + dev tiers only)",
          description:
            "A page with a form that posts the dev secret to /dev/login/form. The secret never appears in a URL.",
          tags: ["Auth"],
        },
      },
      ({ query, set, request }) => {
        set.headers["referrer-policy"] = "no-referrer";
        set.headers["cache-control"] = "no-store";
        if (new URL(request.url).searchParams.has("secret")) {
          set.status = 422;
          return { error: "secret_in_url" };
        }
        const returnTo = query.return_to ?? "";
        if (returnTo && !returnToAllowed(returnTo, config.allowedReturnOrigins)) {
          set.status = 400;
          return { error: "invalid_return_to" };
        }
        set.headers["content-type"] = "text/html; charset=utf-8";
        const formActions = returnTo ? `'self' ${new URL(returnTo).origin}` : "'self'";
        set.headers["content-security-policy"] =
          `default-src 'none'; style-src 'unsafe-inline'; form-action ${formActions}`;
        return devLoginPage(returnTo);
      },
    )
    .post(
      "/login/form",
      {
        body: t.Object({ secret: t.String(), return_to: t.Optional(t.String()) }),
        response: {
          200: t.Object({ session: tokenResponse, profile: publicProfile }),
          302: t.String(),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: {
          summary: "Dev sign-in, from the form (local + dev tiers only)",
          description:
            "Mints a real OSN session for the fixed dev principal and, when return_to is allowlisted, redirects there with the cookie set.",
          tags: ["Auth"],
        },
      },
      async ({ body, headers, set, server, request }) => {
        try {
          set.headers["referrer-policy"] = "no-referrer";
          set.headers["cache-control"] = "no-store";
          const returnTo = body.return_to ?? "";
          if (returnTo && !returnToAllowed(returnTo, config.allowedReturnOrigins)) {
            set.status = 400;
            return { error: "invalid_return_to" };
          }
          const result = await signIn(body.secret, headers, socketIpOf({ server, request }));
          if (!result.ok) {
            set.status = result.status;
            return result.body;
          }
          set.headers["set-cookie"] = result.cookies;
          if (returnTo) {
            set.status = 302;
            set.headers["location"] = returnTo;
            return "";
          }
          return result.body;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/login",
      {
        body: t.Object({ secret: t.String() }),
        response: {
          200: t.Object({ session: tokenResponse, profile: publicProfile }),
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: {
          summary: "Dev sign-in, POST form (needs an Origin header)",
          description:
            "Same session as the GET form. The origin guard rejects a POST without an allowlisted Origin header, so callers from a shell should use GET.",
          tags: ["Auth"],
        },
      },
      async ({ body, headers, set, server, request }) => {
        try {
          set.headers["referrer-policy"] = "no-referrer";
          const result = await signIn(body.secret, headers, socketIpOf({ server, request }));
          if (!result.ok) {
            set.status = result.status;
            return result.body;
          }
          set.headers["set-cookie"] = result.cookies;
          return result.body;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    );
}
