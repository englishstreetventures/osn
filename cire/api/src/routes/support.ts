import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import type { Db } from "../db";
import { DbService } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import type { SupportConfig, SupportRefusal } from "../lib/support-worker";
import { osnAuth, type OsnAuthOptions } from "../middleware/osn-auth";
import { limitByUser, RATE_LIMITER_UNAVAILABLE } from "../middleware/rate-limit";
import { runCire } from "../observability";
import {
  type ListedSupportTicketView,
  OpenTicketBody,
  SupportMessageBody,
  type SupportMessageView,
  SupportPortal,
  type SupportTicketView,
  SupportWriteBody,
} from "../schemas/support";
import type { OsnOrgMembershipResolver } from "../services/osn-bridge";
import {
  beginTicket,
  createSupportClient,
  type FromPrimary,
  openingKey,
  SupportNotAllowed,
  type SupportRefused,
} from "../services/support";
import { forgetQueuedTickets, unreadAnswers } from "../services/support-forgets";

const manualParse = { parse: () => ({}) };

const MAX_BODY_BYTES = 32 * 1024;

const OFF = { on: false, unread: 0 } as const;

const FAILED = { ...OFF, failed: true } as const;

type StatusSet = { status?: number | string };

type Reason = SupportRefusal | SupportNotAllowed["reason"] | "not_org_member" | "session_required";

const REFUSALS = {
  bad_request: { status: 400, error: "bad_request" },
  signed_out: { status: 401, error: "unauthorised" },
  other_profile: { status: 401, error: "other_profile" },
  session_required: { status: 403, error: "session_required" },
  forbidden: { status: 403, error: "forbidden" },
  not_org_member: { status: 403, error: "not_org_member" },
  wedding_not_found: { status: 404, error: "wedding_not_found" },
  not_found: { status: 404, error: "not_found" },
  off: { status: 404, error: "support_off" },
  ticket_full: { status: 409, error: "ticket_full" },
  too_many: { status: 429, error: "too_many" },
  unavailable: { status: 503, error: "support_unavailable" },
} as const satisfies Record<Reason, { status: number; error: string }>;

const refuse = (set: StatusSet, reason: Reason) => {
  const { status, error } = REFUSALS[reason];
  set.status = status;
  return { error };
};

const tooLarge = (set: StatusSet) => {
  set.status = 413;
  return PAYLOAD_TOO_LARGE;
};

const answer = <A>(
  set: StatusSet,
  asked: Effect.Effect<A, SupportRefused | SupportNotAllowed | Schema.SchemaError>,
) =>
  runCire(
    asked.pipe(
      Effect.catch((failure) =>
        Effect.sync(() =>
          refuse(set, failure._tag === "SchemaError" ? "bad_request" : failure.reason),
        ),
      ),
    ),
  );

const writtenBy = <Body extends { readonly expectedProfile: string }>(
  schema: Schema.Codec<Body, unknown>,
  profile: string,
  raw: unknown,
): Effect.Effect<Body, SupportNotAllowed | Schema.SchemaError> =>
  Schema.decodeUnknownEffect(schema)(raw).pipe(
    Effect.filterOrFail(
      ({ expectedProfile }) => expectedProfile === profile,
      () => new SupportNotAllowed({ reason: "other_profile" }),
    ),
  );

const ticketView = ({
  id,
  reference,
  status,
  about,
  createdAt,
  lastMessageAt,
}: SupportTicketView): SupportTicketView => ({
  id,
  reference,
  status,
  about,
  createdAt,
  lastMessageAt,
});

const listedView = (ticket: ListedSupportTicketView): ListedSupportTicketView => ({
  ...ticketView(ticket),
  unread: ticket.unread,
});

const messageView = ({ id, author, text, createdAt }: SupportMessageView): SupportMessageView => ({
  id,
  author,
  text,
  createdAt,
});

/** What the support routes reach besides the database. */
export interface SupportDeps {
  readonly support: SupportConfig;
  readonly orgMembership: OsnOrgMembershipResolver;
  /** Per profile, across every route here. */
  readonly limiter: RateLimiterBackend;
  /** Where the last check before a ticket runs. Absent where the database has no replicas. */
  readonly fromPrimary?: FromPrimary | undefined;
}

/**
 * Help in both portals, over the Musubi support Worker:
 *
 *   GET  /api/support?as=host|vendor          whether support is on, and how many answers wait unread
 *   GET  /api/support/tickets?as=host|vendor  the caller's newest 50 tickets from that portal
 *   POST /api/support/tickets                 opens one; 201 with its id and reference
 *   GET  /api/support/tickets/:id             one ticket with its messages; marks its answer read
 *   POST /api/support/tickets/:id/messages    writes on it again
 *   POST /api/support/tickets/:id/close       closes it
 *
 * A ticket is its writer's alone, whoever else holds a seat on its wedding, and
 * someone else's answers 404 `not_found` as one that does not exist does.
 *
 * Each write names the profile its page was opened for, and is 401
 * `other_profile` when the session is another's: a page left open while someone
 * else signed in. No Worker is called for it. A portal ends the page then, as
 * for a session that has gone, so what the first person wrote is neither filed
 * under the second nor shown to them.
 *
 * Refused in this order: 401 with no sign-in, 404 `support_off` while support
 * is off, then the limiter; on a write, 403 `session_required` (the opening
 * alone), 413, 400, 401 `other_profile`, and last what the ticket is about. So
 * only someone signed in learns that support is off, and a tier with no support
 * Worker never asks its limiter. `GET /api/support` answers `on: false` however
 * the support Worker fails, and where the limiter's binding is missing, so a
 * portal hides Help; `failed: true` beside it says that support is not off, so
 * the portal asks again sooner. The other routes answer 503 then. A limiter's binding that throws refuses, so every route
 * answers 429. A read of cire's own database that errors answers 500 on every
 * route, so a portal must read anything but a 200 as off. The read of a waiting
 * removal alone has a time limit, and past it answers 503, or `on: false`.
 *
 * Opening a ticket takes this browser's own session, not an access token: a
 * removal of the person's data ends the session, and `beginTicket` looks for it
 * last, after the organisation has been asked about. The Worker is sent the
 * {@link openingKey}, never the browser's own key. A message goes under the
 * browser's: the Worker holds that key to one ticket, and the message goes when
 * its ticket does.
 *
 * Every other route first has the Worker delete the tickets a removal took and
 * the queue still holds ({@link forgetQueuedTickets}), and answers as if the
 * Worker had failed where that ask fails. The summary gives all of it 2 seconds
 * together. Any other request may wait up to 10 seconds for each of three
 * steps: the read of the queue, the deletes and its own call. A ticket opened
 * now is begun later than any removal, so opening one asks nothing.
 */
export function createSupportRoutes(
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  { support, orgMembership, limiter, fromPrimary }: SupportDeps,
) {
  const isOn = support.open && (support.binding !== null || support.expected);
  const client = createSupportClient(support.binding);
  const limited = limitByUser(limiter);

  const served = <A>(
    profile: string,
    asked: Effect.Effect<A, SupportRefused>,
  ): Effect.Effect<A, SupportRefused> =>
    forgetQueuedTickets(support, profile).pipe(
      Effect.andThen(asked),
      Effect.provideService(DbService, db),
    );

  return new Elysia({ prefix: "/api/support" })
    .onBeforeHandle(({ set }) => {
      set.headers["cache-control"] = "no-store";
    })
    .use(osnAuth(osnAuthOptions))
    .get("/", async (ctx) => {
      const { query, set, osnProfileId: profile } = ctx;
      if (!profile) return refuse(set, "signed_out");
      if (!isOn) return OFF;
      const held = await limited(ctx);
      if (held?.error === RATE_LIMITER_UNAVAILABLE) {
        set.status = 200;
        return FAILED;
      }
      if (held) return held;
      return answer(
        set,
        Schema.decodeUnknownEffect(SupportPortal)(query).pipe(
          Effect.flatMap(({ as }) =>
            unreadAnswers(support, client, { profile, sender: as }).pipe(
              Effect.provideService(DbService, db),
              Effect.map(({ count }) => ({ on: true, unread: count })),
              Effect.catch(({ reason }) => Effect.succeed(reason === "off" ? OFF : FAILED)),
            ),
          ),
        ),
      );
    })
    .onBeforeHandle(({ set }) => (isOn ? undefined : refuse(set, "off")))
    .onBeforeHandle(limited)
    .get("/tickets", ({ query, set, osnProfileId: profile }) => {
      if (!profile) return refuse(set, "signed_out");
      return answer(
        set,
        Schema.decodeUnknownEffect(SupportPortal)(query).pipe(
          Effect.flatMap(({ as }) => served(profile, client.list({ profile, sender: as }))),
          Effect.map(({ tickets }) => ({ tickets: tickets.map(listedView) })),
        ),
      );
    })
    .post(
      "/tickets",
      manualParse,
      async ({ request, set, osnProfileId: profile, organiserSession: session }) => {
        if (!profile) return refuse(set, "signed_out");
        if (!session) return refuse(set, "session_required");
        const raw = await readBoundedJson(request, MAX_BODY_BYTES);
        if (raw === null) return tooLarge(set);

        return answer(
          set,
          Effect.gen(function* () {
            const body = yield* writtenBy(OpenTicketBody, profile, raw.value);
            const { as, sendKey, text, page, reason, replyTo, orgId, weddingId } = body;
            if (
              orgId !== undefined &&
              (yield* Effect.promise(() => orgMembership(orgId, profile))) === null
            ) {
              return refuse(set, "not_org_member");
            }
            const { begunAt, ...subject } = yield* beginTicket(
              { sessionId: session.id, weddingId, orgId },
              fromPrimary,
            );
            const { id, reference } = yield* client.open({
              profile,
              sender: as,
              sendKey: openingKey(session.id, sendKey),
              text,
              about: { page, ...subject, ...(reason && { reason }) },
              ...(replyTo !== undefined && { replyTo }),
              begunAt,
            });
            set.status = 201;
            return { id, reference };
          }).pipe(Effect.provideService(DbService, db)),
        );
      },
    )
    .get("/tickets/:id", ({ params, set, osnProfileId: profile }) => {
      if (!profile) return refuse(set, "signed_out");
      return answer(
        set,
        served(profile, client.read({ profile, ticket: params.id })).pipe(
          Effect.map(({ ticket, messages }) => ({
            ticket: ticketView(ticket),
            messages: messages.map(messageView),
          })),
        ),
      );
    })
    .post(
      "/tickets/:id/messages",
      manualParse,
      async ({ params, request, set, osnProfileId: profile }) => {
        if (!profile) return refuse(set, "signed_out");
        const raw = await readBoundedJson(request, MAX_BODY_BYTES);
        if (raw === null) return tooLarge(set);

        return answer(
          set,
          writtenBy(SupportMessageBody, profile, raw.value).pipe(
            Effect.flatMap(({ sendKey, text }) =>
              served(profile, client.writeAgain({ profile, ticket: params.id, sendKey, text })),
            ),
            Effect.map(() => ({ ok: true })),
          ),
        );
      },
    )
    .post(
      "/tickets/:id/close",
      manualParse,
      async ({ params, request, set, osnProfileId: profile }) => {
        if (!profile) return refuse(set, "signed_out");
        const raw = await readBoundedJson(request, MAX_BODY_BYTES);
        if (raw === null) return tooLarge(set);

        return answer(
          set,
          writtenBy(SupportWriteBody, profile, raw.value).pipe(
            Effect.andThen(served(profile, client.close({ profile, ticket: params.id }))),
            Effect.map(() => ({ ok: true })),
          ),
        );
      },
    );
}
