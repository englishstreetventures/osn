import { Data, Effect, Schema } from "effect";

/** Where the marks live in the bucket; the records are under `records/`. */
export const OWNER_NOTICE_MARKER_PREFIX = "owner-notices/";

/** The shortest `CIRE_OWNER_NOTICE_MARK_SECRET` the store takes. */
export const MIN_MARK_SECRET_LENGTH = 32;

/**
 * The key the Bun dev server and the tests digest under. Never a deployed
 * tier's: those hold `CIRE_OWNER_NOTICE_MARK_SECRET`, which the stacks require.
 */
export const LOCAL_OWNER_NOTICE_MARK_SECRET = "local-owner-notice-mark-secret-not-for-deploy";

const Id = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/));
const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

const MAX_TOLD = 500;

const OwnerNoticeMarkerSchema = Schema.Struct({
  v: Schema.Literal(1),
  kind: Schema.Literal("payout_holder_erased"),
  at: Schema.Number.check(
    Schema.isInt(),
    Schema.isBetween({ minimum: 0, maximum: 9_999_999_999_999 }),
  ),
  weddingId: Id,
  accountId: Id,
  told: Schema.Array(Digest).check(Schema.isMaxLength(MAX_TOLD)),
});
export type OwnerNoticeMarker = typeof OwnerNoticeMarkerSchema.Type;

const decodeMarker = Schema.decodeUnknownEffect(OwnerNoticeMarkerSchema, {
  onExcessProperty: "error",
});

/** What identifies a mark: the notice, the wedding and the erased account. */
export type OwnerNoticeMarkerId = Pick<OwnerNoticeMarker, "kind" | "weddingId" | "accountId">;

/**
 * The bucket failed or did not answer in time, no bucket is bound, no key is
 * held, the mark held a value that is not an id or a digest, or the stored
 * body is not a mark. Carries no key and no id.
 */
export class OwnerNoticeMarkerError extends Data.TaggedError("OwnerNoticeMarkerError")<{
  readonly reason: "failed" | "timeout" | "refused" | "unreadable" | "no_bucket" | "no_key";
}> {}

export interface OwnerNoticeMarkerStore {
  /** This wedding's mark for this account's erasure, or null when none is kept. */
  readonly read: (
    id: OwnerNoticeMarkerId,
  ) => Effect.Effect<OwnerNoticeMarker | null, OwnerNoticeMarkerError>;
  /** Writes the mark whole, over any kept before. */
  readonly mark: (marker: OwnerNoticeMarker) => Effect.Effect<void, OwnerNoticeMarkerError>;
  /** The digest a mark keeps for an owner of this wedding: HMAC-SHA-256 hex of `<wedding>:<profile>`. */
  readonly digest: (
    weddingId: string,
    osnProfileId: string,
  ) => Effect.Effect<string, OwnerNoticeMarkerError>;
}

/** What the store needs of a bucket binding. */
export interface MarkerBucketLike {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(
    key: string,
    value: string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<object | null>;
}

/**
 * How long one R2 call may take. The read comes before the email, inside the
 * 30 seconds `waitUntil` allows after the response, beside osn-api's address
 * lookup and the send.
 */
export const OWNER_NOTICE_MARKER_TIMEOUT_MS = 2_000;

const refused = () => new OwnerNoticeMarkerError({ reason: "refused" });

const toHex = (bytes: Uint8Array): string =>
  [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

const sha256Hex = (text: string): Effect.Effect<string> =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).pipe(
    Effect.map((digest) => toHex(new Uint8Array(digest))),
  );

const validId = (id: OwnerNoticeMarkerId) =>
  Schema.decodeUnknownEffect(Id)(id.weddingId).pipe(
    Effect.andThen(Schema.decodeUnknownEffect(Id)(id.accountId)),
    Effect.mapError(refused),
    Effect.as(id),
  );

const markerKey = (id: OwnerNoticeMarkerId): Effect.Effect<string, OwnerNoticeMarkerError> =>
  validId(id).pipe(
    Effect.andThen(() => sha256Hex(`${id.weddingId}:${id.accountId}`)),
    Effect.map((hex) => `${OWNER_NOTICE_MARKER_PREFIX}${id.kind.replaceAll("_", "-")}/${hex}.json`),
  );

const refusing = (reason: "no_bucket" | "no_key"): OwnerNoticeMarkerStore => {
  const none = Effect.fail(new OwnerNoticeMarkerError({ reason }));
  return { read: () => none, mark: () => none, digest: () => none };
};

/**
 * The deletion-record bucket, digesting under `key`
 * (`CIRE_OWNER_NOTICE_MARK_SECRET`). A call that fails or does not answer in
 * time is an error; a put that lands after its timeout is left, since the
 * email it marks did go. With no key, or one under
 * {@link MIN_MARK_SECRET_LENGTH} characters, nothing is read or written.
 */
export function r2OwnerNoticeMarkers(
  bucket: MarkerBucketLike,
  options: { readonly key: string | undefined; readonly timeoutMs?: number },
): OwnerNoticeMarkerStore {
  const secret = options.key;
  if (secret === undefined || secret.length < MIN_MARK_SECRET_LENGTH) return refusing("no_key");
  const timeoutMs = options.timeoutMs ?? OWNER_NOTICE_MARKER_TIMEOUT_MS;
  let hmacKey: Promise<CryptoKey> | undefined;
  const keyOnce = () =>
    (hmacKey ??= crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    ));
  const call = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: () => new OwnerNoticeMarkerError({ reason: "failed" }),
    }).pipe(
      Effect.timeoutOrElse({
        duration: timeoutMs,
        orElse: () => Effect.fail(new OwnerNoticeMarkerError({ reason: "timeout" })),
      }),
    );
  return {
    read: (id) =>
      Effect.gen(function* () {
        const key = yield* markerKey(id);
        const body = yield* call(async () => {
          const object = await bucket.get(key);
          return object === null ? null : object.text();
        });
        if (body === null) return null;
        return yield* Effect.try(() => JSON.parse(body) as unknown).pipe(
          Effect.andThen(decodeMarker),
          Effect.mapError(() => new OwnerNoticeMarkerError({ reason: "unreadable" })),
        );
      }),
    mark: (marker) =>
      Effect.gen(function* () {
        const valid = yield* decodeMarker(marker).pipe(Effect.mapError(refused));
        const key = yield* markerKey(valid);
        yield* call(() =>
          bucket.put(key, JSON.stringify(valid), {
            httpMetadata: { contentType: "application/json" },
          }),
        );
      }),
    digest: (weddingId, osnProfileId) =>
      Effect.promise(async () =>
        toHex(
          new Uint8Array(
            await crypto.subtle.sign(
              "HMAC",
              await keyOnce(),
              new TextEncoder().encode(`${weddingId}:${osnProfileId}`),
            ),
          ),
        ),
      ),
  };
}

/**
 * Marks kept in this process, digested under `key`: the Bun dev server, which
 * has no bucket, and tests.
 */
export function memoryOwnerNoticeMarkers(
  key: string = LOCAL_OWNER_NOTICE_MARK_SECRET,
): OwnerNoticeMarkerStore & {
  /** Every mark held, in the order first written. */
  readonly markers: () => OwnerNoticeMarker[];
} {
  const objects = new Map<string, string>();
  const store = r2OwnerNoticeMarkers(
    {
      get: async (objectKey) => {
        const body = objects.get(objectKey);
        return body === undefined ? null : { text: async () => body };
      },
      put: async (objectKey, value) => {
        objects.set(objectKey, value);
        return {};
      },
    },
    { key },
  );
  return {
    ...store,
    markers: () => [...objects.values()].map((body) => JSON.parse(body) as OwnerNoticeMarker),
  };
}

/**
 * `CIRE_OWNER_NOTICE_MARK_SECRET` as a Worker may use it. The fixed local key is
 * in this source for all to read, so to a Worker it is no key at all.
 */
export const workerMarkSecret = (key: string | undefined): string | undefined =>
  key === LOCAL_OWNER_NOTICE_MARK_SECRET ? undefined : key;

/**
 * The Worker's store: the deletion-record bucket keyed with
 * {@link workerMarkSecret}, or, with no bucket bound, one that fails every call.
 */
export function ownerNoticeMarkersFor(
  bucket: MarkerBucketLike | undefined,
  key: string | undefined,
): OwnerNoticeMarkerStore {
  if (!bucket) return missingOwnerNoticeMarkers();
  return r2OwnerNoticeMarkers(bucket, {
    key: workerMarkSecret(key),
  });
}

/**
 * No store given: every call fails, so a notice is sent unguarded and each
 * send logs the gap. A deployed Worker with no bucket bound never gets this
 * far, since its erasure is refused when its record cannot be written.
 */
export function missingOwnerNoticeMarkers(): OwnerNoticeMarkerStore {
  return refusing("no_bucket");
}
