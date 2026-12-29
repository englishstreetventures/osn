import type { RateLimiterBackend } from "@shared/rate-limit";
import { Data, Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { declaresMoreThan, PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { getWaitUntil } from "../lib/execution-ctx";
import { readBoundedBytes } from "../lib/webhook-body";
import { metricVendorPhoto } from "../metrics";
import type { VendorPhotoAction, VendorPhotoResult } from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { runCire } from "../observability";
import { DescribePhotoBody, OrderPhotosBody } from "../schemas/vendors";
import type { ListingAwaitingConfirmation, ListingNotFound } from "../services/directory";
import { versionFromKey } from "../services/event-image";
import { AssetsR2Service, fetchAssetStream, MAX_IMAGE_BYTES } from "../services/invite-assets";
import type { AssetsBucket } from "../services/invite-assets";
import { ifNoneMatchHits, imageCacheControl } from "../services/invite-image-transform";
import type { ImagesBindingLike } from "../services/invite-image-transform";
import type { ListingPhotoDto } from "../services/listing-photos";
import type { OsnOrgMembershipResolver } from "../services/osn-bridge";
import { reapR2Objects } from "../services/r2-cleanup";
import {
  addPhoto,
  describePhoto,
  ImageTooLarge,
  livePhotoKey,
  orderPhotos,
  removePhoto,
} from "../services/vendor-photos";
import type {
  PhotoBudgetSpent,
  PhotoLimitReached,
  PhotoNotFound,
  PhotosChanged,
  PhotoUnavailable,
  UnsupportedImageType,
} from "../services/vendor-photos";
import { orgGate } from "./vendor-portal";

const manualParse = { parse: () => ({}) };

const MAX_BODY_BYTES = 16 * 1024;

class NoBytes extends Data.TaggedError("NoBytes") {}
class BodyTooLarge extends Data.TaggedError("BodyTooLarge") {}

type PhotoRequestFailed =
  | BodyTooLarge
  | ImageTooLarge
  | ListingAwaitingConfirmation
  | ListingNotFound
  | NoBytes
  | PhotoBudgetSpent
  | PhotoLimitReached
  | PhotoNotFound
  | PhotosChanged
  | PhotoUnavailable
  | Schema.SchemaError
  | UnsupportedImageType;

const INVALID = "Missing or invalid fields";

const ANSWERS = {
  BodyTooLarge: [413, PAYLOAD_TOO_LARGE.error, "refused"],
  ImageTooLarge: [413, "image_too_large", "refused"],
  ListingAwaitingConfirmation: [409, "listing_awaiting_confirmation", "refused"],
  ListingNotFound: [404, "listing_not_found", "refused"],
  NoBytes: [400, INVALID, "refused"],
  PhotoBudgetSpent: [429, "photo_budget_spent", "budget_spent"],
  PhotoLimitReached: [409, "photo_limit", "refused"],
  PhotoNotFound: [404, "photo_not_found", "refused"],
  PhotosChanged: [409, "photos_changed", "refused"],
  PhotoUnavailable: [503, "photo_unavailable", "error"],
  SchemaError: [400, INVALID, "refused"],
  UnsupportedImageType: [415, "unsupported_image_type", "refused"],
} as const satisfies Record<
  PhotoRequestFailed["_tag"],
  readonly [status: number, error: string, result: VendorPhotoResult]
>;

type ResponseSet = { status?: number | string };

const internal = (set: ResponseSet) => {
  set.status = 500;
  return { error: "Internal error" };
};

const answered =
  (set: ResponseSet, action: VendorPhotoAction) =>
  <A>(write: Effect.Effect<A, PhotoRequestFailed>) =>
    write.pipe(
      Effect.tap(() => Effect.sync(() => metricVendorPhoto(action, "ok"))),
      Effect.catch((failed) =>
        Effect.gen(function* () {
          const [status, error, result] = ANSWERS[failed._tag];
          if (failed._tag === "PhotoUnavailable") {
            yield* Effect.logError("vendor photo unavailable", {
              reason: failed.reason,
              code: failed.code,
            });
          }
          return yield* Effect.sync(() => {
            metricVendorPhoto(action, result);
            set.status = status;
            return { error };
          });
        }),
      ),
      Effect.catchDefect((defect) =>
        Effect.logError("vendor photo write failed", { action, reason: String(defect) }).pipe(
          Effect.andThen(
            Effect.sync(() => {
              metricVendorPhoto(action, "error");
              return internal(set);
            }),
          ),
        ),
      ),
    );

function photoBytes(request: Request): Effect.Effect<ArrayBuffer, ImageTooLarge | NoBytes> {
  return Effect.gen(function* () {
    if (declaresMoreThan(request, MAX_IMAGE_BYTES)) return yield* Effect.fail(new ImageTooLarge());
    const bytes = yield* Effect.promise(() =>
      readBoundedBytes(request, MAX_IMAGE_BYTES).catch(() => new ArrayBuffer(0)),
    );
    if (bytes === null) return yield* Effect.fail(new ImageTooLarge());
    if (bytes.byteLength === 0) return yield* Effect.fail(new NoBytes());
    return bytes;
  });
}

function jsonBody(request: Request): Effect.Effect<unknown, BodyTooLarge> {
  return Effect.promise(() => readBoundedJson(request, MAX_BODY_BYTES)).pipe(
    Effect.flatMap((raw) => (raw ? Effect.succeed(raw.value) : Effect.fail(new BodyTooLarge()))),
  );
}

function reapAfterResponse(
  request: Request,
  assets: AssetsBucket | undefined,
  keys: readonly string[],
): Effect.Effect<void> {
  const reap = Effect.asVoid(reapR2Objects(assets, "assets", keys));
  const waitUntil = getWaitUntil(request);
  if (!waitUntil) return reap;
  return Effect.sync(() => waitUntil(Effect.runPromise(reap)));
}

/** Dependencies of {@link createVendorPhotoWriteRoutes}. */
export interface VendorPhotoWriteDeps {
  readonly orgMembership: OsnOrgMembershipResolver;
  /** Per-person budget of the four writes. */
  readonly limiter: RateLimiterBackend;
  /** `cire-assets` R2 binding. */
  readonly assets?: AssetsBucket | undefined;
  readonly images?: ImagesBindingLike | undefined;
  /** True in a deployed tier: refuse a photo when `images` is absent. */
  readonly requireTransform: boolean;
}

/**
 * An admin's writes to the photos of its organisation's listing. Each answers
 * `{ photos }`, all of them in their order:
 *
 *   POST   /api/vendor/orgs/:orgId/listing/photos            — add the file in the body, last
 *   PUT    /api/vendor/orgs/:orgId/listing/photos            — order them
 *   PATCH  /api/vendor/orgs/:orgId/listing/photos/:photoId   — describe one
 *   DELETE /api/vendor/orgs/:orgId/listing/photos/:photoId   — remove one
 *
 * Gate order: `osnAuth` (401), the limiter by profile (429), membership of the
 * organisation (403 `not_org_member`), admin (403 `forbidden`), then the body.
 * The limiter comes before the ARC membership call, so nobody makes one
 * without a limit.
 */
export function createVendorPhotoWriteRoutes(
  db: Db,
  deps: VendorPhotoWriteDeps,
  osnAuthOptions: OsnAuthOptions,
) {
  const { orgMembership, limiter, assets, images, requireTransform } = deps;
  const photosAnswer = (photos: ListingPhotoDto[]) => ({ photos });

  return new Elysia({ prefix: "/api/vendor" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .post(
      "/orgs/:orgId/listing/photos",
      manualParse,
      async ({ params, request, set, osnProfileId }) => {
        const gate = await orgGate(orgMembership, params.orgId, osnProfileId, "admin", set);
        if (gate.refused) return gate.refused;

        return runCire(
          photoBytes(request).pipe(
            Effect.flatMap((bytes) => addPhoto(params.orgId, bytes, { images, requireTransform })),
            Effect.map((photos) => {
              set.status = 201;
              return photosAnswer(photos);
            }),
            Effect.provideService(DbService, db),
            Effect.provideService(AssetsR2Service, assets as AssetsBucket),
            answered(set, "add"),
          ),
        );
      },
    )
    .put(
      "/orgs/:orgId/listing/photos",
      manualParse,
      async ({ params, request, set, osnProfileId }) => {
        const gate = await orgGate(orgMembership, params.orgId, osnProfileId, "admin", set);
        if (gate.refused) return gate.refused;

        return runCire(
          jsonBody(request).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(OrderPhotosBody)),
            Effect.flatMap(({ photoIds }) => orderPhotos(params.orgId, photoIds)),
            Effect.map(photosAnswer),
            Effect.provideService(DbService, db),
            answered(set, "order"),
          ),
        );
      },
    )
    .patch(
      "/orgs/:orgId/listing/photos/:photoId",
      manualParse,
      async ({ params, request, set, osnProfileId }) => {
        const gate = await orgGate(orgMembership, params.orgId, osnProfileId, "admin", set);
        if (gate.refused) return gate.refused;

        return runCire(
          jsonBody(request).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(DescribePhotoBody)),
            Effect.flatMap(({ altText }) => describePhoto(params.orgId, params.photoId, altText)),
            Effect.map(photosAnswer),
            Effect.provideService(DbService, db),
            answered(set, "describe"),
          ),
        );
      },
    )
    .delete(
      "/orgs/:orgId/listing/photos/:photoId",
      manualParse,
      async ({ params, request, set, osnProfileId }) => {
        const gate = await orgGate(orgMembership, params.orgId, osnProfileId, "admin", set);
        if (gate.refused) return gate.refused;

        return runCire(
          removePhoto(params.orgId, params.photoId).pipe(
            Effect.tap(({ keys }) => reapAfterResponse(request, assets, keys)),
            Effect.map(({ photos }) => photosAnswer(photos)),
            Effect.provideService(DbService, db),
            answered(set, "remove"),
          ),
        );
      },
    );
}

const pictureHeaders = (etag: string) => ({
  ETag: etag,
  "Cache-Control": imageCacheControl("private", "revocable"),
  Vary: "Origin",
});

/**
 * A listing photo's picture, for anyone signed in, while the listing is live:
 *
 *   GET /api/vendor/photos/:photoId?size=card|full
 *
 * `card`, at most 800 pixels wide, unless `full` is asked for. The gate runs on
 * every request, a revalidation's included, and nothing goes in the edge cache,
 * so a removed photo is left only in a browser's own copy, for up to an hour.
 *
 * Its own instance, so no write's limiter counts a page of pictures.
 */
export function createVendorPhotoServeRoutes(
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: { readonly assets?: AssetsBucket | undefined },
) {
  return new Elysia({ prefix: "/api/vendor" })
    .use(osnAuth(osnAuthOptions))
    .get("/photos/:photoId", ({ params, query, request, set }) => {
      const { size } = query as Record<string, string | undefined>;
      const refuse = (status: number, error: string) =>
        Effect.sync(() => {
          set.status = status;
          return { error };
        });
      return runCire(
        Effect.gen(function* () {
          const key = yield* livePhotoKey(params.photoId, size === "full" ? "full" : "card");
          if (key === null) return yield* refuse(404, "photo_not_found");
          const etag = `"${versionFromKey(key)}"`;
          const headers = pictureHeaders(etag);
          if (ifNoneMatchHits(request.headers.get("If-None-Match"), etag)) {
            return new Response(null, { status: 304, headers });
          }
          const picture = yield* fetchAssetStream(key).pipe(
            Effect.catchIf(
              ({ reason }) => reason === "key not found",
              () => Effect.as(Effect.logWarning("vendor photo object missing"), null),
            ),
          );
          if (picture === null) return yield* refuse(404, "photo_not_found");
          return new Response(picture.body, {
            headers: {
              ...headers,
              "Content-Type": picture.contentType,
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "default-src 'none'; sandbox",
            },
          });
        }).pipe(
          Effect.withSpan("cire.vendor_photos.serve"),
          Effect.provideService(DbService, db),
          Effect.provideService(AssetsR2Service, deps.assets as AssetsBucket),
          Effect.catchTag("AssetR2Error", ({ reason }) =>
            Effect.logError("vendor photo read failed", { reason }).pipe(
              Effect.andThen(refuse(503, "photo_unavailable")),
            ),
          ),
          Effect.catchDefect((defect) =>
            Effect.logError("vendor photo read failed", { reason: String(defect) }).pipe(
              Effect.andThen(Effect.sync(() => internal(set))),
            ),
          ),
        ),
      );
    });
}
