import type { RateLimiterBackend } from "@shared/rate-limit";
import type { TurnstileVerifier } from "@shared/turnstile";
import { Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { type Db, DbService } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import type { SupportBotCheck, SupportConfig, SupportRefusal } from "../lib/support-worker";
import { metricOriginGuardRejection } from "../metrics";
import { limitByAddress } from "../middleware/rate-limit";
import { turnstileGate } from "../middleware/turnstile";
import { runCire } from "../observability";
import { OpenSupportBody, type OpenSupportSender } from "../schemas/support-open";
import { createSupportClient, type SupportNotAllowed } from "../services/support";
import { guestSubject, keepStatus } from "../services/support-open";

const manualParse = { parse: () => ({}) };

const MAX_BODY_BYTES = 32 * 1024;

/** The one path the marketing site's browser may call. */
export const SUPPORT_OPEN_PATH = "/api/support/open";

const REFUSALS = {
  bad_request: { status: 400, error: "bad_request" },
  forbidden: { status: 403, error: "forbidden" },
  turnstile_failed: { status: 403, error: "turnstile_failed" },
  off: { status: 404, error: "support_off" },
  wedding_not_found: { status: 404, error: "wedding_not_found" },
  too_many: { status: 429, error: "too_many" },
  unavailable: { status: 503, error: "support_unavailable" },
} as const;

type StatusSet = { status?: number | string };

const refuse = (set: StatusSet, reason: keyof typeof REFUSALS) => {
  const { status, error } = REFUSALS[reason];
  set.status = status;
  return { error };
};

const refusalOf = (reason: SupportRefusal | SupportNotAllowed["reason"]): keyof typeof REFUSALS =>
  reason === "bad_request" || reason === "too_many" || reason === "wedding_not_found"
    ? reason
    : "unavailable";

/** The one origin each kind of sender may send from. One that is unset or empty refuses its kind. */
export type SupportOrigins = Readonly<Record<OpenSupportSender, string | undefined>>;

/** What the open support routes reach besides the database. */
export interface SupportOpenDeps {
  readonly origins: SupportOrigins;
  readonly support: SupportConfig;
  /** With no {@link turnstileVerifier}, `required` shuts the form and `not-needed` opens it unchecked. */
  readonly botCheck: SupportBotCheck;
  /** Checks every send where it is there, whatever {@link botCheck} says. */
  readonly turnstileVerifier: TurnstileVerifier | null;
  /** Per address: `read` is shared with the signed-in routes, under a key of its own. */
  readonly limiters: Readonly<Record<"read" | "send", RateLimiterBackend>>;
}

/**
 * Help for someone with no session, on the invite and the marketing site:
 *
 *   GET  /api/support/open  whether the form may be offered: `{ on }`
 *   POST /api/support/open  sends one request; 201 with its reference
 *
 * Neither reads a cookie, so a guest's ticket names the wedding of the invite it
 * came from and nothing of who they are. Mount them before `originGuard`, which
 * does not know the marketing site: a send names its own origin here, the
 * invite's for `guest` and the marketing site's for `signed_out`.
 *
 * The form is off while `SUPPORT_OPEN` is, where no Worker is bound, and where a
 * check for a bot is required and there is no secret to check with. The read
 * says `on: false` then and asks nothing. Otherwise it is charged to the
 * address, and says what {@link keepStatus} does: off too on a day that is full
 * and while the Worker cannot be asked.
 *
 * A send is refused in this order, each before the next step's cost: 403 for an
 * origin that is neither site's, 404 `support_off`, the limiter's 429 or 503,
 * 413 and 400 for the body, 403 for the other kind's origin, since the kind is
 * in the body, 403 `turnstile_failed`, 404 `wedding_not_found`, then what the
 * Worker answers: 429 `too_many`, 400, or 503 for anything else. It does not ask
 * for the status: the Worker refuses a send past the day's limit itself.
 */
export function createSupportOpenRoutes(
  db: Db,
  { origins, support, botCheck, turnstileVerifier, limiters }: SupportOpenDeps,
) {
  const isOn =
    support.open &&
    support.binding !== null &&
    (turnstileVerifier !== null || botCheck === "not-needed");
  const client = createSupportClient(support.binding);
  const takesTickets = keepStatus(client);
  const limitRead = limitByAddress(limiters.read, "open:");
  const limitSend = limitByAddress(limiters.send);

  const refuseOrigin = (set: StatusSet, reason: "missing" | "mismatch") => {
    metricOriginGuardRejection(reason);
    return refuse(set, "forbidden");
  };

  return new Elysia()
    .onBeforeHandle(({ set }) => {
      set.headers["cache-control"] = "no-store";
    })
    .get(SUPPORT_OPEN_PATH, async (ctx) => {
      if (!isOn) return { on: false };
      return (await limitRead(ctx)) ?? { on: await runCire(takesTickets) };
    })
    .post(SUPPORT_OPEN_PATH, manualParse, async (ctx) => {
      const { request, set } = ctx;
      const origin = request.headers.get("origin");
      if (!origin) return refuseOrigin(set, "missing");
      if (origin !== origins.guest && origin !== origins.signed_out) {
        return refuseOrigin(set, "mismatch");
      }
      if (!isOn) return refuse(set, "off");
      const held = await limitSend(ctx);
      if (held) return held;
      const raw = await readBoundedJson(request, MAX_BODY_BYTES);
      if (raw === null) {
        set.status = 413;
        return PAYLOAD_TOO_LARGE;
      }
      const decoded = Schema.decodeUnknownOption(OpenSupportBody)(raw.value, {
        onExcessProperty: "error",
      });
      if (Option.isNone(decoded)) return refuse(set, "bad_request");
      const body = decoded.value;
      if (origin !== origins[body.from]) return refuseOrigin(set, "mismatch");
      if (await turnstileGate(turnstileVerifier, "support", body, request.headers)) {
        return refuse(set, "turnstile_failed");
      }
      return runCire(
        Effect.gen(function* () {
          const subject = body.from === "guest" ? yield* guestSubject(body.slug) : {};
          const { reference } = yield* client.openSignedOut({
            sendKey: body.sendKey,
            sender: body.from,
            text: body.text,
            about: { page: body.page, ...subject },
            replyTo: body.replyTo,
          });
          set.status = 201;
          return { reference };
        }).pipe(
          Effect.catch(({ reason }) => Effect.sync(() => refuse(set, refusalOf(reason)))),
          Effect.provideService(DbService, db),
        ),
      );
    });
}
