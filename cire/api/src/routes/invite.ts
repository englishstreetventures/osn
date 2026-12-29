import { ENVELOPES } from "@cire/envelope";
import { FRAMES } from "@cire/invite-frames";
import type { FrameMeta } from "@cire/invite-frames";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";
import type { Context } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { parseSessionToken } from "../lib/cookie";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { runCire } from "../observability";
import {
  ImageCropBody,
  InviteEnvelopeBody,
  InviteFrameBody,
  InviteResolveBody,
  InviteTextBody,
  InviteThemeBody,
  InviteVisibilityBody,
  isInviteImageSlot,
  slotRequiresSession,
  type InviteImageSlot,
} from "../schemas/invite";
import { eventImageService } from "../services/event-image";
import { imageKeyFromRow, inviteService } from "../services/invite";
import type { SlotImage } from "../services/invite";
import { AssetsR2Service, detectImageType, MAX_IMAGE_BYTES } from "../services/invite-assets";
import type { AssetsBucket } from "../services/invite-assets";
import { inviteFaqService } from "../services/invite-faq";
import {
  negotiateFormat,
  resolveVariant,
  serveTransformedImage,
} from "../services/invite-image-transform";
import type {
  ImagesBindingLike,
  ImageVariant,
  OutputFormat,
} from "../services/invite-image-transform";
import { sessionService } from "../services/session";
import { tierService } from "../services/tiers";

const manualParse = { parse: () => ({}) };

const MAX_INVITE_BODY_BYTES = 64 * 1024;

const PAGE_OUT_OF_DATE = {
  error: "This page is out of date. Reload it, then crop the photo again.",
};
const IMAGE_CHANGED = {
  error: "The photo changed while it was being cropped, so nothing was saved.",
  reason: "image_changed",
};

type SlotAccess = "public" | "gated";

function serveSlotImage(args: {
  request: Request;
  slug: string;
  slot: InviteImageSlot;
  image: SlotImage & { readonly key: string };
  variant: ImageVariant;
  format: OutputFormat;
  access: SlotAccess;
  images?: ImagesBindingLike;
}) {
  const { request, slug, slot, image, variant, format, access, images } = args;
  const { key, imageVersion, heroBlur } = image;
  const version = imageVersion ?? undefined;

  const blurOverride = slot === "hero" && variant === "hero-bg" ? heroBlur : undefined;

  return serveTransformedImage({
    request,
    key,
    version,
    cacheSlot: `${slug}:${slot}`,
    logSlot: slot,
    visibility: access === "gated" ? "private" : "public",
    lifetime: access === "gated" ? "revocable" : "immutable",
    variant,
    format,
    blurOverride,
    images,
  });
}

function publicInvite(db: Db, slug: string, set: Context["set"]) {
  set.headers["cache-control"] = "no-store";
  return inviteService.getForSlug(slug).pipe(
    Effect.provideService(DbService, db),
    Effect.catchTag("WeddingNotFound", () =>
      Effect.sync(() => {
        set.status = 404;
        return { error: "Not found" };
      }),
    ),
    Effect.catchDefect(() =>
      Effect.sync(() => {
        set.status = 500;
        return { error: "Internal error" };
      }),
    ),
  );
}

/**
 * `POST /api/invite/resolve` — the public invite payload for a slug sent in the
 * request body. The guest site's fixed-path pages (`/cire/invite?slug=…`,
 * `/cire/registry?slug=…`) call it from their server render, so the outbound
 * URL a native trace records names no wedding.
 *
 * A Worker's server-side fetch sends no `Origin`, so `createApp` mounts this
 * before the CSRF origin guard. The guard protects nothing here: the route takes
 * no cookie, changes nothing, and answers the same public data
 * `GET /api/invite/:slug` serves to anyone.
 *
 * A body that is not JSON, or fails `InviteResolveBody`, cannot name a wedding,
 * so it gets the unknown-slug answer — never a 500 or an error log line. One over
 * 64 KB gets a 413, as every JSON body in this file does.
 */
export const createInviteResolveRoutes = (db: Db) =>
  new Elysia({ prefix: "/api/invite" }).post("/resolve", manualParse, async ({ request, set }) => {
    const raw = await readBoundedJson(request, MAX_INVITE_BODY_BYTES);
    if (raw === null) {
      set.headers["cache-control"] = "no-store";
      set.status = 413;
      return PAYLOAD_TOO_LARGE;
    }
    return runCire(
      Schema.decodeUnknownEffect(InviteResolveBody)(raw.value).pipe(
        Effect.flatMap(({ slug }) => publicInvite(db, slug, set)),
        Effect.catchTag("SchemaError", () =>
          Effect.sync(() => {
            set.headers["cache-control"] = "no-store";
            set.status = 404;
            return { error: "Not found" };
          }),
        ),
      ),
    );
  });

/**
 * Public invite routes (no auth), mounted under /api/invite. Kept in a sibling
 * instance with no `osnAuth` so a guest with no OSN token can render the invite
 * — same split as /api/rsvp and the account-link reads.
 *
 *   GET /api/invite/:slug              → text + image URLs for the guest site
 *   GET /api/invite/:slug/image/:slot  → optimised image bytes (R2 + Images)
 *
 * `images` is the Cloudflare Images binding. When present the serve route
 * transforms the R2 original into the requested responsive variant + a
 * negotiated modern format; when absent (local/dev/tests, or an account without
 * the Images product) — or when a transform fails — it serves the raw R2 bytes
 * (the original behaviour), so the route never 500s on a transform miss.
 */
export const createInvitePublicRoutes = (
  db: Db,
  assets: AssetsBucket | undefined,
  images?: ImagesBindingLike,
  secureCookies: boolean = false,
) =>
  new Elysia({ prefix: "/api/invite" })
    .get("/:slug", ({ params, set }) => runCire(publicInvite(db, params.slug, set)))
    .get("/:slug/image/:slot", ({ params, query, request, set }) => {
      if (!isInviteImageSlot(params.slot)) {
        set.status = 404;
        return { error: "Not found" };
      }
      const slot = params.slot;
      const variant = resolveVariant((query as Record<string, string | undefined>).variant);
      const format = negotiateFormat(request.headers.get("accept"));
      return runCire(
        Effect.gen(function* () {
          const image = yield* inviteService.imageKeyForSlug(params.slug, slot);
          const { key } = image;
          if (!key) {
            set.status = 404;
            return { error: "Not found" };
          }

          if (slotRequiresSession(slot)) {
            const token = parseSessionToken(request.headers.get("cookie"), secureCookies);
            const familyId = token
              ? yield* sessionService.validate(token).pipe(
                  Effect.map((session) => session.familyId),
                  Effect.catchTag("SessionInvalid", () => Effect.succeed(null)),
                )
              : null;
            const authorised = familyId
              ? yield* inviteService.sessionOwnsWedding(familyId, params.slug)
              : false;
            if (!authorised) {
              set.status = 404;
              return { error: "Not found" };
            }
          }
          return yield* serveSlotImage({
            request,
            slug: params.slug,
            slot,
            image: { ...image, key },
            variant,
            format,
            access: slotRequiresSession(slot) ? "gated" : "public",
            images,
          });
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.provideService(AssetsR2Service, assets as AssetsBucket),
          Effect.catchTag("WeddingNotFound", () =>
            Effect.sync(() => {
              set.status = 404;
              return { error: "Not found" };
            }),
          ),
          Effect.catchTag("AssetR2Error", () =>
            Effect.sync(() => {
              set.status = 404;
              return { error: "Not found" };
            }),
          ),
          Effect.catchDefect(() =>
            Effect.gen(function* () {
              yield* Effect.logError("invite image serve failed", { slot });
              set.status = 500;
              return { error: "Internal error" };
            }),
          ),
        ),
      );
    })
    .get("/:slug/event/:eventId/image", ({ params, query, request, set }) => {
      const variant = resolveVariant((query as Record<string, string | undefined>).variant);
      const format = negotiateFormat(request.headers.get("accept"));
      return runCire(
        Effect.gen(function* () {
          const { key, version } = yield* eventImageService.imageKeyForEvent(
            params.slug,
            params.eventId,
          );
          if (!key) {
            set.status = 404;
            return { error: "Not found" };
          }
          return yield* serveTransformedImage({
            request,
            key,
            version: version ?? undefined,
            cacheSlot: `${params.slug}:event:${params.eventId}`,
            logSlot: "event",
            variant,
            format,
            images,
          });
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.provideService(AssetsR2Service, assets as AssetsBucket),
          Effect.catchTag("EventNotFound", () =>
            Effect.sync(() => {
              set.status = 404;
              return { error: "Not found" };
            }),
          ),
          Effect.catchTag("AssetR2Error", () =>
            Effect.sync(() => {
              set.status = 404;
              return { error: "Not found" };
            }),
          ),
          Effect.catchDefect(() =>
            Effect.sync(() => {
              set.status = 500;
              return { error: "Internal error" };
            }),
          ),
        ),
      );
    });

/**
 * The organiser portal's read of the invite images:
 *
 *   GET /api/organiser/weddings/:weddingId/invite/image/:slot
 *
 * The public route serves the closing image (`slotRequiresSession`) only to a
 * claimed household session for the wedding, and the portal holds an organiser
 * session instead, so the organiser-facing customisation links that slot here
 * (`organiserImagePath` in `services/invite.ts`). The builder's thumbnail, crop
 * editor and previews load it as a plain image; the `cire_org_session` cookie
 * rides that load because the portal and the API are same-site.
 *
 * The gate is the organiser read's own, `osnAuth` and then `weddingMember`, so
 * the people who can read the closing note through `GET /invite` are exactly the
 * people who can load its image: owners, editors and viewers. No organiser
 * credential is 401; a caller with no member seat on this wedding (another
 * wedding's organiser, a helper) is 403; an unknown or deleted wedding is 404.
 * The gate joins the wedding's image keys into the query that finds the
 * caller's seat on `:weddingId` (`inviteImages: true`), so the handler reads no
 * row of its own and no request can reach another wedding's object.
 *
 * Every slot is served, always `gated`: these responses are authenticated, so no
 * shared cache may keep a copy, and the browser asks the gate again after an
 * hour, so a removed seat or a sign-out stops the image being shown. Only the
 * closing image is linked here today.
 *
 * Its own sibling instance, like the registry image serve route, so the invite
 * writes' per-IP limiter does not count the builder's image loads, and so the
 * GET's member gate stays apart from the writes' editor gate.
 */
export const createInviteImageServeRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: { readonly assets?: AssetsBucket; readonly images?: ImagesBindingLike },
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db, { inviteImages: true }))
        .get(
          "/invite/image/:slot",
          ({ weddingId, weddingSlug, weddingInviteImages, params, query, request, set }) => {
            if (!weddingId || !weddingSlug || !weddingInviteImages) {
              set.status = 500;
              return { error: "Internal error" };
            }
            if (!isInviteImageSlot(params.slot)) {
              set.status = 404;
              return { error: "Not found" };
            }
            const slot = params.slot;
            const image = imageKeyFromRow(weddingInviteImages, slot);
            const { key } = image;
            if (!key) {
              set.status = 404;
              return { error: "Not found" };
            }
            const variant = resolveVariant((query as Record<string, string | undefined>).variant);
            const format = negotiateFormat(request.headers.get("accept"));
            return runCire(
              serveSlotImage({
                request,
                slug: weddingSlug,
                slot,
                image: { ...image, key },
                variant,
                format,
                access: "gated",
                images: deps.images,
              }).pipe(
                Effect.provideService(AssetsR2Service, deps.assets as AssetsBucket),
                Effect.catchTag("AssetR2Error", () =>
                  Effect.sync(() => {
                    set.status = 404;
                    return { error: "Not found" };
                  }),
                ),
                Effect.catchDefect(() =>
                  Effect.gen(function* () {
                    yield* Effect.logError("invite image serve failed", { weddingId, slot });
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        ),
    );

/**
 * Organiser invite-builder routes, a sibling instance under /api/organiser.
 * osnAuth() gates every request; the per-wedding subtree splits by role (404
 * unknown wedding, 403 for callers who are neither owner nor co-host — never
 * 401, which would make @osn/client discard a valid session):
 *
 *  - the READ (`GET /invite`) sits behind `weddingMember()` — every role,
 *    including viewer co-hosts, can see the current customisation;
 *  - the WRITES (text, theme, images) sit behind `weddingEditor()` — owner or
 *    editor co-host; a viewer gets 403 `read_only_role`.
 *
 * Editor co-hosts are trusted co-organisers (a partner or hired planner), so
 * they customise the invite just like the owner; the owner-only surface is
 * limited to deleting the wedding and managing the co-host list.
 *
 *   GET    /weddings/:weddingId/invite             → current customisation
 *                                                     (`?include=faqs` adds the FAQ entries)
 *   PUT    /weddings/:weddingId/invite/text        → text overrides
 *   PUT    /weddings/:weddingId/invite/theme       → per-section fonts + colours
 *   PUT    /weddings/:weddingId/invite/frame       → which frame pack renders
 *   PUT    /weddings/:weddingId/invite/envelope    → which envelope guests open, or none
 *   PUT    /weddings/:weddingId/invite/visibility  → which sections show (partial body)
 *   …/invite/faqs                                   → the FAQ entries (`routes/invite-faq.ts`)
 *   POST   /weddings/:weddingId/invite/image/:slot      → upload an image
 *   DELETE /weddings/:weddingId/invite/image/:slot      → reset slot to default
 *   PUT    /weddings/:weddingId/invite/image/:slot/crop → save/reset a crop rect
 *   POST   /weddings/:weddingId/events/:eventId/image       → upload event image
 *   DELETE /weddings/:weddingId/events/:eventId/image       → remove event image
 *   PUT    /weddings/:weddingId/events/:eventId/image/crop  → save/reset crop rect
 */
export const createInviteOrganiserRoutes = (
  db: Db,
  assets: AssetsBucket | undefined,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  frames: readonly FrameMeta[] = FRAMES,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(rateLimitMiddleware(limiter))
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group.use(weddingMember(db)).get("/invite", ({ weddingId, query, set }) => {
        if (!weddingId) {
          set.status = 500;
          return { error: "Internal error" };
        }
        const withFaqs = query.include === "faqs";
        return runCire(
          Effect.gen(function* () {
            if (!withFaqs) return yield* inviteService.getForWeddingId(weddingId);
            const { customisation, faqs } = yield* Effect.all(
              {
                customisation: inviteService.getForWeddingId(weddingId),
                faqs: inviteFaqService.list(weddingId),
              },
              { concurrency: "unbounded" },
            );
            return { ...customisation, faqs };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("WeddingNotFound", () =>
              Effect.sync(() => {
                set.status = 404;
                return { error: "Not found" };
              }),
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
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .put("/invite/text", manualParse, async ({ request, weddingId, weddingSlug, set }) => {
          if (!weddingId || !weddingSlug) {
            set.status = 500;
            return { error: "Internal error" };
          }
          const raw = await readBoundedJson(request, MAX_INVITE_BODY_BYTES);
          if (raw === null) {
            set.status = 413;
            return PAYLOAD_TOO_LARGE;
          }
          return runCire(
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(InviteTextBody)(raw.value);
              return yield* inviteService.upsertText(weddingId, weddingSlug, body);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Missing or invalid fields" };
                }),
              ),
              Effect.catchDefect(() =>
                Effect.gen(function* () {
                  yield* Effect.logError("invite text save failed", { weddingId });
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        })
        .put("/invite/theme", manualParse, async ({ request, weddingId, weddingSlug, set }) => {
          if (!weddingId || !weddingSlug) {
            set.status = 500;
            return { error: "Internal error" };
          }
          const raw = await readBoundedJson(request, MAX_INVITE_BODY_BYTES);
          if (raw === null) {
            set.status = 413;
            return PAYLOAD_TOO_LARGE;
          }
          return runCire(
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(InviteThemeBody)(raw.value);
              return yield* inviteService.upsertTheme(weddingId, weddingSlug, body);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Invalid colour or font" };
                }),
              ),
              Effect.catchDefect(() =>
                Effect.gen(function* () {
                  yield* Effect.logError("invite theme save failed", { weddingId });
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        })
        .put(
          "/invite/frame",
          manualParse,
          async ({ request, weddingId, weddingSlug, weddingTier, set }) => {
            if (!weddingId || !weddingSlug) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const raw = await readBoundedJson(request, MAX_INVITE_BODY_BYTES);
            if (raw === null) {
              set.status = 413;
              return PAYLOAD_TOO_LARGE;
            }
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(InviteFrameBody)(raw.value);
                const frame = frames.find((f) => f.id === body.frameId);
                if (!frame) {
                  set.status = 422;
                  return { error: "Unknown frame" };
                }
                if (frame.tier === "premium") {
                  const entitled = yield* tierService.hasPremiumTemplates(weddingId, weddingTier);
                  if (!entitled) {
                    set.status = 403;
                    return { error: "premium_frame" };
                  }
                }
                return yield* inviteService.setFrame(weddingId, weddingSlug, frame.id);
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () =>
                  Effect.sync(() => {
                    set.status = 400;
                    return { error: "Missing or invalid fields" };
                  }),
                ),
                Effect.catchDefect(() =>
                  Effect.gen(function* () {
                    yield* Effect.logError("invite frame save failed", { weddingId });
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        )
        .put(
          "/invite/envelope",
          manualParse,
          async ({ request, weddingId, weddingSlug, weddingTier, set }) => {
            if (!weddingId || !weddingSlug) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const raw = await readBoundedJson(request, MAX_INVITE_BODY_BYTES);
            if (raw === null) {
              set.status = 413;
              return PAYLOAD_TOO_LARGE;
            }
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(InviteEnvelopeBody)(raw.value);
                if (body.envelopeId === null) {
                  return yield* inviteService.setEnvelope(weddingId, weddingSlug, null);
                }
                const envelope = ENVELOPES.find((e) => e.id === body.envelopeId);
                if (!envelope) {
                  set.status = 422;
                  return { error: "Unknown envelope" };
                }
                const entitled = yield* tierService.hasPremiumTemplates(weddingId, weddingTier);
                if (!entitled) {
                  set.status = 403;
                  return { error: "premium_envelope" };
                }
                return yield* inviteService.setEnvelope(weddingId, weddingSlug, envelope.id);
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () =>
                  Effect.sync(() => {
                    set.status = 400;
                    return { error: "Missing or invalid fields" };
                  }),
                ),
                Effect.catchDefect(() =>
                  Effect.gen(function* () {
                    yield* Effect.logError("invite envelope save failed", { weddingId });
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        )
        .put(
          "/invite/visibility",
          manualParse,
          async ({ request, weddingId, weddingSlug, set }) => {
            if (!weddingId || !weddingSlug) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const raw = await readBoundedJson(request, MAX_INVITE_BODY_BYTES);
            if (raw === null) {
              set.status = 413;
              return PAYLOAD_TOO_LARGE;
            }
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(InviteVisibilityBody)(raw.value);
                return yield* inviteService.setVisibility(weddingId, weddingSlug, body);
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () =>
                  Effect.sync(() => {
                    set.status = 400;
                    return { error: "Missing or invalid fields" };
                  }),
                ),
                Effect.catchDefect(() =>
                  Effect.gen(function* () {
                    yield* Effect.logError("invite visibility save failed", { weddingId });
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        )
        .post(
          "/invite/image/:slot",
          manualParse,
          async ({ request, params, weddingId, weddingSlug, set }) => {
            if (!weddingId || !weddingSlug) {
              set.status = 500;
              return { error: "Internal error" };
            }
            if (!isInviteImageSlot(params.slot)) {
              set.status = 400;
              return { error: "Unknown image slot" };
            }
            const slot = params.slot;

            const declared = request.headers.get("content-length");
            if (declared) {
              const n = Number.parseInt(declared, 10);
              if (Number.isFinite(n) && n > MAX_IMAGE_BYTES) {
                set.status = 413;
                return { error: "Image too large (max 5MB)" };
              }
            }

            const bytes = await request.arrayBuffer().catch(() => null);
            if (!bytes) {
              set.status = 400;
              return { error: "Missing image body" };
            }
            if (bytes.byteLength === 0) {
              set.status = 400;
              return { error: "Empty image body" };
            }
            if (bytes.byteLength > MAX_IMAGE_BYTES) {
              set.status = 413;
              return { error: "Image too large (max 5MB)" };
            }

            const contentType = detectImageType(bytes);
            if (!contentType) {
              set.status = 415;
              return { error: "Unsupported image type (use JPEG, PNG, or WebP)" };
            }

            return runCire(
              Effect.gen(function* () {
                return yield* inviteService.setImage(
                  weddingId,
                  weddingSlug,
                  slot,
                  bytes,
                  contentType,
                );
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.provideService(AssetsR2Service, assets as AssetsBucket),
                Effect.catchTag("AssetR2Error", () =>
                  Effect.gen(function* () {
                    yield* Effect.logError("invite image store failed", { weddingId });
                    set.status = 500;
                    return { error: "Storage error" };
                  }),
                ),
                Effect.catchDefect(() =>
                  Effect.gen(function* () {
                    yield* Effect.logError("invite image upload failed", { weddingId });
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        )
        .delete("/invite/image/:slot", ({ params, weddingId, weddingSlug, set }) => {
          if (!weddingId || !weddingSlug) {
            set.status = 500;
            return { error: "Internal error" };
          }
          if (!isInviteImageSlot(params.slot)) {
            set.status = 400;
            return { error: "Unknown image slot" };
          }
          const slot = params.slot;
          return runCire(
            Effect.gen(function* () {
              return yield* inviteService.removeImage(weddingId, weddingSlug, slot);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.provideService(AssetsR2Service, assets as AssetsBucket),
              Effect.catchDefect(() =>
                Effect.gen(function* () {
                  yield* Effect.logError("invite image remove failed", { weddingId });
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        })
        .put(
          "/invite/image/:slot/crop",
          manualParse,
          async ({ request, params, weddingId, weddingSlug, set }) => {
            if (!weddingId || !weddingSlug) {
              set.status = 500;
              return { error: "Internal error" };
            }
            if (!isInviteImageSlot(params.slot)) {
              set.status = 400;
              return { error: "Unknown image slot" };
            }
            const slot = params.slot;
            const raw = await readBoundedJson(request, MAX_INVITE_BODY_BYTES);
            if (raw === null) {
              set.status = 413;
              return PAYLOAD_TOO_LARGE;
            }
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(ImageCropBody)(raw.value);
                const screen = body.screen ?? "desktop";
                if (screen === "mobile" && slot !== "hero") {
                  set.status = 400;
                  return { error: "Only the hero image has a phone crop" };
                }
                if (body.imageVersion === undefined) {
                  set.status = 400;
                  return PAGE_OUT_OF_DATE;
                }
                return yield* inviteService.setCrop(
                  weddingId,
                  weddingSlug,
                  slot,
                  body.crop,
                  screen,
                  body.imageVersion,
                );
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("InviteImageChanged", () =>
                  Effect.sync(() => {
                    set.status = 409;
                    return IMAGE_CHANGED;
                  }),
                ),
                Effect.catchTag("SchemaError", () =>
                  Effect.sync(() => {
                    set.status = 400;
                    return { error: "Invalid crop rectangle" };
                  }),
                ),
                Effect.catchDefect(() =>
                  Effect.gen(function* () {
                    yield* Effect.logError("invite image crop save failed", { weddingId });
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        )
        .post(
          "/events/:eventId/image",
          manualParse,
          async ({ request, params, weddingId, weddingSlug, set }) => {
            if (!weddingId || !weddingSlug) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const eventId = params.eventId;

            const declared = request.headers.get("content-length");
            if (declared) {
              const n = Number.parseInt(declared, 10);
              if (Number.isFinite(n) && n > MAX_IMAGE_BYTES) {
                set.status = 413;
                return { error: "Image too large (max 5MB)" };
              }
            }

            const bytes = await request.arrayBuffer().catch(() => null);
            if (!bytes) {
              set.status = 400;
              return { error: "Missing image body" };
            }
            if (bytes.byteLength === 0) {
              set.status = 400;
              return { error: "Empty image body" };
            }
            if (bytes.byteLength > MAX_IMAGE_BYTES) {
              set.status = 413;
              return { error: "Image too large (max 5MB)" };
            }

            const contentType = detectImageType(bytes);
            if (!contentType) {
              set.status = 415;
              return { error: "Unsupported image type (use JPEG, PNG, or WebP)" };
            }

            return runCire(
              Effect.gen(function* () {
                const imageUrl = yield* eventImageService.setImage(
                  weddingId,
                  weddingSlug,
                  eventId,
                  bytes,
                  contentType,
                );
                return { eventId, imageUrl };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.provideService(AssetsR2Service, assets as AssetsBucket),
                Effect.catchTag("EventNotFound", () =>
                  Effect.sync(() => {
                    set.status = 404;
                    return { error: "Not found" };
                  }),
                ),
                Effect.catchTag("AssetR2Error", () =>
                  Effect.gen(function* () {
                    yield* Effect.logError("event image store failed", { weddingId });
                    set.status = 500;
                    return { error: "Storage error" };
                  }),
                ),
                Effect.catchDefect(() =>
                  Effect.gen(function* () {
                    yield* Effect.logError("event image upload failed", { weddingId });
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        )
        .delete("/events/:eventId/image", ({ params, weddingId, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          const eventId = params.eventId;
          return runCire(
            Effect.gen(function* () {
              yield* eventImageService.removeImage(weddingId, eventId);
              return { eventId, imageUrl: null };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.provideService(AssetsR2Service, assets as AssetsBucket),
              Effect.catchTag("EventNotFound", () =>
                Effect.sync(() => {
                  set.status = 404;
                  return { error: "Not found" };
                }),
              ),
              Effect.catchDefect(() =>
                Effect.gen(function* () {
                  yield* Effect.logError("event image remove failed", { weddingId });
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        })
        .put(
          "/events/:eventId/image/crop",
          manualParse,
          async ({ request, params, weddingId, weddingSlug, set }) => {
            if (!weddingId || !weddingSlug) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const eventId = params.eventId;
            const raw = await readBoundedJson(request, MAX_INVITE_BODY_BYTES);
            if (raw === null) {
              set.status = 413;
              return PAYLOAD_TOO_LARGE;
            }
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(ImageCropBody)(raw.value);
                if (body.screen === "mobile") {
                  set.status = 400;
                  return { error: "Only the hero image has a phone crop" };
                }
                if (body.imageVersion === undefined) {
                  set.status = 400;
                  return PAGE_OUT_OF_DATE;
                }
                yield* eventImageService.setCrop(
                  weddingId,
                  weddingSlug,
                  eventId,
                  body.crop,
                  body.imageVersion,
                );
                return { eventId, crop: body.crop };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("EventImageChanged", ({ imageUrl, imageCrop }) =>
                  Effect.sync(() => {
                    set.status = 409;
                    return { ...IMAGE_CHANGED, imageUrl, imageCrop };
                  }),
                ),
                Effect.catchTag("SchemaError", () =>
                  Effect.sync(() => {
                    set.status = 400;
                    return { error: "Invalid crop rectangle" };
                  }),
                ),
                Effect.catchTag("EventNotFound", () =>
                  Effect.sync(() => {
                    set.status = 404;
                    return { error: "Not found" };
                  }),
                ),
                Effect.catchDefect(() =>
                  Effect.gen(function* () {
                    yield* Effect.logError("event image crop save failed", { weddingId });
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        ),
    );
