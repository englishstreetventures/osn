import { Temporal } from "@shared/temporal";
import { Data, Effect } from "effect";

import { getWaitUntil } from "../lib/execution-ctx";
import { httpDate } from "../lib/http-date";
import { metricImageTransform } from "../metrics";
import { fetchAsset, fetchAssetStream } from "./invite-assets";
import type { AssetR2Error, AssetSlotLabel, AssetsR2Service, StoredAsset } from "./invite-assets";

/**
 * Bounded, allowlisted set of named variants → fixed render widths. Named (not
 * an arbitrary `?w=`) on purpose: cardinality is exactly four per slot, which
 * keeps the edge cache hot and denies an attacker the ability to mint unbounded
 * distinct transform URLs (a cache-poisoning / cost amplifier). `card` is the
 * default when no/unknown variant is requested — the common in-page size. This
 * union is the single source of truth: it bounds the `?variant=` query param, the
 * `srcset` widths the frontend emits, and the bounded metric/span attribute.
 *
 * `hero-bg` is the sharp hero width (1600) rendered with a server-side blur (see
 * {@link VARIANT_BLUR}) — the soft full-bleed backdrop the hero title sits over.
 * It exists as its OWN variant (rather than a `?blur=` param) so the blur radius
 * stays a server constant and never becomes client-controlled: an attacker can't
 * sweep blur values to mint unbounded transforms, and the sharp `hero` variant
 * (used wherever a crisp full-res hero is wanted) is unaffected.
 */
export const IMAGE_VARIANTS = {
  thumb: 320,
  card: 800,
  hero: 1600,
  "hero-bg": 1600,
} as const;

export type ImageVariant = keyof typeof IMAGE_VARIANTS;

export const DEFAULT_VARIANT: ImageVariant = "card";

/**
 * DEFAULT server-chosen Gaussian blur radius (in Cloudflare Images terms) applied
 * per variant. Only `hero-bg` is blurred — a tasteful "soft backdrop" radius. As
 * of migration 0018 the hero backdrop blur is PER-WEDDING (`hero_blur`, 0–40):
 * this map is now only the fallback the serve route uses when no per-wedding
 * override is resolved. The radius is still server-derived (read off the row or
 * this constant), NEVER request input — an attacker still can't sweep blur values
 * to mint unbounded transforms. Variants absent from this map are served sharp.
 */
export const VARIANT_BLUR = {
  "hero-bg": 28,
} as const satisfies Partial<Record<ImageVariant, number>>;

interface VariantBlurTable {
  readonly [variant: string]: number | undefined;
}

/** The default blur radius for a variant, or `undefined` when it renders sharp. */
export function blurForVariant(variant: ImageVariant): number | undefined {
  const table: VariantBlurTable = VARIANT_BLUR;
  return table[variant];
}

/**
 * Resolve a requested `?v=` value to a known variant. Anything missing or
 * outside the allowlist collapses to {@link DEFAULT_VARIANT} rather than 400 —
 * an unknown variant is a benign "serve the default size", not a client error,
 * and refusing to mint URLs outside the set is what bounds cardinality.
 */
export function resolveVariant(raw: string | null | undefined): ImageVariant {
  if (raw && Object.hasOwn(IMAGE_VARIANTS, raw)) return raw as ImageVariant;
  return DEFAULT_VARIANT;
}

/** Modern formats we are willing to emit, best→worst, gated on `Accept`. */
export type OutputFormat = "image/avif" | "image/webp" | "image/jpeg";

/**
 * Pick the best output format the client advertises in its `Accept` header,
 * preferring AVIF, then WebP, falling back to JPEG (universally supported). We
 * negotiate ourselves rather than relying on a magic `format: "auto"` so the
 * chosen format is an explicit, bounded value we can put on the metric + span.
 */
export function negotiateFormat(accept: string | null | undefined): OutputFormat {
  const header = accept ?? "";
  if (header.includes("image/avif")) return "image/avif";
  if (header.includes("image/webp")) return "image/webp";
  return "image/jpeg";
}

/**
 * Build the canonical Cache API key URL for a transformed serve. The Workers
 * Images binding bills per call with no per-unique dedupe, so we short-circuit
 * with `caches.default` and only invoke the binding on a miss. A Cache API key is
 * a `Request`, matched by its URL — so every field that changes the transformed
 * bytes MUST be in the URL:
 *
 *  - `slug` + `slot` — which asset.
 *  - `variant` — the resolved render width (bounded to the 3-variant allowlist).
 *  - `format` — the Accept-negotiated output format. Critical: the chosen format
 *    is NOT in the request URL (it comes from the `Accept` header), so baking it
 *    into the key is what keeps AVIF/WebP/JPEG as separate entries — otherwise a
 *    WebP-only client could be served an AVIF cached for an AVIF-capable one.
 *  - `v` — the content version, derived SERVER-SIDE from the slot's own R2 key
 *    (`versionFromKey`, NOT the client `?v=`, which is ignored for keying),
 *    so a re-upload mints a fresh key → a new `v` → the new image isn't served
 *    stale, while an attacker can't loop arbitrary `?v=` values to mint fresh
 *    transforms, and bumping one slot never busts another slot's cached entry.
 *  - `blur` — the server-derived hero backdrop blur radius (per-wedding
 *    `hero_blur`, migration 0018), present only for the `hero-bg` variant. A
 *    blur-only save touches no image key, so the hero slot's version folds the
 *    radius into its digest as well (`heroVersionFromKey`, `invite.ts`) — `v`
 *    busts the cache on its own. We ALSO fold `blur` in here defensively so the
 *    cached bytes can never disagree with the requested radius. It stays
 *    bounded: exactly one server-derived value per wedding, not a client-swept
 *    param.
 *
 * The format slug strips the `image/` prefix to keep the key tidy. We use a
 * synthetic host so the key never collides with a real inbound request URL and
 * is independent of the request's own host/scheme.
 */
export function buildTransformCacheKey(args: {
  slug: string;
  slot: string;
  variant: ImageVariant;
  format: OutputFormat;
  version?: string | null;
  blur?: number | null;
}): Request {
  const formatSlug = args.format.replace("image/", "");
  const params = new URLSearchParams({
    variant: args.variant,
    format: formatSlug,
  });
  if (args.version) params.set("v", args.version);
  if (args.blur !== undefined && args.blur !== null) params.set("blur", String(args.blur));
  const url = `https://cire-image-cache.internal/${encodeURIComponent(args.slug)}/${encodeURIComponent(
    args.slot,
  )}?${params.toString()}`;
  return new Request(url, { method: "GET" });
}

export interface ImageOutput {
  /** The transformed image as a Response (carries the right content-type). */
  response(): Response;
  contentType(): string;
}

/** Options one `transform()` step accepts — both are omitted when not applicable. */
export interface ImageTransformOptions {
  width?: number;
  blur?: number;
}

export interface ImageTransformHandle {
  transform(t: ImageTransformOptions): ImageTransformHandle;
  output(o: { format: OutputFormat; quality?: number; anim?: boolean }): Promise<ImageOutput>;
}

export interface ImagesBindingLike {
  input(stream: ReadableStream<Uint8Array>): ImageTransformHandle;
}

class ImageTransformError extends Data.TaggedError("ImageTransformError")<{
  readonly reason: string;
  readonly variant: ImageVariant;
  readonly format: OutputFormat;
  readonly cause?: unknown;
}> {}

type ImagesRefusal = "not_a_picture" | "too_many_pixels" | "gave_up" | "allowance_spent";

const REFUSALS: ReadonlyMap<number, ImagesRefusal> = new Map([
  [9412, "not_a_picture"],
  [9520, "not_a_picture"],
  [9523, "not_a_picture"],
  [9413, "too_many_pixels"],
  [9522, "gave_up"],
  [9529, "gave_up"],
  [9422, "allowance_spent"],
]);

/** The number the Images binding gives its error, or null when `cause` is no such error. */
export function imagesErrorCode(cause: unknown): number | null {
  if (typeof cause !== "object" || cause === null || !("code" in cause)) return null;
  return typeof cause.code === "number" ? cause.code : null;
}

/**
 * Why the Images binding refused a transform, for the refusals a caller answers
 * apart, from Cloudflare's own list
 * (https://developers.cloudflare.com/images/reference/troubleshooting/). Null
 * for any other failure.
 *
 *  - `not_a_picture`: no image (9412), a format it does not support (9520), or
 *    one that is not valid (9523).
 *  - `too_many_pixels`: over 100 megapixels (9413).
 *  - `gave_up`: over the processing limit (9522) or out of time (9529). A file
 *    with very large dimensions can cause it, and so can Cloudflare's own side,
 *    so it says nothing certain of the file.
 *  - `allowance_spent`: the account's transformations are used up (9422).
 */
export function imagesRefusal(cause: unknown): ImagesRefusal | null {
  const code = imagesErrorCode(cause);
  return code === null ? null : (REFUSALS.get(code) ?? null);
}

/** Whether a transform failed because the bytes given to it are not an image at all (9412). */
export function isInputRejection(cause: unknown): boolean {
  return imagesErrorCode(cause) === 9412;
}

const OUTPUT_QUALITY = 82;

/**
 * Run the original bytes through the Images binding for the given variant +
 * negotiated format, returning the transformed bytes + their content-type.
 * Fails with {@link ImageTransformError} when the binding throws — the caller
 * catches and falls back to the original. A successful transform's content-type
 * comes from the binding (it knows what it actually produced).
 *
 * A variant with a {@link VARIANT_BLUR} entry (today only `hero-bg`) also gets a
 * server-side Gaussian blur — the soft hero backdrop. The radius is server-
 * derived, never request input: the optional `blurOverride` (the per-wedding
 * `hero_blur`, migration 0018) takes precedence over the {@link VARIANT_BLUR}
 * default when given. A `0` override is honoured (sharp backdrop) — only
 * `undefined` falls back to the variant default. Sharp variants stay un-blurred.
 *
 * `still` asks for the first frame alone of an animated picture, which
 * otherwise comes back animated where the format can hold it.
 */
export function transformAsset(
  images: ImagesBindingLike,
  original: StoredAsset,
  variant: ImageVariant,
  format: OutputFormat,
  blurOverride?: number,
  still = false,
): Effect.Effect<StoredAsset, ImageTransformError> {
  return Effect.tryPromise({
    try: async () => {
      const stream = new Response(original.bytes).body;
      if (!stream) {
        throw new Error("original asset had no readable body");
      }
      const variantDefault = blurForVariant(variant);
      const blur =
        variantDefault === undefined
          ? undefined
          : blurOverride !== undefined
            ? blurOverride
            : variantDefault;
      const options: ImageTransformOptions = { width: IMAGE_VARIANTS[variant] };
      if (blur) options.blur = blur;
      const out = await images
        .input(stream)
        .transform(options)
        .output(
          still
            ? { format, quality: OUTPUT_QUALITY, anim: false }
            : { format, quality: OUTPUT_QUALITY },
        );
      const bytes = await out.response().arrayBuffer();
      return { bytes, contentType: out.contentType() };
    },
    catch: (cause) =>
      new ImageTransformError({ reason: "transform failed", variant, format, cause }),
  }).pipe(Effect.withSpan("cire.invite_assets.transform", { attributes: { variant, format } }));
}

/**
 * How long a browser or a shared proxy may reuse a served image without asking
 * the Worker again. Once a copy is outside the Worker no gate sees it, so this
 * is also how long withdrawing an image takes to reach every copy.
 *
 * - `immutable` — a year, never revalidated. The default. A slot's URL changes
 *   with its bytes (a re-upload mints a fresh key and so a fresh `?v=`), so a
 *   long life never serves stale bytes; what it gives up is withdrawal.
 * - `revocable` — {@link REVOCABLE_MAX_AGE_S}, and revalidated after it. For a
 *   slot whose route has a gate that can close — the guest gift list can be
 *   unpublished, a household's code deactivated, an organiser's seat removed —
 *   so that closing it reaches browser (and, for a `public` slot, proxy) copies
 *   in bounded time rather than in a year.
 */
export type ImageClientLifetime = "immutable" | "revocable";

const IMMUTABLE_MAX_AGE_S = 31_536_000;

/**
 * One hour: the longest a `revocable` image outlives the gate that served it.
 * Long enough that a guest's visit to the gift page is served from the browser
 * cache; past it, each image costs one gated request again.
 */
export const REVOCABLE_MAX_AGE_S = 3_600;

/** The `Cache-Control` a client receives for a slot's visibility and lifetime. */
export function imageCacheControl(
  visibility: "public" | "private",
  lifetime: ImageClientLifetime,
): string {
  return lifetime === "revocable"
    ? `${visibility}, max-age=${REVOCABLE_MAX_AGE_S}`
    : `${visibility}, max-age=${IMMUTABLE_MAX_AGE_S}, immutable`;
}

const IMAGE_VARY = "Accept, Origin";

function imageEtag(
  lifetime: ImageClientLifetime,
  version: string | undefined,
  variant: ImageVariant,
  format: OutputFormat,
): string | undefined {
  if (lifetime !== "revocable" || !version) return undefined;
  return `W/"${version}-${variant}-${format.replace("image/", "")}"`;
}

/** Whether an `If-None-Match` header names `etag`, weak or strong. */
export function ifNoneMatchHits(header: string | null, etag: string): boolean {
  if (!header) return false;
  const opaque = (tag: string) => tag.trim().replace(/^W\//, "");
  const wanted = opaque(etag);
  return header.split(",").some((tag) => opaque(tag) === wanted);
}

function imageResponseHeaders(
  contentType: string,
  visibility: "public" | "private" = "public",
  lifetime: ImageClientLifetime = "immutable",
) {
  return {
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": imageCacheControl(visibility, lifetime),
    Vary: IMAGE_VARY,
  };
}

const STORABLE_CACHE_CONTROL = imageCacheControl("public", "immutable");

function withCacheControl(response: Response, value: string): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", value);
  return new Response(response.body, { status: response.status, headers });
}

function freshForClient(hit: Response, cacheControl: string, etag: string | undefined): Response {
  const response = withCacheControl(hit, cacheControl);
  response.headers.delete("Age");
  response.headers.set("Date", httpDate(Temporal.Now.instant()));
  if (etag) response.headers.set("ETag", etag);
  else response.headers.delete("ETag");
  return response;
}

/**
 * Serve a transformed image given an already-resolved R2 key + server-derived
 * content version. Shared by every image serve route — the invite slots (public
 * and organiser), the per-event images and the registry items — so all of them
 * get the IDENTICAL Cache-API-short-circuit + Images-binding transform +
 * raw-original fallback pipeline.
 *
 * `logSlot` is the kind of slot, and the only slot detail the warnings on this
 * path log: `cacheSlot` carries the wedding's public slug, which is the
 * couple's names, so it never reaches a log line.
 *
 * `cacheSlot` is the slot segment of the Cache API key (e.g. `"hero"`,
 * `"event:<eventId>"`, `"registry:<weddingId>"`) — every field that changes the
 * transformed bytes is folded into the key, and the version is ALWAYS the
 * server-derived one (NEVER the client `?v=`), so no caller can mint arbitrary
 * cache entries. `blurOverride` is only ever passed for the blurred `hero-bg`
 * variant; event and registry images render sharp (undefined).
 *
 * `visibility` and `lifetime` shape only the client's `Cache-Control`, never the
 * cache key or the stored copy — see {@link imageCacheControl} and
 * {@link STORABLE_CACHE_CONTROL}.
 *
 * A `revocable` image carries a weak `ETag` ({@link imageEtag}), and a request
 * whose `If-None-Match` names it gets a `304` before any cache lookup, R2 read
 * or transform. That is safe only because every caller runs its gate first: a
 * 304 after the gate says the same as a 200 after the gate, and a closed gate
 * still answers 404 without reaching this function.
 *
 * Returns a `Response`. Requires `AssetsR2Service` for the R2 read. Fails with
 * `AssetR2Error` when the key is missing from R2 (caller maps to 404).
 */
export function serveTransformedImage(args: {
  request: Request;
  key: string;
  version: string | undefined;
  cacheSlot: string;
  logSlot: AssetSlotLabel;
  variant: ImageVariant;
  format: OutputFormat;
  blurOverride?: number;
  images?: ImagesBindingLike;
  /** `private` for session- or organiser-gated slots — no shared cache copy. */
  visibility?: "public" | "private";
  /** `revocable` for a slot whose gate can close — see {@link ImageClientLifetime}. */
  lifetime?: ImageClientLifetime;
}): Effect.Effect<Response, AssetR2Error, AssetsR2Service> {
  const {
    request,
    key,
    version,
    cacheSlot,
    logSlot,
    variant,
    format,
    blurOverride,
    images,
    visibility = "public",
    lifetime = "immutable",
  } = args;
  return Effect.gen(function* () {
    const cacheControl = imageCacheControl(visibility, lifetime);
    const etag = imageEtag(lifetime, version, variant, format);
    if (etag && ifNoneMatchHits(request.headers.get("If-None-Match"), etag)) {
      metricImageTransform("not_modified", variant, format);
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, "Cache-Control": cacheControl, Vary: IMAGE_VARY },
      });
    }

    const cache = typeof caches !== "undefined" && caches.default ? caches.default : undefined;
    const cacheKey = cache
      ? buildTransformCacheKey({
          slug: cacheSlot,
          slot: cacheSlot,
          variant,
          format,
          version,
          blur: blurOverride,
        })
      : undefined;
    if (cache && cacheKey) {
      const hit = yield* Effect.promise(() => cache.match(cacheKey));
      if (hit) {
        metricImageTransform("cache_hit", variant, format);
        return freshForClient(hit, cacheControl, etag);
      }
    }

    let response: Response;
    if (images) {
      const original = yield* fetchAsset(key);
      const served: StoredAsset = yield* transformAsset(
        images,
        original,
        variant,
        format,
        blurOverride,
      ).pipe(
        Effect.tap(() => Effect.sync(() => metricImageTransform("transformed", variant, format))),
        Effect.catchTag("ImageTransformError", (err) =>
          Effect.gen(function* () {
            yield* Effect.logWarning("invite image transform failed; serving original", {
              slot: logSlot,
              variant,
              format,
              reason: err.reason,
            });
            metricImageTransform("original", variant, format);
            return original;
          }),
        ),
      );
      response = new Response(served.bytes, {
        headers: imageResponseHeaders(served.contentType, visibility, lifetime),
      });
    } else {
      const streamed = yield* fetchAssetStream(key);
      metricImageTransform("original", variant, format);
      response = new Response(streamed.body, {
        headers: imageResponseHeaders(streamed.contentType, visibility, lifetime),
      });
    }
    if (etag) response.headers.set("ETag", etag);

    if (cache && cacheKey) {
      const storable = withCacheControl(response.clone(), STORABLE_CACHE_CONTROL);
      const put = Effect.tryPromise({
        try: () => cache.put(cacheKey, storable),
        catch: (cause) => cause,
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("image cache put failed", {
            slot: logSlot,
            variant,
            format,
            reason: cause instanceof Error ? cause.name : "unknown",
          }),
        ),
      );
      const waitUntil = getWaitUntil(request);
      if (waitUntil) {
        waitUntil(Effect.runPromise(put));
      } else {
        yield* put;
      }
    }

    return response;
  });
}
