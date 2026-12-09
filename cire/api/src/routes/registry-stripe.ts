import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { dispatchNotice } from "../lib/owner-notice-email";
import type { OwnerNotices } from "../lib/owner-notice-email";
import { metricRegistryStripeRetire } from "../metrics";
import type { StripeRetireOutcome } from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingOwner } from "../middleware/wedding-owner";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import { RetireStripeAccountBody, ReuseStripeAccountBody } from "../schemas/registry";
import { accountTypeOf, registryService, settingsForReader } from "../services/registry";
import type { RegistrySettingsDto, RetireReason } from "../services/registry";
import type { StripeClient, StripeError } from "../services/stripe";

const badGateway = (set: { status?: number | string }, weddingId: string) => (error: StripeError) =>
  Effect.logWarning("stripe call failed").pipe(
    Effect.annotateLogs({
      weddingId,
      stripeStatus: error.status ?? "none",
      stripeCode: error.code ?? "none",
    }),
    Effect.andThen(
      Effect.sync(() => {
        set.status = 502;
        return { error: "stripe_unavailable" };
      }),
    ),
  );

const internal = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 500;
    return { error: "Internal error" };
  });

function internalSync(set: { status?: number | string }) {
  set.status = 500;
  return { error: "Internal error" };
}

type ConnectorRefusal = "not_connector" | "connected_meanwhile";

const notConnector = (
  set: { status?: number | string },
  weddingId: string,
  refusal: ConnectorRefusal,
) =>
  Effect.logInfo("stripe onboarding refused").pipe(
    Effect.annotateLogs({ weddingId, refusal }),
    Effect.andThen(
      Effect.sync(() => {
        set.status = 403;
        return { error: "stripe_connector_only" };
      }),
    ),
  );

const logDefect = (weddingId: string) => (cause: unknown) =>
  Effect.logError("registry stripe handler defect", cause).pipe(Effect.annotateLogs({ weddingId }));

const OWNER_READER = { canEdit: true, canManage: true } as const;

type ReuseRefusal = "already_connected" | "not_found" | "owners_differ" | "currency_mismatch";

const reuseRefused = (
  set: { status?: number | string },
  weddingId: string,
  refusal: ReuseRefusal,
  answer: { status: number; error: string; current?: RegistrySettingsDto },
) =>
  Effect.logInfo("stripe account reuse refused").pipe(
    Effect.annotateLogs({ weddingId, refusal }),
    Effect.andThen(
      Effect.sync(() => {
        set.status = answer.status;
        return answer.current
          ? { error: answer.error, settings: settingsForReader(answer.current, OWNER_READER) }
          : { error: answer.error };
      }),
    ),
  );

const manualParse = { parse: () => ({}) };

export interface RegistryStripeDeps {
  /** Absent ⇒ these routes are never mounted. See the header. */
  readonly stripe: StripeClient;
  /**
   * Per-organiser limiter. The onboarding and refresh requests each spend an
   * outbound Stripe call (the account list and the reuse spend none, and share
   * the budget because a Connect press runs one of them before the call it
   * leads to), which is the shape the link-preview route already carries one for: an owner
   * holding the button, or a portal bug polling `refresh`, would otherwise burn
   * the PLATFORM's Stripe quota — a cross-tenant denial of service reached from
   * one tenant's credentials.
   */
  readonly limiter: RateLimiterBackend;
  /** Portal origin, for the two URLs Stripe sends the couple back to. */
  readonly organiserOrigin: string;
  /** Two-letter country for a new connected account. */
  readonly defaultCountry?: string;
  /**
   * Whether this deployment can take a money gift at all (`createApp`). These
   * routes mount on the key alone, so it can be false here; the refresh's
   * `moneyGiftsBlockedBy` is judged on it.
   */
  readonly takesPayments: boolean;
}

function portalRegistryUrl(origin: string, weddingId: string): string {
  return `${origin.replace(/\/+$/, "")}/#/w/${encodeURIComponent(weddingId)}/registry/settings`;
}

export const createRegistryStripeRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: RegistryStripeDeps,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .use(weddingTier(db, "gold"))
        .use(rateLimitMiddlewareByUser(deps.limiter))
        .post("/registry/stripe/session", ({ weddingId, osnProfileId, set }) => {
          if (!weddingId || !osnProfileId) return internalSync(set);
          return runCire(
            Effect.gen(function* () {
              const settings = yield* registryService.settingsOnly(weddingId);
              let accountId = settings.stripeAccountId;
              let chargesEnabled = settings.stripeChargesEnabled;
              let payoutsEnabled = settings.stripePayoutsEnabled;
              if (accountTypeOf(settings) === "standard") {
                return yield* Effect.logInfo("stripe onboarding refused").pipe(
                  Effect.annotateLogs({ weddingId, refusal: "standard_account" }),
                  Effect.andThen(
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "stripe_standard_account" };
                    }),
                  ),
                );
              }
              if (accountId && settings.stripeConnectedByOsnProfileId !== osnProfileId) {
                return yield* notConnector(set, weddingId, "not_connector");
              }
              if (!accountId) {
                const generation = settings.stripeAccountGeneration;
                const created = yield* deps.stripe.createAccount({
                  country: deps.defaultCountry ?? "AU",
                  weddingId,
                  generation,
                });
                const saved = yield* registryService
                  .attachStripeAccount(weddingId, created, osnProfileId, { generation })
                  .pipe(
                    Effect.tapDefect(() =>
                      Effect.logError("stripe account created but not stored").pipe(
                        Effect.annotateLogs({ weddingId, stripeAccountId: created.id }),
                      ),
                    ),
                  );
                if (!saved) {
                  yield* Effect.logError("stripe account created but not stored").pipe(
                    Effect.annotateLogs({ weddingId, stripeAccountId: created.id }),
                  );
                  const refusal = yield* registryService.stripeAttachRefusal(
                    weddingId,
                    osnProfileId,
                  );
                  if (refusal === "account_changed") {
                    return yield* Effect.logInfo("stripe onboarding refused").pipe(
                      Effect.annotateLogs({ weddingId, refusal: "account_changed" }),
                      Effect.andThen(
                        Effect.sync(() => {
                          set.status = 409;
                          return { error: "stripe_account_changed" };
                        }),
                      ),
                    );
                  }
                  return yield* Effect.sync(() => {
                    set.status = 403;
                    return { error: "forbidden" };
                  });
                }
                if (saved.stripeAccountId !== created.id) {
                  yield* Effect.logError("stripe account created but not stored").pipe(
                    Effect.annotateLogs({ weddingId, stripeAccountId: created.id }),
                  );
                }
                if (saved.stripeConnectedByOsnProfileId !== osnProfileId) {
                  return yield* notConnector(set, weddingId, "connected_meanwhile");
                }
                if (accountTypeOf(saved) === "standard") {
                  return yield* Effect.logInfo("stripe onboarding refused").pipe(
                    Effect.annotateLogs({ weddingId, refusal: "standard_account" }),
                    Effect.andThen(
                      Effect.sync(() => {
                        set.status = 409;
                        return { error: "stripe_standard_account" };
                      }),
                    ),
                  );
                }
                accountId = saved.stripeAccountId ?? created.id;
                chargesEnabled = saved.stripeChargesEnabled;
                payoutsEnabled = saved.stripePayoutsEnabled;
              }

              const returnUrl = portalRegistryUrl(deps.organiserOrigin, weddingId);
              const link = yield* deps.stripe.createAccountLink({
                accountId,
                refreshUrl: returnUrl,
                returnUrl,
              });

              return {
                url: link.url,
                expiresAt: link.expiresAt,
                status: { connected: true, chargesEnabled, payoutsEnabled },
              };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("StripeError", badGateway(set, weddingId)),
              Effect.tapDefect(logDefect(weddingId)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .post("/registry/stripe/refresh", ({ weddingId, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            Effect.gen(function* () {
              const before = yield* registryService.stripeStatus(weddingId, deps);
              if (!before.accountId) return before.status;
              const account = yield* deps.stripe.retrieveAccount(before.accountId);
              return yield* registryService.refreshStripeStatus(weddingId, account, deps);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("StripeError", badGateway(set, weddingId)),
              Effect.tapDefect(logDefect(weddingId)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .get("/registry/stripe/accounts", ({ weddingId, osnProfileId, set }) => {
          if (!weddingId || !osnProfileId) return internalSync(set);
          return runCire(
            registryService.reusableStripeAccounts(weddingId, osnProfileId).pipe(
              Effect.map((accounts) => ({ accounts })),
              Effect.provideService(DbService, db),
              Effect.tapDefect(logDefect(weddingId)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .post(
          "/registry/stripe/reuse",
          async ({ weddingId, osnProfileId, request, set }) => {
            if (!weddingId || !osnProfileId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(ReuseStripeAccountBody)(raw);
                const settings = yield* registryService.adoptStripeAccount(
                  weddingId,
                  body.fromWeddingId,
                  osnProfileId,
                  deps,
                );
                yield* Effect.logInfo("stripe account reused").pipe(
                  Effect.annotateLogs({ weddingId }),
                );
                return { settings: settingsForReader(settings, OWNER_READER) };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () =>
                  Effect.sync(() => {
                    set.status = 400;
                    return { error: "Missing or invalid fields" };
                  }),
                ),
                Effect.catchTag("StripeAlreadyConnected", (e) =>
                  reuseRefused(set, weddingId, "already_connected", {
                    status: 409,
                    error: "stripe_already_connected",
                    current: e.current,
                  }),
                ),
                Effect.catchTag("StripeAccountNotFound", () =>
                  reuseRefused(set, weddingId, "not_found", {
                    status: 404,
                    error: "stripe_account_not_found",
                  }),
                ),
                Effect.catchTag("StripeOwnersDiffer", (e) =>
                  reuseRefused(set, weddingId, "owners_differ", {
                    status: 409,
                    error: "stripe_owners_differ",
                    current: e.current,
                  }),
                ),
                Effect.catchTag("CurrencyMismatch", (e) =>
                  reuseRefused(set, weddingId, "currency_mismatch", {
                    status: 409,
                    error: "currency_mismatch",
                    current: e.current,
                  }),
                ),
                Effect.tapDefect(logDefect(weddingId)),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
          manualParse,
        ),
    );

export interface RegistryStripeRetireDeps {
  /**
   * The onboarding routes' per-organiser limiter. A retire calls Stripe for
   * nothing, but it is usually followed by a connect that does, so one budget
   * paces the pair.
   */
  readonly limiter: RateLimiterBackend;
  /** Whether this deployment can take a money gift at all (`createApp`). */
  readonly takesPayments: boolean;
  /** Absent where notices are not configured: the retire still happens. */
  readonly ownerNotices?: OwnerNotices;
}

const retiredBy = (reason: RetireReason) =>
  reason === "replaced" ? "other_owner" : reason === "holder_absent" ? "absent_holder" : "holder";

type RetireRefusal = Exclude<StripeRetireOutcome, RetireReason>;

const retireRefused = (
  set: { status?: number | string },
  weddingId: string,
  refusal: RetireRefusal,
  answer: { status: number; error: string; current?: RegistrySettingsDto },
) =>
  Effect.logInfo("stripe account retire refused").pipe(
    Effect.annotateLogs({ weddingId, refusal }),
    Effect.andThen(
      Effect.sync(() => {
        metricRegistryStripeRetire(refusal);
        set.status = answer.status;
        return answer.current
          ? { error: answer.error, settings: settingsForReader(answer.current, OWNER_READER) }
          : { error: answer.error };
      }),
    ),
  );

/**
 * `POST …/registry/stripe/retire`, body `{ handTo: string | null, generation:
 * number }`. Mounted on every deployment: see the header.
 */
export const createRegistryStripeRetireRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: RegistryStripeRetireDeps,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .use(rateLimitMiddlewareByUser(deps.limiter))
        .post(
          "/registry/stripe/retire",
          async ({ weddingId, osnProfileId, request, set }) => {
            if (!weddingId || !osnProfileId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(RetireStripeAccountBody)(raw);
                const read = yield* registryService.settingsOnly(weddingId);
                const done = yield* registryService.retireStripeAccount(
                  {
                    weddingId,
                    osnProfileId,
                    handTo: body.handTo,
                    accountId: read.stripeAccountId,
                    generation: body.generation,
                  },
                  deps,
                );
                yield* Effect.logInfo("stripe account retired").pipe(
                  Effect.annotateLogs({
                    weddingId,
                    by: retiredBy(done.reason),
                    handed: done.reason === "handed_over" ? "yes" : "no",
                  }),
                );
                metricRegistryStripeRetire(done.reason);
                if (deps.ownerNotices) {
                  yield* dispatchNotice(
                    request,
                    deps.ownerNotices
                      .payoutRetired({
                        weddingId,
                        actorOsnProfileId: osnProfileId,
                        reason: done.reason,
                        handToOsnProfileId: body.handTo,
                        holderOsnProfileId:
                          done.reason === "replaced" ? read.stripeConnectedByOsnProfileId : null,
                      })
                      .pipe(Effect.provideService(DbService, db)),
                  );
                }
                return { settings: settingsForReader(done.settings, OWNER_READER) };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () =>
                  retireRefused(set, weddingId, "invalid", {
                    status: 400,
                    error: "Missing or invalid fields",
                  }),
                ),
                Effect.catchTag("StripeRetireForbidden", () =>
                  retireRefused(set, weddingId, "forbidden", { status: 403, error: "forbidden" }),
                ),
                Effect.catchTag("StripeAccountChanged", (e) =>
                  retireRefused(set, weddingId, "account_changed", {
                    status: 409,
                    error: "stripe_account_changed",
                    current: e.current,
                  }),
                ),
                Effect.catchTag("HandoverNotOwner", () =>
                  retireRefused(set, weddingId, "handover_not_owner", {
                    status: 409,
                    error: "handover_not_owner",
                  }),
                ),
                Effect.tapDefect(logDefect(weddingId)),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
          manualParse,
        ),
    );
