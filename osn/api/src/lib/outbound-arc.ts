import { arcOutboundKeys } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { exportKeyToJwk, generateArcKeyPair, getOrCreateArcToken } from "@shared/crypto";
import { arcKidMacSecret, mintArcKid, type ArcKidSecrets } from "@shared/crypto/arc-kid";
import { isMldsaAlgorithm, type MldsaAlgorithm } from "@shared/crypto/jwk";
import { commitBatch } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, count, desc, gt, gte, lt, sql } from "drizzle-orm";
import { Cause, Data, Effect } from "effect";

import { duration, now as clockNow, toEpochSeconds } from "./clock";

const OSN_ARC_ISSUER = "osn-api";

const KEY_TTL = duration({ hours: 4 });
const KEY_ROTATION_BUFFER = duration({ hours: 2 });

/** A key's life: no kid osn-api mints expires further ahead than this. */
export const OUTBOUND_KEY_LIFE = KEY_TTL;

const EXPIRED_KEY_GRACE = duration({ hours: 24 });

const BACKGROUND_RETRY = duration({ seconds: 60 });

const BACKGROUND_RETRY_MS = BACKGROUND_RETRY.total("milliseconds");

const FAILURE_REASON_MAX = 200;

/**
 * The most keys `GET /.well-known/arc-jwks.json` serves: the newest, so a key
 * written a moment ago is always among them. A key left out is refused by
 * every app that has not cached it, so the bound sits far above the set's
 * expected size, the read warns from half of it, and a call replaces its key
 * before it signs when the key has fallen out ({@link publishOutboundKey}).
 */
export const PUBLISHED_OUTBOUND_KEYS_BOUND = 1_000;

const SERVED_CHECK_REUSE = duration({ seconds: 30 });

const BOUND_WARNING_INTERVAL = duration({ seconds: 60 });

/**
 * What signing needs from the deployment: `OSN_ARC_KID_SECRET`, which keys
 * each kid's MAC. A deployed tier refuses to boot without one of at least 32
 * characters (`deletionAppsConfig`); on a local run it may be unset, or
 * shorter, and then keys no MAC (`@shared/crypto/arc-kid`).
 */
export type OutboundArcConfig = ArcKidSecrets;

const kidSecretTooShort = (config: OutboundArcConfig): boolean =>
  config.kidSecret !== undefined && arcKidMacSecret(config.kidSecret) === undefined;

/** Writing the key's public half failed; nothing may be signed with it yet. */
export class OutboundKeyPublishError extends Data.TaggedError("OutboundKeyPublishError")<{
  readonly cause: unknown;
}> {}

/** A signature was asked for with a key {@link publishOutboundKey} did not answer: a bug in the caller. */
export class OutboundKeyNotPublishedError extends Error {
  constructor() {
    super("osn-api's outbound ARC key is not published; publish it before signing");
    this.name = "OutboundKeyNotPublishedError";
  }
}

/**
 * A key whose public half is in the published set, as
 * {@link publishOutboundKey} answers it: the only thing
 * {@link arcAuthHeader} signs with.
 */
export interface PublishedOutboundKey {
  readonly keyId: string;
}

const signingKeys = new WeakMap<PublishedOutboundKey, CryptoKey>();

interface OutboundKey {
  readonly privateKey: CryptoKey;
  readonly publicKeyJwk: string;
  readonly keyId: string;
  readonly expiresAt: Temporal.Instant;
}

interface KeyState {
  readonly key: Promise<OutboundKey>;
  readonly expiresAt: Temporal.Instant;
  readonly rotateAtSec: number;
  publishing: Promise<PublishedOutboundKey> | null;
  servedAt: Temporal.Instant;
  checking: Promise<boolean> | null;
}

let state: KeyState | null = null;

let backgroundRetryAtMs = 0;

let boundWarnedAt = Temporal.Instant.fromEpochMilliseconds(0);

let resetGeneration = 0;

function mint(config: OutboundArcConfig, at: Temporal.Instant = clockNow()): KeyState {
  const expiresAt = at.add(KEY_TTL);
  const key = (async (): Promise<OutboundKey> => {
    const [pair, keyId] = await Promise.all([
      generateArcKeyPair(),
      mintArcKid(config, toEpochSeconds(expiresAt)),
    ]);
    const publicKeyJwk = await exportKeyToJwk(pair.publicKey);
    return { privateKey: pair.privateKey, publicKeyJwk, keyId, expiresAt };
  })();
  const minted: KeyState = {
    key,
    expiresAt,
    rotateAtSec: toEpochSeconds(expiresAt.subtract(KEY_ROTATION_BUFFER)),
    publishing: null,
    servedAt: Temporal.Instant.fromEpochMilliseconds(0),
    checking: null,
  };
  key.catch(() => {
    if (state === minted) state = null;
  });
  return minted;
}

function currentState(config: OutboundArcConfig, at: Temporal.Instant = clockNow()): KeyState {
  if (!state || toEpochSeconds(at) >= state.rotateAtSec) {
    state = mint(config, at);
  }
  return state;
}

async function writePublicHalf(
  db: DbService["db"],
  current: KeyState,
): Promise<PublishedOutboundKey> {
  const key = await current.key;
  const now = clockNow();
  await commitBatch(db, [
    db
      .delete(arcOutboundKeys)
      .where(lt(arcOutboundKeys.expiresAt, toEpochSeconds(now.subtract(EXPIRED_KEY_GRACE)))),
    db
      .insert(arcOutboundKeys)
      .values({
        keyId: key.keyId,
        publicKeyJwk: key.publicKeyJwk,
        createdAt: toEpochSeconds(now),
        expiresAt: toEpochSeconds(key.expiresAt),
      })
      .onConflictDoNothing({ target: arcOutboundKeys.keyId }),
  ]);
  const published: PublishedOutboundKey = { keyId: key.keyId };
  signingKeys.set(published, key.privateKey);
  return published;
}

const publishState = (
  config: OutboundArcConfig,
  current: KeyState,
): Effect.Effect<PublishedOutboundKey, OutboundKeyPublishError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    let publishing = current.publishing;
    const writesNow = publishing === null;
    if (publishing === null) {
      const write = writePublicHalf(db, current);
      write.catch(() => {
        if (current.publishing === write) current.publishing = null;
        if (state === current) state = null;
      });
      current.publishing = write;
      publishing = write;
    }
    if (writesNow && kidSecretTooShort(config)) {
      yield* Effect.logWarning(
        "osn.arc outbound key id carries no MAC under a secret too short to key one",
        { secret: "OSN_ARC_KID_SECRET" },
      );
    }
    const pending = publishing;
    return yield* Effect.tryPromise({
      try: () => pending,
      catch: (cause) => new OutboundKeyPublishError({ cause }),
    });
  }).pipe(Effect.withSpan("osn.arc.publish_outbound_key"));

const stillServed = (current: KeyState): Effect.Effect<boolean, OutboundKeyPublishError, Db> =>
  Effect.gen(function* () {
    if (Temporal.Instant.compare(clockNow(), current.servedAt.add(SERVED_CHECK_REUSE)) < 0) {
      return true;
    }
    const { db } = yield* Db;
    let checking = current.checking;
    if (checking === null) {
      const check = (async (): Promise<boolean> => {
        const own = (await current.key).keyId;
        const ranked = db
          .select({ one: sql`1` })
          .from(arcOutboundKeys)
          .where(gte(arcOutboundKeys.expiresAt, toEpochSeconds(current.expiresAt)))
          .limit(PUBLISHED_OUTBOUND_KEYS_BOUND + 1)
          .as("ranked");
        const [row] = await db
          .select({
            keys: count(),
            own: sql<number>`(select count(*) from ${arcOutboundKeys} where ${arcOutboundKeys.keyId} = ${own})`.mapWith(
              Number,
            ),
          })
          .from(ranked);
        const served = (row?.keys ?? 0) <= PUBLISHED_OUTBOUND_KEYS_BOUND && row?.own === 1;
        if (served) current.servedAt = clockNow();
        return served;
      })();
      const settle = (): void => {
        if (current.checking === check) current.checking = null;
      };
      check.then(settle, settle);
      current.checking = check;
      checking = check;
    }
    const pending = checking;
    return yield* Effect.tryPromise({
      try: () => pending,
      catch: (cause) => new OutboundKeyPublishError({ cause }),
    });
  });

class OutboundKeyNotServedError extends Error {
  constructor() {
    super("osn-api's outbound ARC key is not among the keys the published set serves");
    this.name = "OutboundKeyNotServedError";
  }
}

/**
 * Writes the current key's public half, once per key per isolate, and answers
 * that key: the caller signs with it. Callers that arrive while the write runs
 * wait on the same write, so concurrent first calls cost one batch. On
 * failure the key is dropped unwritten, and the next call mints and writes
 * another.
 *
 * The key answered is one the bounded read serves: when the current key has
 * fallen outside the newest {@link PUBLISHED_OUTBOUND_KEYS_BOUND}, or its row
 * was deleted, a new key is minted, written and answered instead; callers
 * that find it so together mint one. When even that one would not be served,
 * or the check cannot read the set, the call fails and signs nothing.
 */
export const publishOutboundKey = (
  config: OutboundArcConfig,
): Effect.Effect<PublishedOutboundKey, OutboundKeyPublishError, Db> =>
  Effect.gen(function* () {
    const current = currentState(config);
    const key = yield* publishState(config, current);
    if (yield* stillServed(current)) return key;
    if (state === current) {
      state = mint(config);
      yield* Effect.logWarning(
        "osn.arc outbound key is not in the published set; minting a new one",
        { bound: PUBLISHED_OUTBOUND_KEYS_BOUND },
      );
    }
    const replacing = currentState(config);
    const replacement = yield* publishState(config, replacing);
    if (yield* stillServed(replacing)) return replacement;
    return yield* Effect.fail(
      new OutboundKeyPublishError({ cause: new OutboundKeyNotServedError() }),
    );
  });

function failureReason(failure: unknown): string {
  let error: unknown = failure;
  for (let depth = 0; depth < 4; depth++) {
    const inner: unknown =
      error !== null && typeof error === "object"
        ? (error as { cause?: unknown }).cause
        : undefined;
    if (inner === undefined || inner === null) break;
    error = inner;
  }
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, FAILURE_REASON_MAX);
}

/**
 * What a request does for the isolate's key, after its answer: starts the
 * write of the current key when it has none written or being written, minting
 * one when none is held or the held one is due for replacement, and answers
 * that write for `ctx.waitUntil`. Answers `null` when nothing is due, and for
 * a minute after a background write or mint failed. The write never rejects:
 * a failure is logged, and the next outbound call still mints and writes a key
 * before it signs. `run` runs the effect on the app's runtime.
 */
export function publishOutboundKeyInBackground(
  config: OutboundArcConfig,
  run: (effect: Effect.Effect<void, never, Db>) => Promise<void>,
): Promise<void> | null {
  const at = clockNow();
  if (at.epochMilliseconds < backgroundRetryAtMs) return null;
  const current = currentState(config, at);
  if (current.publishing !== null) return null;
  const generation = resetGeneration;
  const pause = (): void => {
    if (generation === resetGeneration) {
      backgroundRetryAtMs = clockNow().epochMilliseconds + BACKGROUND_RETRY_MS;
    }
  };
  return run(
    publishState(config, current).pipe(
      Effect.asVoid,
      Effect.catchCause((cause) => {
        pause();
        return Effect.logWarning(
          "osn.arc outbound key publish failed; the next call to an app writes a new one",
          { reason: failureReason(Cause.squash(cause)) },
        );
      }),
    ),
  ).catch(pause);
}

/**
 * The `Authorization: ARC <token>` value for `audience` and `scope`, signed
 * with `key`. Throws {@link OutboundKeyNotPublishedError} for a key
 * {@link publishOutboundKey} did not answer: every app would refuse the token.
 */
export async function arcAuthHeader(
  key: PublishedOutboundKey,
  audience: string,
  scope: string,
): Promise<string> {
  const privateKey = signingKeys.get(key);
  if (!privateKey) throw new OutboundKeyNotPublishedError();
  const token = await getOrCreateArcToken(privateKey, {
    iss: OSN_ARC_ISSUER,
    aud: audience,
    scope,
    kid: key.keyId,
  });
  return `ARC ${token}`;
}

/** A downstream answered with a status outside 2xx. */
export class OutboundArcHttpError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`outbound ARC POST ${url} returned ${status}`);
    this.name = "OutboundArcHttpError";
  }
}

/** Where to send one ARC call, as whom, and how long to wait. */
export interface ArcCall {
  readonly audience: string;
  readonly scope: string;
  readonly timeoutMs?: number;
}

async function arcPost(
  key: PublishedOutboundKey,
  url: string,
  body: unknown,
  call: ArcCall,
): Promise<Response> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: await arcAuthHeader(key, call.audience, call.scope),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(call.timeoutMs ?? 10_000),
  });
  if (!res.ok) {
    void res.body?.cancel().catch(() => undefined);
    throw new OutboundArcHttpError(url, res.status);
  }
  return res;
}

/** A JSON value as an app answers it, before the caller decodes it. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<JsonValue>
  | { readonly [member: string]: JsonValue };

/**
 * POSTs JSON to an app with an ARC token signed by the key it has just
 * published, and answers the parsed body, not yet checked: the caller decodes it against
 * the contract. On Workers, Cloudflare traces the call as a `fetch` span in
 * the request's trace.
 */
export const arcPostJsonEffect = (
  url: string,
  body: unknown,
  call: ArcCall,
  config: OutboundArcConfig,
): Effect.Effect<JsonValue, Error | OutboundKeyPublishError, Db> =>
  publishOutboundKey(config).pipe(
    Effect.flatMap((key) =>
      Effect.tryPromise({
        try: async (): Promise<JsonValue> =>
          (await (await arcPost(key, url, body, call)).json()) as JsonValue,
        catch: (cause) =>
          cause instanceof Error ? cause : new Error(`outbound ARC POST ${url} failed`),
      }),
    ),
  );

/**
 * Like {@link arcPostJsonEffect} but answers the raw {@link Response}, so the
 * account export can pipe an app's NDJSON section through without buffering
 * it. Signs with `key`, which the caller has published. Throws on a non-2xx
 * status.
 */
export function arcFetchStream(
  key: PublishedOutboundKey,
  url: string,
  body: unknown,
  call: ArcCall,
): Promise<Response> {
  return arcPost(key, url, body, call);
}

/** Reading the published keys failed. */
export class OutboundKeyReadError extends Data.TaggedError("OutboundKeyReadError")<{
  readonly cause: unknown;
}> {}

/** One published key, as `GET /.well-known/arc-jwks.json?kid=` serves it: EC P-256 or RFC 9964 AKP. */
export type PublishedArcKey =
  | {
      readonly kty: "EC";
      readonly crv: "P-256";
      readonly x: string;
      readonly y: string;
      readonly kid: string;
      readonly alg: "ES256";
      readonly use: "sig";
    }
  | {
      readonly kty: "AKP";
      readonly pub: string;
      readonly kid: string;
      readonly alg: MldsaAlgorithm;
      readonly use: "sig";
    };

interface RawStoredJwk {
  readonly kty?: unknown;
  readonly crv?: unknown;
  readonly x?: unknown;
  readonly y?: unknown;
  readonly alg?: unknown;
  readonly pub?: unknown;
}

function publicMembers(stored: string, kid: string): PublishedArcKey | null {
  try {
    const parsed = JSON.parse(stored) as RawStoredJwk | null;
    if (typeof parsed !== "object" || parsed === null) return null;
    if (parsed.kty === "EC") {
      const { crv, x, y } = parsed;
      if (
        crv !== "P-256" ||
        typeof x !== "string" ||
        x.length === 0 ||
        typeof y !== "string" ||
        y.length === 0
      ) {
        return null;
      }
      return { kty: "EC", crv: "P-256", x, y, kid, alg: "ES256", use: "sig" };
    }
    if (parsed.kty === "AKP") {
      const { alg, pub } = parsed;
      if (!isMldsaAlgorithm(alg) || typeof pub !== "string" || pub.length === 0) {
        return null;
      }
      return { kty: "AKP", pub, kid, alg, use: "sig" };
    }
    return null;
  } catch {
    return null;
  }
}

const warnAboutBound = (live: number): Effect.Effect<void> => {
  const near = live >= PUBLISHED_OUTBOUND_KEYS_BOUND / 2;
  if (!near) return Effect.void;
  const at = clockNow();
  if (Temporal.Instant.compare(at, boundWarnedAt.add(BOUND_WARNING_INTERVAL)) < 0) {
    return Effect.void;
  }
  boundWarnedAt = at;
  return live > PUBLISHED_OUTBOUND_KEYS_BOUND
    ? Effect.logWarning(
        "osn.arc published outbound keys passed the read bound; the oldest are left out",
        { bound: PUBLISHED_OUTBOUND_KEYS_BOUND },
      )
    : Effect.logWarning("osn.arc published outbound keys are nearing the read bound", {
        bound: PUBLISHED_OUTBOUND_KEYS_BOUND,
        live,
      });
};

/**
 * The keys osn-api may still sign with, newest first, at most
 * {@link PUBLISHED_OUTBOUND_KEYS_BOUND}, read fresh: a key an isolate wrote a
 * moment ago must be in the very next answer, or the app asking for it would
 * refuse that kid for 30 seconds. One read down the expiry index.
 */
export const publishedOutboundKeys: Effect.Effect<
  ReadonlyArray<PublishedArcKey>,
  OutboundKeyReadError,
  Db
> = Effect.gen(function* () {
  const { db } = yield* Db;
  const rows = yield* Effect.tryPromise({
    try: () =>
      db
        .select({ keyId: arcOutboundKeys.keyId, publicKeyJwk: arcOutboundKeys.publicKeyJwk })
        .from(arcOutboundKeys)
        .where(gt(arcOutboundKeys.expiresAt, toEpochSeconds(clockNow())))
        .orderBy(desc(arcOutboundKeys.expiresAt))
        .limit(PUBLISHED_OUTBOUND_KEYS_BOUND + 1),
    catch: (cause) => new OutboundKeyReadError({ cause }),
  });
  yield* warnAboutBound(rows.length);
  return rows.slice(0, PUBLISHED_OUTBOUND_KEYS_BOUND).flatMap((row) => {
    const member = publicMembers(row.publicKeyJwk, row.keyId);
    return member ? [member] : [];
  });
}).pipe(Effect.withSpan("osn.arc.published_outbound_keys"));

/**
 * The published key whose kid is `id` or starts `<id>.`, where `id` is a
 * kid's `<uuid>.<expiry>`: one read down the primary key's index, the range
 * alone in its WHERE so no other index can serve it. A row whose expiry has
 * passed, or that holds no EC public key, is not answered.
 */
export const publishedOutboundKeyById = (
  id: string,
): Effect.Effect<PublishedArcKey | null, OutboundKeyReadError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            keyId: arcOutboundKeys.keyId,
            publicKeyJwk: arcOutboundKeys.publicKeyJwk,
            expiresAt: arcOutboundKeys.expiresAt,
          })
          .from(arcOutboundKeys)
          .where(and(gte(arcOutboundKeys.keyId, id), lt(arcOutboundKeys.keyId, `${id}/`)))
          .limit(2),
      catch: (cause) => new OutboundKeyReadError({ cause }),
    });
    const now = toEpochSeconds(clockNow());
    for (const row of rows) {
      if (row.expiresAt <= now) continue;
      if (row.keyId !== id && !row.keyId.startsWith(`${id}.`)) continue;
      const member = publicMembers(row.publicKeyJwk, row.keyId);
      if (member) return member;
    }
    return null;
  }).pipe(Effect.withSpan("osn.arc.published_outbound_key_by_id"));

/** Clears the isolate's key and the pauses, so each test starts as a fresh isolate does. */
export function _resetOutboundKeyForTests(): void {
  state = null;
  backgroundRetryAtMs = 0;
  boundWarnedAt = Temporal.Instant.fromEpochMilliseconds(0);
  resetGeneration++;
}
