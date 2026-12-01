/**
 * The mark that a wedding's remaining owners were told an account erasure took
 * the holder of their payout account (`registry-payout-holder-erased`), kept
 * in cire's deletion-record bucket (`DELETION_RECORDS`) beside the records.
 *
 * A D1 Time Travel restore puts the erased holder's owner seat back, so the
 * next erasure call takes it again and would tell the owners a second time.
 * The bucket is outside the database, so a restore leaves the marks: the
 * notice reads its mark first and mails only the owners it does not hold
 * (`lib/owner-notice-email.ts`).
 *
 * One mark per wedding and erased account, under
 * `owner-notices/payout-holder-erased/<SHA-256 of "<wedding>:<account>">.json`:
 * no id is in the key, so no listing and no trace of the R2 call names anyone.
 * The object holds the two ids, the time, a fixed kind, a random salt made at
 * its first write, and, for each owner a copy went to, the SHA-256 of
 * `<salt>:<profile id>`; anything else is refused before the bucket is asked.
 * The salt is the mark's own, so one owner's digest differs from mark to mark
 * and no table of digests serves two marks. The salt is not a secret, so the
 * digests are pseudonymous: the bucket must be held as close as cire's
 * database, whose `wedding_hosts` lists every owner. The bucket's lifecycle
 * rule deletes a mark 31 days after its last write, as it does a record.
 *
 * Workers-safe: no `node:*` import.
 */
import { Data, Effect, Schema } from "effect";

/** Where the marks live in the bucket; the records are under `records/`. */
export const OWNER_NOTICE_MARKER_PREFIX = "owner-notices/";

/** An id as the products mint them; the deletion records' own pattern. */
const Id = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/));
const Hex = (length: number) =>
  Schema.String.check(Schema.isPattern(new RegExp(`^[0-9a-f]{${length}}$`)));

/**
 * Owners one mark can hold. `told` gathers every owner reached across the
 * calls of the mark's life, and each write starts its 31 days again; a wedding
 * holds at most 50 hosts at a time (`MAX_HOSTS_PER_WEDDING`), so this is ten
 * full turnovers. A write past it is refused and logged, which costs at most
 * one more copy each after a restore.
 */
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
  /** 16 random bytes, hex, made at the mark's first write and kept. */
  salt: Hex(32),
  /** SHA-256 hex of `<salt>:<profile id>`, one per owner a copy went to, sorted. */
  told: Schema.Array(Hex(64)).check(Schema.isMaxLength(MAX_TOLD)),
});
export type OwnerNoticeMarker = typeof OwnerNoticeMarkerSchema.Type;

const decodeMarker = Schema.decodeUnknownEffect(OwnerNoticeMarkerSchema, {
  onExcessProperty: "error",
});

/** What identifies a mark: the notice, the wedding and the erased account. */
export type OwnerNoticeMarkerId = Pick<OwnerNoticeMarker, "kind" | "weddingId" | "accountId">;

/**
 * The bucket failed or did not answer in time, no bucket is bound, the mark
 * held a value that is not an id or a digest, or the stored body is not a
 * mark. Carries no key and no id.
 */
export class OwnerNoticeMarkerError extends Data.TaggedError("OwnerNoticeMarkerError")<{
  readonly reason: "failed" | "timeout" | "refused" | "unreadable" | "no_bucket";
}> {}

export interface OwnerNoticeMarkerStore {
  /** This wedding's mark for this account's erasure, or null when none is kept. */
  readonly read: (
    id: OwnerNoticeMarkerId,
  ) => Effect.Effect<OwnerNoticeMarker | null, OwnerNoticeMarkerError>;
  /** Writes the mark whole, over any kept before. */
  readonly mark: (marker: OwnerNoticeMarker) => Effect.Effect<void, OwnerNoticeMarkerError>;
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

/** A fresh salt for a mark's first write: 16 random bytes, hex. */
export const newMarkerSalt = (): string => toHex(crypto.getRandomValues(new Uint8Array(16)));

/** The digest a mark keeps for an owner told: SHA-256 hex of `<salt>:<profile id>`. */
export const ownerDigest = (salt: string, osnProfileId: string): Effect.Effect<string> =>
  sha256Hex(`${salt}:${osnProfileId}`);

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
    Effect.andThen(() => sha256Hex(`${id.weddingId}:${id.accountId}`)),
    Effect.map((hex) => `${OWNER_NOTICE_MARKER_PREFIX}${id.kind.replaceAll("_", "-")}/${hex}.json`),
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
  };
}

/** Marks kept in this process: the Bun dev server, which has no bucket, and tests. */
export function memoryOwnerNoticeMarkers(): OwnerNoticeMarkerStore & {
  /** Every mark held, in the order first written. */
  readonly markers: () => OwnerNoticeMarker[];
} {
  const objects = new Map<string, string>();
  const store = r2OwnerNoticeMarkers({
    get: async (key) => {
      const body = objects.get(key);
      return body === undefined ? null : { text: async () => body };
    },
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
  return { read: () => none, mark: () => none };
}
