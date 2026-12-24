import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { getClientIp, isUnresolvedIp } from "../lib/client-ip";
import { metricRegistryStripeOAuth } from "../metrics";
import type { StripeOAuthOutcome } from "../metrics";
import { osnAuth, resolveOsnProfileId } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingOwner } from "../middleware/wedding-owner";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import { sha256Hex } from "../services/email-suppression";
import { registryService, settingsForReader } from "../services/registry";
import type { StripeAccount, StripeClient } from "../services/stripe";
import { STRIPE_OAUTH_CALLBACK_PATH } from "../services/stripe-connect-oauth";
import type { StripeConnectOAuth } from "../services/stripe-connect-oauth";

/** How long a started connect may take: Stripe's page can include making a login. */
export const STRIPE_OAUTH_STATE_LIFETIME_MS = 30 * 60 * 1000;

const OAUTH_STATE = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/;

const MAX_CODE_LENGTH = 256;

const OWNER_READER = { canEdit: true, canManage: true } as const;

export interface RegistryStripeOAuthDeps {
  readonly stripe: StripeClient;
  readonly oauth: StripeConnectOAuth;
  /** The onboarding routes' per-organiser limiter: the start shares its budget. */
  readonly limiter: RateLimiterBackend;
  /**
   * The callback's own, per IP. It is a page load from Stripe that only a
   * valid state lets spend a Stripe call, and every valid state needs a start,
   * which the per-organiser limiter bounds.
   */
  readonly callbackLimiter: RateLimiterBackend;
  /** Portal origin, where every callback answer sends the browser. */
  readonly organiserOrigin: string;
  /** Whether this deployment takes money gifts, for the settings a 409 carries. */
  readonly takesPayments: boolean;
}

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

const hashOf = (state: string) => Effect.promise(() => sha256Hex(state));

export const createRegistryStripeOAuthRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: RegistryStripeOAuthDeps,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .use(weddingTier(db, "gold"))
        .use(rateLimitMiddlewareByUser(deps.limiter))
        .post("/registry/stripe/oauth", ({ weddingId, osnProfileId, set }) => {
          if (!weddingId || !osnProfileId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const settings = yield* registryService.settingsView(weddingId, deps);
              if (settings.stripeConnected) {
                set.status = 409;
                return {
                  error: "stripe_already_connected",
                  settings: settingsForReader(settings, OWNER_READER),
                };
              }
              const state = `${weddingId}.${randomToken()}`;
              const now = Temporal.Now.instant();
              yield* registryService.issueStripeOAuthState({
                weddingId,
                osnProfileId,
                stateHash: yield* hashOf(state),
                expiresAt: now.add({ milliseconds: STRIPE_OAUTH_STATE_LIFETIME_MS }),
                now,
              });
              return { url: deps.oauth.authorizeUrl(state) };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.tapDefect((cause) =>
                Effect.logError("registry stripe oauth defect", cause).pipe(
                  Effect.annotateLogs({ weddingId }),
                ),
              ),
              Effect.catchDefect(() =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        }),
    );

interface Landing {
  readonly outcome: StripeOAuthOutcome;
  readonly weddingId?: string;
}

type CallbackQuery = Readonly<Record<string, string | undefined>>;

interface ConnectedAccount {
  accountId: string | null;
}

function queryString(query: CallbackQuery, key: string): string | null {
  const value = query[key];
  return typeof value === "string" ? value : null;
}

export const createStripeOAuthCallbackRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: RegistryStripeOAuthDeps,
) => {
  const portal = deps.organiserOrigin.replace(/\/+$/, "");

  const land = ({ outcome, weddingId }: Landing): Response => {
    metricRegistryStripeOAuth(outcome);
    const hash = weddingId ? `#/w/${encodeURIComponent(weddingId)}/registry/settings` : "";
    return new Response(null, {
      status: 302,
      headers: {
        location: `${portal}/?stripe_connect=${outcome}${hash}`,
        "cache-control": "no-store",
      },
    });
  };

  const handBack = (accountId: string, weddingId: string) =>
    Effect.gen(function* () {
      if (yield* registryService.stripeAccountNamed(accountId)) return;
      const handedBack = yield* deps.oauth.deauthorize(accountId).pipe(
        Effect.as(true),
        Effect.catchTag("StripeError", () =>
          Effect.logError("stripe account connected but not stored").pipe(
            Effect.annotateLogs({ weddingId, stripeAccountId: accountId }),
            Effect.as(false),
          ),
        ),
      );
      if (!handedBack) return;
      if (yield* registryService.detachStripeAccount({ accountId })) {
        yield* Effect.logError("stripe account handed back while a wedding connected it").pipe(
          Effect.annotateLogs({ weddingId, stripeAccountId: accountId }),
        );
      }
    });

  const connect = (
    query: CallbackQuery,
    caller: string,
    weddingId: string,
    state: string,
    connected: ConnectedAccount,
  ) =>
    Effect.gen(function* () {
      const used = yield* registryService.consumeStripeOAuthState({
        weddingId,
        osnProfileId: caller,
        stateHash: yield* hashOf(state),
        now: Temporal.Now.instant(),
      });
      if (!used) return { outcome: "expired" } satisfies Landing;
      const at = (outcome: StripeOAuthOutcome): Landing => ({ outcome, weddingId });

      if (queryString(query, "error") !== null) return at("denied");

      const target = yield* registryService.stripeOAuthTarget(weddingId, caller);
      if (!target.allowed) return at("forbidden");
      if (target.hasAccount) return at("already_connected");

      const code = queryString(query, "code");
      if (!code || code.length > MAX_CODE_LENGTH) return at("rejected");

      const exchanged = yield* deps.oauth.exchangeCode(code).pipe(
        Effect.map(({ accountId }) => ({ accountId })),
        Effect.catchTag("StripeError", (error) =>
          Effect.logWarning(
            error.reason === "timeout"
              ? "stripe oauth exchange timed out"
              : "stripe oauth exchange refused",
          ).pipe(
            Effect.annotateLogs({
              weddingId,
              stripeStatus: error.status ?? "none",
              stripeCode: error.code ?? "none",
            }),
            Effect.as({
              outcome: (error.status === 400 ? "rejected" : "unavailable") as StripeOAuthOutcome,
              handBack: null as string | null,
            }),
          ),
        ),
        Effect.catchTag("OAuthReplyError", (error) =>
          Effect.logWarning("stripe oauth reply unusable").pipe(
            Effect.annotateLogs({ weddingId }),
            Effect.as({
              outcome: "unavailable" as StripeOAuthOutcome,
              handBack: error.connectedAccountId,
            }),
          ),
        ),
      );
      if ("outcome" in exchanged) {
        if (exchanged.handBack) yield* handBack(exchanged.handBack, weddingId);
        return at(exchanged.outcome);
      }
      const { accountId } = exchanged;
      connected.accountId = accountId;
      const refuse = (outcome: StripeOAuthOutcome) =>
        handBack(accountId, weddingId).pipe(Effect.as(at(outcome)));

      const account: StripeAccount | null = yield* deps.stripe
        .retrieveAccount(accountId)
        .pipe(
          Effect.catchTag("StripeError", () =>
            Effect.logWarning("stripe account read failed after connect").pipe(
              Effect.annotateLogs({ weddingId }),
              Effect.as(null),
            ),
          ),
        );
      if (!account || account.type !== "standard") return yield* refuse("unavailable");
      if (
        account.defaultCurrency !== null &&
        account.defaultCurrency.toUpperCase() !== target.currency.toUpperCase()
      ) {
        return yield* refuse("currency_mismatch");
      }

      const saved = yield* registryService.attachStripeAccount(
        weddingId,
        {
          id: accountId,
          chargesEnabled: account.chargesEnabled,
          payoutsEnabled: account.payoutsEnabled,
          defaultCurrency: account.defaultCurrency,
        },
        caller,
        { accountType: "standard", ownersMustFit: true },
      );
      if (!saved) {
        return yield* refuse(
          yield* registryService.stripeOAuthRefusal(
            weddingId,
            caller,
            accountId,
            account.defaultCurrency,
          ),
        );
      }
      if (saved.stripeAccountId !== accountId || saved.stripeConnectedByOsnProfileId !== caller) {
        return yield* refuse("already_connected");
      }
      yield* Effect.logInfo("stripe account connected").pipe(
        Effect.annotateLogs({ weddingId, via: "oauth" }),
      );
      return at("connected");
    });

  return new Elysia().get(STRIPE_OAUTH_CALLBACK_PATH, async ({ request, query }) => {
    const ip = getClientIp(request.headers);
    if (isUnresolvedIp(ip) || !(await deps.callbackLimiter.check(ip))) {
      return land({ outcome: "unavailable" });
    }
    const raw = queryString(query, "state");
    const parsed = raw === null ? null : OAUTH_STATE.exec(raw);
    if (!raw || !parsed?.[1]) return land({ outcome: "expired" });
    const weddingId = parsed[1];

    const caller = await resolveOsnProfileId(request, osnAuthOptions).catch(() => undefined);
    if (!caller) return land({ outcome: "signed_out" });

    const connected: ConnectedAccount = { accountId: null };
    const landing = await runCire(
      connect(query, caller, weddingId, raw, connected).pipe(
        Effect.provideService(DbService, db),
        Effect.tapDefect((cause) =>
          Effect.logError("stripe oauth callback defect", cause).pipe(
            Effect.annotateLogs({ weddingId }),
          ),
        ),
        Effect.catchDefect(() =>
          (connected.accountId
            ? handBack(connected.accountId, weddingId).pipe(Effect.provideService(DbService, db))
            : Effect.void
          ).pipe(
            Effect.catchDefect(() => Effect.void),
            Effect.as({ outcome: "unavailable" } as Landing),
          ),
        ),
      ),
    );
    return land(landing);
  });
};
