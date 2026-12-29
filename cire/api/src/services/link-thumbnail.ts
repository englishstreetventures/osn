import { linkThumbTransforms } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, gt, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { utcDay } from "../lib/calendar-day";
import { getWaitUntil } from "../lib/execution-ctx";
import { metricRegistryLinkThumb } from "../metrics";
import type { RegistryLinkThumbResult } from "../metrics";
import { detectImageType, MAX_IMAGE_BYTES } from "./invite-assets";
import { buildTransformCacheKey, transformAsset } from "./invite-image-transform";
import type { ImagesBindingLike, OutputFormat } from "./invite-image-transform";
import {
  createDohResolver,
  createUrlGuard,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_TIMEOUT_MS,
  guardedFetch,
  readCappedBytes,
} from "./link-preview";
import type { BlockReason, LinkPreviewOptions } from "./link-preview";

class LinkThumbBlocked extends Data.TaggedError("LinkThumbBlocked")<{
  readonly reason: BlockReason;
}> {}

class LinkThumbFetchFailed extends Data.TaggedError("LinkThumbFetchFailed")<{
  readonly reason: "network" | "timeout" | "status" | "too_many_redirects";
}> {}

class LinkThumbUnsupportedType extends Data.TaggedError("LinkThumbUnsupportedType")<{
  readonly declared?: string;
}> {}

class LinkThumbTooLarge extends Data.TaggedError("LinkThumbTooLarge")<{
  readonly limit: number;
}> {}

class LinkThumbTransformFailed extends Data.TaggedError("LinkThumbTransformFailed") {}

class LinkThumbUnavailable extends Data.TaggedError("LinkThumbUnavailable") {}

class LinkThumbBudgetSpent extends Data.TaggedError("LinkThumbBudgetSpent") {}

class LinkThumbTransformPaused extends Data.TaggedError("LinkThumbTransformPaused") {}

/**
 * Transforms the picker may spend in one calendar month (UTC), across every
 * wedding: half of the 5,000 unique transformations the Images Free plan gives
 * the account, so the invite images guests load keep the other half.
 */
export const MONTHLY_THUMB_TRANSFORMS = 2_500;

type LinkThumbError =
  | LinkThumbBlocked
  | LinkThumbFetchFailed
  | LinkThumbUnsupportedType
  | LinkThumbTooLarge
  | LinkThumbTransformFailed
  | LinkThumbUnavailable
  | LinkThumbBudgetSpent
  | LinkThumbTransformPaused;

/**
 * What the breaker says about one request: transform as normal, go as the one
 * trial after a pause, or skip the fetch and the transform.
 */
type TransformAdmission = "go" | "trial" | "paused";

export interface TransformBreaker {
  admit(): TransformAdmission;
  /** The transform failed for a reason that is not the input's fault. */
  failed(): void;
  succeeded(): void;
  /** A trial ended before reaching the transform, so it says nothing about Images. */
  release(): void;
}

interface TransformBreakerOptions {
  /** Failures inside {@link TransformBreakerOptions.windowMs} that start a pause. */
  readonly threshold?: number;
  readonly windowMs?: number;
  readonly pauseMs?: number;
  readonly now?: () => number;
}

/**
 * Stops spending fetches on thumbnails the Images binding cannot produce — a
 * spent account quota or an outage. Three failed transforms inside 60 seconds
 * pause transforms for 60 seconds: a request answers 502 before the budget read
 * and the fetch. When the pause ends, ONE request goes through as a trial while
 * the rest stay paused; its failure starts another pause, its success clears
 * the count. A trial that has not settled after a pause's length is treated as
 * lost, so a dropped request cannot hold the route shut.
 *
 * One breaker covers one caller (see {@link createTransformBreakers}), so a
 * caller whose inputs keep failing pauses only their own thumbnails.
 */
export function createTransformBreaker(options: TransformBreakerOptions = {}): TransformBreaker {
  const {
    threshold = 3,
    windowMs = 60_000,
    pauseMs = 60_000,
    now = () => Temporal.Now.instant().epochMilliseconds,
  } = options;
  let streak = 0;
  let streakStart = 0;
  let pausedUntil = 0;
  let tripped = false;
  let trialSince: number | null = null;

  return {
    admit() {
      if (!tripped) return "go";
      const t = now();
      if (t < pausedUntil) return "paused";
      if (trialSince !== null && t - trialSince < pauseMs) return "paused";
      trialSince = t;
      return "trial";
    },
    failed() {
      const t = now();
      trialSince = null;
      if (tripped) {
        pausedUntil = t + pauseMs;
        return;
      }
      if (streak === 0 || t - streakStart > windowMs) {
        streak = 1;
        streakStart = t;
      } else {
        streak += 1;
      }
      if (streak >= threshold) {
        tripped = true;
        pausedUntil = t + pauseMs;
      }
    },
    succeeded() {
      streak = 0;
      tripped = false;
      pausedUntil = 0;
      trialSince = null;
    },
    release() {
      trialSince = null;
    },
  };
}

/**
 * One {@link createTransformBreaker} per caller, so failures one organiser's
 * inputs cause never pause another organiser's thumbnails. The route keys it on
 * `osnProfileId`. The state lives in one isolate (the route factory builds one
 * set per app, and the app is built once per isolate), so each isolate learns
 * of an outage on its own, and the first pause can take as many failures as
 * were in flight. At most `maxCallers` are kept; the least recently used goes
 * first, which forgets that caller's count.
 */
export interface TransformBreakers {
  forCaller(key: string): TransformBreaker;
}

export function createTransformBreakers(
  options: TransformBreakerOptions & { readonly maxCallers?: number } = {},
): TransformBreakers {
  const { maxCallers = 1_000, ...breakerOptions } = options;
  const breakers = new Map<string, TransformBreaker>();
  return {
    forCaller(key) {
      const existing = breakers.get(key);
      if (existing) {
        breakers.delete(key);
        breakers.set(key, existing);
        return existing;
      }
      if (breakers.size >= maxCallers) {
        const oldest = breakers.keys().next();
        if (!oldest.done) breakers.delete(oldest.value);
      }
      const created = createTransformBreaker(breakerOptions);
      breakers.set(key, created);
      return created;
    },
  };
}

function isInputRejection(cause: unknown): boolean {
  return typeof cause === "object" && cause !== null && "code" in cause && cause.code === 9412;
}

function thumbHeaders(contentType: string) {
  return {
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Content-Disposition": "inline",
    "Cache-Control": "private, no-store",
    Vary: "Accept, Origin",
  };
}

const STORED_CACHE_CONTROL = "public, max-age=2592000";

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function resultOf(error: LinkThumbError): RegistryLinkThumbResult {
  switch (error._tag) {
    case "LinkThumbBlocked":
      return "blocked";
    case "LinkThumbFetchFailed":
      return "fetch_failed";
    case "LinkThumbUnsupportedType":
      return "unsupported_type";
    case "LinkThumbTooLarge":
      return "too_large";
    case "LinkThumbTransformFailed":
      return "transform_failed";
    case "LinkThumbUnavailable":
      return "unavailable";
    case "LinkThumbBudgetSpent":
      return "budget_spent";
    case "LinkThumbTransformPaused":
      return "transform_paused";
  }
}

function logFailure(error: LinkThumbError): Effect.Effect<void> {
  switch (error._tag) {
    case "LinkThumbBlocked":
      return error.reason === "private_address"
        ? Effect.logError("link thumbnail refused a non-public destination").pipe(
            Effect.annotateLogs({ reason: error.reason }),
          )
        : Effect.logWarning("link thumbnail refused a url").pipe(
            Effect.annotateLogs({ reason: error.reason }),
          );
    case "LinkThumbFetchFailed":
      return Effect.logWarning("link thumbnail fetch failed").pipe(
        Effect.annotateLogs({ reason: error.reason }),
      );
    case "LinkThumbUnsupportedType":
      return Effect.logWarning("link thumbnail rejected — bytes are not an allowed image").pipe(
        Effect.annotateLogs({ declared: (error.declared ?? "none").slice(0, 64) }),
      );
    case "LinkThumbTooLarge":
      return Effect.logWarning("link thumbnail rejected — over the byte cap").pipe(
        Effect.annotateLogs({ limit: error.limit }),
      );
    case "LinkThumbTransformFailed":
      return Effect.logWarning("link thumbnail transform failed");
    case "LinkThumbUnavailable":
      return Effect.logError("link thumbnail refused: no Images binding in a deployed tier");
    case "LinkThumbBudgetSpent":
      return Effect.logWarning("link thumbnail refused: this month's transform budget is spent");
    case "LinkThumbTransformPaused":
      return Effect.logWarning("link thumbnail skipped: recent transforms failed");
  }
}

function currentPeriod(): string {
  return utcDay(Temporal.Now.instant()).slice(0, 7);
}

function budgetLeft(cap: number): Effect.Effect<boolean, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const row = yield* dbQuery(() =>
      db
        .select({ used: linkThumbTransforms.used })
        .from(linkThumbTransforms)
        .where(eq(linkThumbTransforms.period, currentPeriod()))
        .get(),
    );
    return (row?.used ?? 0) < cap;
  });
}

function chargeTransform(cap: number): Effect.Effect<string | null, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const period = currentPeriod();
    const rows = yield* dbQuery(() =>
      db
        .insert(linkThumbTransforms)
        .values({ period, used: 1 })
        .onConflictDoUpdate({
          target: linkThumbTransforms.period,
          set: { used: sql`${linkThumbTransforms.used} + 1` },
          setWhere: sql`${linkThumbTransforms.used} < ${cap}`,
        })
        .returning({ used: linkThumbTransforms.used })
        .all(),
    );
    return rows.length > 0 ? period : null;
  });
}

function refundTransform(period: string): Effect.Effect<void, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    yield* dbQuery(() =>
      db
        .update(linkThumbTransforms)
        .set({ used: sql`${linkThumbTransforms.used} - 1` })
        .where(and(eq(linkThumbTransforms.period, period), gt(linkThumbTransforms.used, 0)))
        .run(),
    );
  });
}

export interface LinkThumbnailArgs {
  /** The inbound request — read for `waitUntil` only. */
  readonly request: Request;
  readonly rawUrl: string;
  readonly format: OutputFormat;
  readonly images?: ImagesBindingLike;
  /** Refuse rather than serve unencoded bytes when `images` is absent. */
  readonly requireTransform: boolean;
  /** Test seam: fetch + DNS. `maxBytes` is ignored — see the module comment. */
  readonly options?: LinkPreviewOptions;
  /** Test seam: the monthly budget. Defaults to {@link MONTHLY_THUMB_TRANSFORMS}. */
  readonly monthlyTransforms?: number;
  /** Pauses transforms after repeated failures. Absent ⇒ every request is attempted. */
  readonly breaker?: TransformBreaker;
}

function thumbnail(args: LinkThumbnailArgs): Effect.Effect<Response, LinkThumbError, DbService> {
  const {
    request,
    rawUrl,
    format,
    images,
    requireTransform,
    options = {},
    monthlyTransforms = MONTHLY_THUMB_TRANSFORMS,
    breaker,
  } = args;
  const {
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = fetch,
    resolveHost = createDohResolver(fetchImpl),
  } = options;
  let unsettledTrial = false;

  return Effect.gen(function* () {
    if (!images && requireTransform) return yield* Effect.fail(new LinkThumbUnavailable());

    const cache =
      images && typeof caches !== "undefined" && caches.default ? caches.default : undefined;
    const cacheKey = cache
      ? buildTransformCacheKey({
          slug: "link-thumb",
          slot: yield* Effect.promise(() => sha256Hex(rawUrl)),
          variant: "thumb",
          format,
        })
      : undefined;
    if (cache && cacheKey) {
      const hit = yield* Effect.promise(() => cache.match(cacheKey));
      if (hit) {
        metricRegistryLinkThumb("cache_hit");
        const headers = thumbHeaders(hit.headers.get("Content-Type") ?? format);
        return new Response(hit.body, { status: 200, headers });
      }
    }

    const admission = images && breaker ? breaker.admit() : "go";
    if (admission === "paused") return yield* Effect.fail(new LinkThumbTransformPaused());
    unsettledTrial = admission === "trial";

    if (images && !(yield* budgetLeft(monthlyTransforms))) {
      return yield* Effect.fail(new LinkThumbBudgetSpent());
    }

    const signal = AbortSignal.timeout(timeoutMs);
    const guard = createUrlGuard(resolveHost, signal);
    const fetched = yield* Effect.promise(() =>
      guardedFetch({
        url: rawUrl,
        guard,
        fetchImpl,
        maxRedirects,
        signal,
        accept: "image/*",
        userAgent: "cire-link-thumb/1.0",
      }),
    );
    if (!fetched.ok) {
      const failure = fetched.failure;
      return yield* Effect.fail(
        failure.kind === "blocked"
          ? new LinkThumbBlocked({ reason: failure.reason })
          : new LinkThumbFetchFailed({ reason: failure.reason }),
      );
    }

    const declared = fetched.response.headers.get("content-type") ?? undefined;
    const read = yield* Effect.promise(() =>
      readCappedBytes(fetched.response, MAX_IMAGE_BYTES).then(
        (r) => ({ ok: true as const, r }),
        () => ({ ok: false as const, r: undefined }),
      ),
    );
    if (!read.ok) {
      return yield* Effect.fail(
        new LinkThumbFetchFailed({ reason: signal.aborted ? "timeout" : "network" }),
      );
    }
    if (!read.r.ok) return yield* Effect.fail(new LinkThumbTooLarge({ limit: MAX_IMAGE_BYTES }));

    const bytes = read.r.bytes.buffer as ArrayBuffer;
    const contentType = detectImageType(bytes);
    if (contentType === null) {
      return yield* Effect.fail(new LinkThumbUnsupportedType({ declared }));
    }

    if (!images) {
      metricRegistryLinkThumb("original");
      return new Response(bytes, { status: 200, headers: thumbHeaders(contentType) });
    }

    const charged = yield* chargeTransform(monthlyTransforms);
    if (charged === null) return yield* Effect.fail(new LinkThumbBudgetSpent());
    const trial = unsettledTrial;
    unsettledTrial = false;
    const out = yield* transformAsset(images, { bytes, contentType }, "thumb", format).pipe(
      Effect.tapError((error) => {
        if (isInputRejection(error.cause)) {
          return Effect.sync(() => {
            if (trial) breaker?.release();
          });
        }
        return Effect.sync(() => breaker?.failed()).pipe(Effect.andThen(refundTransform(charged)));
      }),
      Effect.mapError(() => new LinkThumbTransformFailed()),
    );
    breaker?.succeeded();
    metricRegistryLinkThumb("ok");
    const response = new Response(out.bytes, {
      status: 200,
      headers: thumbHeaders(out.contentType),
    });

    if (cache && cacheKey) {
      const stored = new Response(out.bytes.slice(0), {
        headers: { "Content-Type": out.contentType, "Cache-Control": STORED_CACHE_CONTROL },
      });
      const put = Effect.tryPromise({
        try: () => cache.put(cacheKey, stored),
        catch: (cause) => cause,
      }).pipe(Effect.catch(() => Effect.logWarning("link thumbnail cache put failed")));
      const waitUntil = getWaitUntil(request);
      if (waitUntil) waitUntil(Effect.runPromise(put));
      else yield* put;
    }
    return response;
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        if (unsettledTrial) breaker?.release();
      }),
    ),
    Effect.tapError((error) =>
      logFailure(error).pipe(
        Effect.andThen(Effect.sync(() => metricRegistryLinkThumb(resultOf(error)))),
      ),
    ),
    Effect.withSpan("cire.registry.link_thumb"),
  );
}

export const linkThumbnailService = { thumbnail };
