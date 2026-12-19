import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingOwner } from "../middleware/wedding-owner";
import { runCire } from "../observability";
import { RedeemUnlockCodeBody } from "../schemas/unlock-code";
import { unlockCodeService } from "../services/unlock-codes";

export const createUnlockCodeRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .use(rateLimitMiddlewareByUser(limiter))
        .post(
          "/unlock-code",
          { parse: () => ({}) },
          async ({ weddingId, osnProfileId, request, set }) => {
            if (!weddingId || !osnProfileId) {
              set.status = 500;
              return { error: "internal" };
            }
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(RedeemUnlockCodeBody)(raw);
                return yield* unlockCodeService.redeem({
                  weddingId,
                  osnProfileId,
                  unlockCode: body.unlockCode,
                });
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => {
                  set.status = 400;
                  return Effect.succeed({ error: "Missing or invalid fields" });
                }),
                Effect.catchTag("UnlockCodeRefused", () => {
                  set.status = 404;
                  return Effect.succeed({ error: "unlock_code_invalid" });
                }),
                Effect.catchTag("UnlockCodeTierHeld", (e) => {
                  set.status = 409;
                  return Effect.succeed({ error: "tier_already_held", tier: e.tier });
                }),
                Effect.catchTag("UnlockCodePurchaseInFlight", () => {
                  set.status = 409;
                  return Effect.succeed({ error: "purchase_in_flight" });
                }),
                Effect.catchTag("UnlockCodeWriteError", () => {
                  set.status = 500;
                  return Effect.succeed({ error: "internal" });
                }),
                Effect.tapDefect((cause) =>
                  Effect.logError("unlock code route failed", {
                    weddingId,
                    cause: String(cause),
                  }),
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
