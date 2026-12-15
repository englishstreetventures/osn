import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { metricAccountLinkUnlink } from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { runCire } from "../observability";
import { accountLinkService } from "../services/account-link";

/**
 * A host takes a Musubi account off a guest's seat, for a link made by the
 * wrong person:
 *
 *   DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link
 *
 * Gated `weddingEditor()`: owner or editor; a viewer gets 403 `read_only_role`.
 * 404 `guest_not_found` for a seat that is not the wedding's.
 *
 * The answer is `{ linked: false, guestId }` for every seat of the wedding,
 * linked or not, and neither it nor the log line says whose account it was,
 * whether there was one, or whether it had stopped the wedding's emails. After
 * a removal the seat's own address has to be confirmed again before it gets any
 * other email (`accountLinkService.removeByHost`).
 */
export const createOrganiserAccountLinkRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(rateLimitMiddlewareByUser(limiter))
        .delete("/guests/:guestId/account-link", async ({ weddingId, params, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          const { guestId } = params;
          return runCire(
            accountLinkService.removeByHost({ weddingId, guestId }).pipe(
              Effect.provideService(DbService, db),
              Effect.map(() => {
                metricAccountLinkUnlink("ok", "host");
                return { linked: false, guestId };
              }),
              Effect.catchTags({
                GuestNotInWedding: () =>
                  Effect.sync(() => {
                    metricAccountLinkUnlink("error", "host");
                    set.status = 404;
                    return { error: "guest_not_found" };
                  }),
                AccountLinkWriteError: () =>
                  Effect.sync(() => {
                    metricAccountLinkUnlink("error", "host");
                    set.status = 500;
                    return { error: "Could not unlink account" };
                  }),
              }),
            ),
          );
        }),
    );
