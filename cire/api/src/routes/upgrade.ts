import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingMember } from "../middleware/wedding-member";
import { weddingOwner } from "../middleware/wedding-owner";
import { runCire } from "../observability";
import { StartUpgradeSessionBody } from "../schemas/upgrade";
import type { UpgradeCatalogue } from "../services/upgrade-catalogue";
import type { UpgradeService } from "../services/upgrades";

export interface UpgradeDeps {
  readonly catalogue: UpgradeCatalogue;
  readonly upgrades: UpgradeService;
  /**
   * Per-organiser limiter. Starting a purchase spends an outbound Stripe call
   * (two, when it probes an existing session) against the PLATFORM's quota, so
   * without one a single tenant's credentials reach a cross-tenant denial of
   * service. The catalogue read mostly does not — its prices are cached — but
   * it shares the limiter rather than carrying a second one.
   */
  readonly limiter: RateLimiterBackend;
  /** Portal origin, for the two URLs Stripe sends the organiser back to. */
  readonly organiserOrigin: string;
}

function returnUrl(origin: string, weddingId: string, module: string, purchaseId?: string): string {
  const base = origin.replace(/\/+$/, "");
  const params = new URLSearchParams({ w: weddingId, m: module });
  if (purchaseId) params.set("upgrade", purchaseId);
  return `${base}/?${params.toString()}`;
}

const RETURN_MODULES: ReadonlySet<string> = new Set([
  "overview",
  "events",
  "checklist",
  "budget",
  "vendors",
  "registry",
  "guests",
  "invite",
  "settings",
]);

export const createUpgradeRoutes = (db: Db, osnAuthOptions: OsnAuthOptions, deps: UpgradeDeps) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db))
        .use(rateLimitMiddlewareByUser(deps.limiter))
        .get("/upgrade/catalogue", ({ weddingId, weddingTier, set }) => {
          if (!weddingId || !weddingTier) {
            set.status = 500;
            return { error: "internal" };
          }
          return runCire(
            Effect.gen(function* () {
              const entries = yield* deps.catalogue.list(weddingTier);
              return {
                tier: weddingTier,
                upgrades: entries.map((e) => ({
                  tier: e.tier,
                  fromTier: e.fromTier,
                  title: e.title,
                  blurb: e.blurb,
                  amountMinor: e.amountMinor,
                  currency: e.currency,
                })),
              };
            }).pipe(
              Effect.tapDefect((cause) =>
                Effect.logError("upgrade catalogue failed", { weddingId, cause: String(cause) }),
              ),
              Effect.catchDefect(() => {
                set.status = 500;
                return Effect.succeed({ error: "internal" });
              }),
            ),
          );
        })
        .get("/upgrade/purchases/:purchaseId", ({ params, weddingId, set }) => {
          const purchaseId = (params as { purchaseId?: string }).purchaseId;
          if (!weddingId || !purchaseId) {
            set.status = 404;
            return { error: "not_found" };
          }
          return runCire(
            Effect.gen(function* () {
              const row = yield* deps.upgrades.purchaseStatus(weddingId, purchaseId);
              if (row === null) {
                set.status = 404;
                return { error: "not_found" };
              }
              return { purchase: row };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => {
                set.status = 500;
                return Effect.succeed({ error: "internal" });
              }),
            ),
          );
        }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .use(rateLimitMiddlewareByUser(deps.limiter))
        .post(
          "/upgrade/session",
          { parse: () => ({}) },
          async ({ weddingId, request, osnProfileId, set }) => {
            if (!weddingId || !osnProfileId) {
              set.status = 500;
              return { error: "internal" };
            }
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(StartUpgradeSessionBody)(raw);
                const module =
                  body.module !== undefined && RETURN_MODULES.has(body.module)
                    ? body.module
                    : "overview";
                return yield* deps.upgrades.startPurchase({
                  weddingId,
                  tier: body.tier,
                  actorProfileId: osnProfileId,
                  successUrlFor: (purchaseId) =>
                    returnUrl(deps.organiserOrigin, weddingId, module, purchaseId),
                  cancelUrl: returnUrl(deps.organiserOrigin, weddingId, module),
                });
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => {
                  set.status = 404;
                  return Effect.succeed({ error: "not_purchasable" });
                }),
                Effect.catchTag("UpgradeConflict", (e) => {
                  set.status = 409;
                  return Effect.succeed({ error: e.reason });
                }),
                Effect.catchTag("UpgradeUnavailable", () => {
                  set.status = 404;
                  return Effect.succeed({ error: "not_purchasable" });
                }),
                Effect.catchTag("UpgradeProviderError", (e) =>
                  Effect.logError("upgrade checkout could not be created", {
                    weddingId,
                    reason: e.reason,
                  }).pipe(
                    Effect.andThen(() => {
                      set.status = 502;
                      return Effect.succeed({ error: "payment_provider_unavailable" });
                    }),
                  ),
                ),
                Effect.catchTag("UpgradeWriteError", (e) =>
                  Effect.logError("upgrade purchase write failed", {
                    weddingId,
                    op: e.op,
                    reason: e.reason,
                  }).pipe(
                    Effect.andThen(() => {
                      set.status = 500;
                      return Effect.succeed({ error: "internal" });
                    }),
                  ),
                ),
                Effect.catchDefect(() => {
                  set.status = 500;
                  return Effect.succeed({ error: "internal" });
                }),
              ),
            );
          },
        ),
    );
