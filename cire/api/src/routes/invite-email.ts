import type { EmailService } from "@shared/email";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, type Layer, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { metricGuestCommsPreview } from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { runCire } from "../observability";
import { InviteEmailPreviewBody } from "../schemas/invite-email";
import {
  type GuestCommsLinks,
  type GuestCommsPreview,
  guestCommsService,
} from "../services/guest-comms";

const manualParse = { parse: () => ({}) };

/** What {@link createInviteEmailRoutes} needs to say what a send would do. */
export interface InviteEmailOptions {
  readonly emailLayer: Layer.Layer<EmailService>;
  /** `null` when the link secret or an origin is missing: delivery is off. */
  readonly links: GuestCommsLinks | null;
  readonly limiter: RateLimiterBackend;
}

const answerOf = ({ delivery, toSend, linkedAccount, skipped, households }: GuestCommsPreview) => ({
  delivery: delivery.state,
  addresses: toSend,
  linkedAccounts: linkedAccount,
  skipped,
  households,
});

/**
 * The invitation by email, for a wedding's hosts:
 *
 *   POST /api/organiser/weddings/:weddingId/invite-email/preview  (weddingEditor)
 *
 * What an email to the households picked would do: the addresses and linked
 * accounts it reaches, the households with no address, how many addresses are left
 * out and why, the households whose code was replaced after an earlier invite
 * email, and whether delivery is on. It is a POST for its list of households, and
 * writes nothing. An id of no guest household of this wedding is left out of the
 * answer, whatever it is an id of.
 *
 * Owner and editors only: a viewer sends nothing, and the answer names households.
 * `limiter` counts by the caller's profile, between sign-in and the gate, so a
 * refused request costs the session lookup alone.
 *
 * @see wiki/cire/cire-guest-comms.md
 */
export const createInviteEmailRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  { emailLayer, links, limiter }: InviteEmailOptions,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .post("/invite-email/preview", manualParse, async ({ weddingId, request, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          const raw: unknown = await request.json().catch(() => null);
          return runCire(
            Effect.gen(function* () {
              const { households } = yield* Schema.decodeUnknownEffect(InviteEmailPreviewBody)(raw);
              const seen = yield* guestCommsService.preview(
                { weddingId, kind: "invite_live", households },
                { links },
              );
              yield* Effect.sync(() => metricGuestCommsPreview(seen.delivery.state));
              set.headers["cache-control"] = "no-store";
              return answerOf(seen);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.provide(emailLayer),
              Effect.catchTag("SchemaError", () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Missing or invalid fields" };
                }),
              ),
              Effect.catchDefect(() =>
                Effect.gen(function* () {
                  yield* Effect.logError("invite email preview failed", { weddingId });
                  yield* Effect.sync(() => metricGuestCommsPreview("error"));
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        }),
    );
