/**
 * The mark that a wedding's remaining owners were told an account erasure took
 * the holder of their payout account (`registry-payout-holder-erased`), kept
 * in cire's deletion-record bucket (`DELETION_RECORDS`) beside the records.
 *
 * A D1 Time Travel restore puts the erased holder's owner seat back, so the
 * next erasure call takes it again and would tell the owners a second time.
 * The bucket is outside the database, so a restore leaves the marks: the
 * notice reads its mark first and sends nothing when it is there
 * (`lib/owner-notice-email.ts`).
 *
 * One mark per wedding and erased account, under
 * `owner-notices/payout-holder-erased/<SHA-256 of "<wedding>:<account>">.json`:
 * no id is in the key, so no listing and no trace of the R2 call names anyone.
 * The object holds the two ids, the time and a fixed kind; anything else is
 * refused before the bucket is asked. The bucket's lifecycle rule deletes it
 * 31 days after it is written, as it does a record. A mark stands for the
 * wedding's owners at the send it records and names none of them, so an owner
 * a restore seats again is not told by the call that follows.
 *
 * Workers-safe: no `node:*` import.
 */
import { Data, Effect, Schema } from "effect";

/** Where the marks live in the bucket; the records are under `records/`. */
export const OWNER_NOTICE_MARKER_PREFIX = "owner-notices/";

/** An id as the products mint them; the deletion records' own pattern. */
const Id = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/));

const OwnerNoticeMarkerSchema = Schema.Struct({
  v: Schema.Literal(1),
  kind: Schema.Literal("payout_holder_erased"),
  at: Schema.Number.check(
    Schema.isInt(),
    Schema.isBetween({ minimum: 0, maximum: 9_999_999_999_999 }),
  ),
  weddingId: Id,
  accountId: Id,
});
export type OwnerNoticeMarker = typeof OwnerNoticeMarkerSchema.Type;

/** What identifies a mark: the notice, the wedding and the erased account. */
export type OwnerNoticeMarkerId = Pick<OwnerNoticeMarker, "kind" | "weddingId" | "accountId">;

/**
 * The bucket failed or did not answer in time, no bucket is bound, or the mark
 * held a value that is not an id. Carries no key and no id.
 */
export class OwnerNoticeMarkerError extends Data.TaggedError("OwnerNoticeMarkerError")<{
  readonly reason: "failed" | "timeout" | "refused" | "no_bucket";
}> {}

export interface OwnerNoticeMarkerStore {
  /** Whether this wedding's owners were already told of this account's erasure. */
  readonly seen: (id: OwnerNoticeMarkerId) => Effect.Effect<boolean, OwnerNoticeMarkerError>;
  /** Records that they were. */
  readonly mark: (marker: OwnerNoticeMarker) => Effect.Effect<void, OwnerNoticeMarkerError>;
}

/** What the store needs of a bucket binding. */
export interface MarkerBucketLike {
  head(key: string): Promise<object | null>;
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

/** The ids, once each has passed its pattern. */
const validId = (id: OwnerNoticeMarkerId) =>
  Schema.decodeUnknownEffect(Id)(id.weddingId).pipe(
    Effect.andThen(Schema.decodeUnknownEffect(Id)(id.accountId)),
    Effect.mapError(refused),
    Effect.as(id),
  );

/** `owner-notices/payout-holder-erased/<hex digest>.json`. The ids never reach the key. */
const markerKey = (id: OwnerNoticeMarkerId): Effect.Effect<string, OwnerNoticeMarkerError> =>
  validId(id).pipe(
    Effect.andThen(() =>
      Effect.promise(() =>
        crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(`${id.weddingId}:${id.accountId}`),
        ),
      ),
    ),
    Effect.map((digest) => {
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      return `${OWNER_NOTICE_MARKER_PREFIX}${id.kind.replaceAll("_", "-")}/${hex}.json`;
    }),
  );

/**
 * The deletion-record bucket. A call that fails or does not answer in time is
 * an error; a put that lands after its timeout is left, since the email it
 * marks did go.
 */
export function r2OwnerNoticeMarkers(
  bucket: MarkerBucketLike,
  options: { readonly timeoutMs?: number } = {},
): OwnerNoticeMarkerStore {
  const timeoutMs = options.timeoutMs ?? OWNER_NOTICE_MARKER_TIMEOUT_MS;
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
    seen: (id) =>
      markerKey(id).pipe(
        Effect.andThen((key) => call(() => bucket.head(key))),
        Effect.map((object) => object !== null),
      ),
    mark: (marker) =>
      Effect.gen(function* () {
        const valid = yield* Schema.decodeUnknownEffect(OwnerNoticeMarkerSchema, {
          onExcessProperty: "error",
        })(marker).pipe(Effect.mapError(refused));
        const key = yield* markerKey(valid);
        yield* call(() =>
          bucket.put(key, JSON.stringify(valid), {
            httpMetadata: { contentType: "application/json" },
          }),
        );
      }),
  };
}

/** Marks kept in this process: the Bun dev server, which has no bucket, and tests. */
export function memoryOwnerNoticeMarkers(): OwnerNoticeMarkerStore & {
  /** Every mark held, in the order written. */
  readonly markers: () => OwnerNoticeMarker[];
} {
  const objects = new Map<string, string>();
  const store = r2OwnerNoticeMarkers({
    head: async (key) => (objects.has(key) ? {} : null),
    put: async (key, value) => {
      objects.set(key, value);
      return {};
    },
  });
  return {
    ...store,
    markers: () => [...objects.values()].map((body) => JSON.parse(body) as OwnerNoticeMarker),
  };
}

/**
 * No store given: every call fails, so a notice is sent unguarded and each
 * send logs the gap. A deployed Worker with no bucket bound never gets this
 * far, since its erasure is refused when its record cannot be written.
 */
export function missingOwnerNoticeMarkers(): OwnerNoticeMarkerStore {
  const none = Effect.fail(new OwnerNoticeMarkerError({ reason: "no_bucket" }));
  return { seen: () => none, mark: () => none };
}
