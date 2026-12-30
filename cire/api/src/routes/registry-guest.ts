import { toEpochSeconds } from "@cire/db/instant";
import { readGift, toStripeAmount } from "@cire/places/gift-amount";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { sessionAuth } from "../middleware/auth";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { runCire } from "../observability";
import { ClaimItemBody, ContributeBody } from "../schemas/registry";
import { versionFromKey } from "../services/event-image";
import { AssetsR2Service, REGISTRY_IMAGE_NAME } from "../services/invite-assets";
import type { AssetsBucket } from "../services/invite-assets";
import {
  negotiateFormat,
  resolveVariant,
  serveTransformedImage,
} from "../services/invite-image-transform";
import type { ImagesBindingLike } from "../services/invite-image-transform";
import { registryGuestService, registryService } from "../services/registry";
import type { StripeClient } from "../services/stripe";

const manualParse = { parse: () => ({}) };

const MAX_GUEST_BODY_BYTES = 8 * 1024;

const notVisible = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "registry_not_found" };
  });

function notVisibleSync(set: { status?: number | string }) {
  set.status = 404;
  return { error: "registry_not_found" };
}

const itemNotFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "registry_item_not_found" };
  });

const badRequest = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 400;
    return { error: "Missing or invalid fields" };
  });

const previewReadOnly = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 403;
    return { error: "preview_read_only" };
  });

const internal = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 500;
    return { error: "Internal error" };
  });

function unauthorisedSync(set: { status?: number | string }) {
  set.status = 401;
  return { error: "Unauthorized" };
}

const logDefect = (cause: unknown) => Effect.logError("registry guest handler defect", cause);

/**
 * Guest registry — THE LIST, mounted under /api/invite:
 *
 *   GET /api/invite/:slug/registry          (sessionAuth)
 *   GET /api/invite/:slug/registry/summary  (sessionAuth)
 *
 * The summary is what the invitation's gift band shows: the couple's copy and
 * up to four picture names, never an item row. It answers every refusal below
 * exactly as the list does.
 *
 * **The list is not public.** It names what a couple want and what it costs,
 * and they only ever showed it to the people they invited — so it sits behind
 * the same `cire_session` the rest of the invitation does. A visitor with no
 * claim gets 401 and the guest site sends them to the invitation to enter their
 * code; a household of ANOTHER wedding gets the same 404 as an unpublished one
 * (`registryGuestService.guestView` and `guestSummary` check the family against
 * the wedding, so one leaked code cannot open every couple's list).
 *
 * Its own instance, and not merged into the `…/mine` one below, for the reason
 * that split exists: the writes carry a limiter this read must not, and the
 * tier check must cover every registry route without ever leaking onto
 * the invite's own public routes.
 *
 * `takesPayments` is whether this deployment mounted the contribute route,
 * which needs a Stripe key AND the Connect webhook secret that records each
 * gift. The list offers money, and the couple's cash funds, only when it is
 * true: a guest must never be offered a button that cannot lead anywhere, nor
 * pay for a gift nothing will record.
 */
export const createRegistryGuestListRoutes = (
  db: Db,
  deps: { readonly takesPayments: boolean; readonly secureCookies?: boolean },
) =>
  new Elysia({ prefix: "/api/invite" })
    .use(sessionAuth(db, deps.secureCookies ?? false))
    .get("/:slug/registry", ({ params, familyId, set }) => {
      if (!familyId) return unauthorisedSync(set);
      set.headers["cache-control"] = "no-store";
      return runCire(
        registryGuestService
          .guestView({ slug: params.slug, familyId, takesPayments: deps.takesPayments })
          .pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("RegistryNotVisible", () => notVisible(set)),
            Effect.tapDefect(logDefect),
            Effect.catchDefect(() => internal(set)),
          ),
      );
    })
    .get("/:slug/registry/summary", ({ params, familyId, set }) => {
      if (!familyId) return unauthorisedSync(set);
      set.headers["cache-control"] = "no-store";
      return runCire(
        registryGuestService
          .guestSummary({ slug: params.slug, familyId, takesPayments: deps.takesPayments })
          .pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("RegistryNotVisible", () => notVisible(set)),
            Effect.tapDefect(logDefect),
            Effect.catchDefect(() => internal(set)),
          ),
      );
    });

/**
 * Guest registry — GIFT IMAGE BYTES, mounted under /api/invite:
 *
 *   GET /api/invite/:slug/registry/image/:name  (no auth)
 *
 * **Deliberately still unauthenticated, though the list above is not.** A name
 * is `registry-<uuid>`, minted per save and reachable only from the list, so
 * the bytes are not enumerable without the very read the session now gates —
 * while authenticating them would put a session lookup on every image request
 * on the page, the one place on the guest surface where requests come in
 * dozens. If the couple's pictures ever become sensitive on their own, this is
 * the route to move, and `visibility: "public"` below is the line to change
 * with it.
 *
 * So an image URL is a bearer credential while its gift is on a published list:
 * whoever holds it can fetch the bytes, whether or not their household still
 * has an invite. What the couple keep is withdrawal — of the whole list, or of
 * one gift. The gate runs on every request that reaches the Worker and checks
 * the tier, the publish flag AND that an item still names the image, so
 * unpublishing, dropping below Gold, deleting the gift or saving a new
 * picture over it closes the URL at the Worker at once, its own cache included.
 * Browsers and proxies hold the bytes for an hour (`lifetime: "revocable"`), not
 * a year, so the same withdrawal reaches every copy outside the Worker within
 * the hour. A cash fund's picture also closes while the couple are not taking
 * money (`takesPayments`, as the list route takes it), because the fund leaves
 * the list then.
 */
export const createRegistryGuestImageRoutes = (
  db: Db,
  deps: {
    readonly takesPayments: boolean;
    readonly assets?: AssetsBucket;
    readonly images?: ImagesBindingLike;
  },
) =>
  new Elysia({ prefix: "/api/invite" }).get(
    "/:slug/registry/image/:name",
    ({ params, query, request, set }) => {
      if (!REGISTRY_IMAGE_NAME.test(params.name)) return notVisibleSync(set);
      const variant = resolveVariant((query as Record<string, string | undefined>).variant);
      const format = negotiateFormat(request.headers.get("accept"));
      return runCire(
        Effect.gen(function* () {
          const key = yield* registryGuestService.visibleImageKey(
            params.slug,
            params.name,
            deps.takesPayments,
          );
          return yield* serveTransformedImage({
            request,
            key,
            version: versionFromKey(key),
            cacheSlot: `${params.slug}:registry:${params.name}`,
            logSlot: "registry",
            variant,
            format,
            visibility: "public",
            lifetime: "revocable",
            images: deps.images,
          });
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.provideService(AssetsR2Service, deps.assets as AssetsBucket),
          Effect.catchTag("RegistryNotVisible", () => notVisible(set)),
          Effect.catchTag("AssetR2Error", () => notVisible(set)),
          Effect.tapDefect(logDefect),
          Effect.catchDefect(() => internal(set)),
        ),
      );
    },
  );

/**
 * Guest registry — THIS HOUSEHOLD'S READ:
 *
 *   GET /api/invite/:slug/registry/mine  (sessionAuth)
 *
 * Split from the writes below because the gate differs by one plugin: reading
 * your own claims is what the gift page does on every mount, and putting it
 * behind the write limiter would 429 a NAT'd household for browsing.
 */
export const createRegistryGuestMineRoutes = (db: Db, secureCookies: boolean = false) =>
  new Elysia({ prefix: "/api/invite" })
    .use(sessionAuth(db, secureCookies))
    .get("/:slug/registry/mine", ({ params, familyId, set }) => {
      if (!familyId) return unauthorisedSync(set);
      set.headers["cache-control"] = "no-store";
      return runCire(
        registryGuestService.householdView({ slug: params.slug, familyId }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTag("RegistryNotVisible", () => notVisible(set)),
          Effect.tapDefect(logDefect),
          Effect.catchDefect(() => internal(set)),
        ),
      );
    });

const GIFT_ATTEMPT_WINDOW_MS = 5 * 60 * 1000;

const GIFT_CHECKOUT_LIFETIME_SECONDS = 60 * 60;

function giftIdempotencyKey(input: {
  stripeAccountId: string;
  familyId: string;
  slug: string;
  stripeAmount: number;
  currency: string;
  itemId: string | null;
  message: string | null;
  displayName: string | null;
}): Effect.Effect<string, never> {
  return Effect.promise(async () => {
    const bucket = Math.floor(Temporal.Now.instant().epochMilliseconds / GIFT_ATTEMPT_WINDOW_MS);
    const canonical = JSON.stringify([
      input.stripeAccountId,
      input.familyId,
      input.slug,
      input.stripeAmount,
      input.currency,
      input.itemId,
      input.message,
      input.displayName,
      bucket,
    ]);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
    const hex = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 32);
    return `cire-gift-${hex}`;
  });
}

/** Options for {@link createRegistryContributeRoutes}. */
export interface RegistryContributeDeps {
  /** Absent ⇒ the route is not mounted; a guest is never offered a dead button. */
  readonly stripe: StripeClient;
  /** Its OWN limiter, apart from the claim one — see the route header. */
  readonly limiter: RateLimiterBackend;
  /** Guest-site origin, for the two URLs Stripe returns the guest to. */
  readonly guestOrigin: string;
}

/**
 * GIVING MONEY:
 *
 *   POST /api/invite/:slug/registry/contribute  (sessionAuth + limiter)
 *
 * Answers with a hosted Stripe Checkout URL for the guest to be sent to. The
 * charge is DIRECT on the couple's connected account: the money is theirs from
 * the moment it is taken, and cire never holds it.
 *
 * **Its own limiter**, at the claim route's rate. Every call here is an outbound
 * Stripe request — the same "amplifier" shape the link-preview route is limited
 * for, and the one guest route that can cost money to be wrong about.
 *
 * **The one per-IP limiter that answers after `sessionAuth`.** A reception on
 * venue wifi is one address, so the budget is the whole room's; checking the
 * session first means a caller with no live guest session gets 401 and spends
 * none of it, and costs no Stripe call either way. Any live session spends it,
 * whichever wedding's household it names (the host preview's included): the
 * household-in-wedding check runs after the limiter, in `contributionContext`.
 * The price: a refused request that carries a cookie costs the session lookup,
 * which `GET /registry` beside this already spends with no limiter at all. A
 * session holder with no resolvable address still meets the limiter's 429.
 *
 * **The gates that matter run before Stripe does** (`contributionContext`): the
 * registry must be visible, the household must belong to THIS wedding and not
 * be its host preview household, the couple must have said yes, Stripe must
 * be able to take the charge today, and a gift given to a fund must name one of
 * this wedding's cash funds. A guest is turned away before their card is, or
 * not at all.
 *
 * **The gift is written first, as `pending`**, before Stripe is asked for a
 * page, and Stripe is told one opaque id. The webhook settles that row when
 * Stripe says the money moved — the only party that knows.
 */
export const createRegistryContributeRoutes = (db: Db, deps: RegistryContributeDeps) =>
  new Elysia({ prefix: "/api/invite" })
    .use(sessionAuth(db, deps.guestOrigin.startsWith("https://")))
    .use(rateLimitMiddleware(deps.limiter))
    .post("/:slug/registry/contribute", manualParse, async ({ params, familyId, request, set }) => {
      if (!familyId) return unauthorisedSync(set);
      const sent = await readBoundedJson(request, MAX_GUEST_BODY_BYTES);
      if (sent === null) {
        set.status = 413;
        return PAYLOAD_TOO_LARGE;
      }
      return runCire(
        Effect.gen(function* () {
          const body = yield* Schema.decodeUnknownEffect(ContributeBody)(sent.value);
          const gift = readGift(body.amount, body.currency);
          if (!gift.ok) return yield* badRequest(set);
          const amountMinor = gift.minor;
          const context = yield* registryService.contributionContext({
            slug: params.slug,
            familyId,
            itemId: body.itemId,
          });
          if (context.currency !== body.currency) {
            set.status = 409;
            return { error: "currency_changed" };
          }
          const { itemId, itemTitle } = context;

          const openAttempt = yield* registryService.findReusableContribution({
            weddingId: context.weddingId,
            stripeAccountId: context.stripeAccountId,
            familyId,
            itemId,
            amountMinor,
            currency: context.currency,
            message: body.message,
            displayName: body.displayName,
            since: Temporal.Now.instant().subtract({ milliseconds: GIFT_ATTEMPT_WINDOW_MS }),
          });
          if (openAttempt) {
            const existing = yield* deps.stripe.retrieveCheckoutSession({
              accountId: context.stripeAccountId,
              sessionId: openAttempt.sessionId,
            });
            if (existing) return { url: existing.url };
          }

          const giftUrl = `${deps.guestOrigin.replace(/\/+$/, "")}/cire/registry?slug=${encodeURIComponent(params.slug)}`;
          const contributionId = `rct_${crypto.randomUUID()}`;

          const stored = yield* registryService.createPendingContribution({
            id: contributionId,
            weddingId: context.weddingId,
            stripeAccountId: context.stripeAccountId,
            stripeAccountType: context.stripeAccountType,
            familyId,
            itemId,
            itemTitle,
            amountMinor,
            currency: context.currency,
            message: body.message,
            displayName: body.displayName,
          });
          if (!stored) return yield* internal(set);

          const session = yield* deps.stripe
            .createCheckoutSession({
              accountId: context.stripeAccountId,
              amountMinor,
              currency: context.currency,
              productName: "Wedding gift",
              successUrl: `${giftUrl}&gift=thanks`,
              cancelUrl: `${giftUrl}&gift=cancelled`,
              metadata: { contributionId },
              clientReferenceId: contributionId,
              expiresAt: toEpochSeconds(Temporal.Now.instant()) + GIFT_CHECKOUT_LIFETIME_SECONDS,
              idempotencyKey: yield* giftIdempotencyKey({
                stripeAccountId: context.stripeAccountId,
                familyId,
                slug: params.slug,
                stripeAmount: toStripeAmount(amountMinor, context.currency),
                currency: context.currency,
                itemId,
                message: body.message,
                displayName: body.displayName,
              }),
            })
            .pipe(
              Effect.tapError(() => registryService.abandonPendingContribution({ contributionId })),
            );

          const attached = yield* registryService.attachCheckoutSession({
            contributionId,
            checkoutSessionId: session.id,
          });
          if (attached === "missing") return yield* internal(set);

          return { url: session.url };
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTag("SchemaError", () => badRequest(set)),
          Effect.catchTag("RegistryNotVisible", () => notVisible(set)),
          Effect.catchTag("RegistryPreviewSession", () => previewReadOnly(set)),
          Effect.catchTag("CashGiftsUnavailable", () =>
            Effect.sync(() => {
              set.status = 409;
              return { error: "cash_gifts_unavailable" };
            }),
          ),
          Effect.catchTag("FundUnavailable", () =>
            Effect.sync(() => {
              set.status = 409;
              return { error: "fund_unavailable" };
            }),
          ),
          Effect.catchTag("StripeError", () =>
            Effect.sync(() => {
              set.status = 502;
              return { error: "stripe_unavailable" };
            }),
          ),
          Effect.tapDefect(logDefect),
          Effect.catchDefect(() => internal(set)),
        ),
      );
    });

/** Options for {@link createRegistryGuestClaimRoutes}. */
export interface RegistryGuestClaimDeps {
  /** Per-IP limiter for the two guest writes. Required. */
  readonly limiter: RateLimiterBackend;
  /** True on HTTPS tiers (`__Host-cire_session`); false on local HTTP. */
  readonly secureCookies?: boolean;
}

/**
 * Guest registry — WRITES:
 *
 *   POST   /api/invite/:slug/registry/items/:itemId/claim   (sessionAuth + limiter)
 *   DELETE /api/invite/:slug/registry/items/:itemId/claim   (sessionAuth + limiter)
 *
 * Gate order: limiter (429) → `sessionAuth` (401). The limiter is FIRST so a
 * refused request never reaches the session lookup on D1; the budget is per-IP,
 * so a caller hammering the route without a cookie spends only their own
 * address's budget. The visible-registry gate necessarily runs inside the
 * handler — it needs a slug→wedding read the middleware chain has no place
 * for — so an authenticated guest of an unpublished wedding does spend their
 * OWN per-IP budget on a 404.
 *
 * Per-IP, unlike the organiser registry writes, which are per-user: a guest has
 * no user. Sized for a household deciding on gifts, not for a form submit.
 *
 * No Turnstile. The `cire_session` cookie these routes require was minted by
 * `POST /api/claim`, which IS Turnstile-gated — the same argument `app.ts`
 * already records for the RSVP writes.
 *
 * There is deliberately NO "mark purchased" endpoint. A claim and a purchase are
 * the same unique `(item_id, family_id)` row in two states, so marking one
 * purchased is a POST with `status: "purchased"` — a second endpoint would be a
 * second way to write one row, and the two would drift.
 *
 * Error mapping, all as machine-readable codes (the `rsvp_closed` precedent):
 *
 *   RegistryNotVisible      → 404 `registry_not_found`
 *   FamilyNotInWedding      → 404 `registry_not_found`       (see below)
 *   RegistryPreviewSession  → 403 `preview_read_only`        (the host preview household)
 *   RegistryItemNotInWedding→ 404 `registry_item_not_found`
 *   ItemFullyClaimed        → 409 `item_fully_claimed`
 *   InvalidQuantity         → 400 `invalid_quantity`
 *
 * `FamilyNotInWedding` answers as `registry_not_found` — the SAME code an
 * unpublished or below-Gold registry gives. It fires when a cookie for
 * wedding A is used on wedding B's slug, and the service checks it BEFORE the
 * item, so a holder of any valid cookie learns neither whether that wedding has
 * a list nor whether the item id they guessed exists on it. Answering a
 * distinct item-shaped code told them the second; answering it only when the
 * registry happened to be visible told them the first.
 */
export const createRegistryGuestClaimRoutes = (db: Db, deps: RegistryGuestClaimDeps) =>
  new Elysia({ prefix: "/api/invite" })
    .use(rateLimitMiddleware(deps.limiter))
    .use(sessionAuth(db, deps.secureCookies ?? false))
    .post(
      "/:slug/registry/items/:itemId/claim",
      manualParse,
      async ({ params, familyId, request, set }) => {
        if (!familyId) return unauthorisedSync(set);
        const sent = await readBoundedJson(request, MAX_GUEST_BODY_BYTES);
        if (sent === null) {
          set.status = 413;
          return PAYLOAD_TOO_LARGE;
        }
        return runCire(
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(ClaimItemBody)(sent.value);
            const weddingId = yield* registryGuestService.visibleWeddingId(params.slug);
            yield* registryService.claim({
              weddingId,
              itemId: params.itemId,
              familyId,
              quantity: body.quantity,
              status: body.status,
              note: body.note,
              displayName: body.displayName,
            });
            return { ok: true };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SchemaError", () => badRequest(set)),
            Effect.catchTag("RegistryNotVisible", () => notVisible(set)),
            Effect.catchTag("RegistryItemNotInWedding", () => itemNotFound(set)),
            Effect.catchTag("FamilyNotInWedding", () => notVisible(set)),
            Effect.catchTag("RegistryPreviewSession", () => previewReadOnly(set)),
            Effect.catchTag("ItemFullyClaimed", () =>
              Effect.sync(() => {
                set.status = 409;
                return { error: "item_fully_claimed" };
              }),
            ),
            Effect.catchTag("InvalidQuantity", () =>
              Effect.sync(() => {
                set.status = 400;
                return { error: "invalid_quantity" };
              }),
            ),
            Effect.tapDefect(logDefect),
            Effect.catchDefect(() => internal(set)),
          ),
        );
      },
    )
    .delete("/:slug/registry/items/:itemId/claim", ({ params, familyId, set }) => {
      if (!familyId) return unauthorisedSync(set);
      return runCire(
        Effect.gen(function* () {
          const weddingId = yield* registryGuestService.visibleWeddingId(params.slug);
          yield* registryService.releaseClaim({ weddingId, itemId: params.itemId, familyId });
          return { ok: true };
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTag("RegistryNotVisible", () => notVisible(set)),
          Effect.catchTag("FamilyNotInWedding", () => notVisible(set)),
          Effect.catchTag("RegistryPreviewSession", () => previewReadOnly(set)),
          Effect.catchTag("RegistryItemNotInWedding", () => itemNotFound(set)),
          Effect.tapDefect(logDefect),
          Effect.catchDefect(() => internal(set)),
        ),
      );
    });
