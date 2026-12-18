import { DbLive, type Db } from "@osn/db/service";
import {
  checkArcKid,
  holdsArcKidKey,
  readArcKeyAsk,
  type ArcKidSecrets,
} from "@shared/crypto/arc-kid";
import {
  clientNetwork,
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { Effect, Layer } from "effect";
import { Elysia, t } from "elysia";

import { duration, now as clockNow, toEpochSeconds } from "../lib/clock";
import {
  OUTBOUND_KEY_LIFE,
  OutboundKeyReadError,
  publishedOutboundKeyById,
  publishedOutboundKeys,
  type PublishedArcKey,
} from "../lib/outbound-arc";
import { createOutboundKeyMemory, KEY_MEMORY_MAX } from "../lib/outbound-key-memory";
import { publicError } from "../lib/public-error";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import {
  metricArcJwksKeyLookup,
  metricArcJwksRefused,
  type ArcJwksLane,
  type ArcJwksRefusal,
} from "../metrics";
import { memoryLimiter, OSN_RATE_LIMITS } from "./auth/limiters";
import { errorResponse } from "./auth/response-schemas";

const arcJwkSet = t.Object({
  keys: t.Array(
    t.Object(
      {
        kty: t.Optional(t.String()),
        crv: t.Optional(t.String()),
        x: t.Optional(t.String()),
        y: t.Optional(t.String()),
        kid: t.String(),
        alg: t.Literal("ES256"),
        use: t.Literal("sig"),
      },
      { additionalProperties: true },
    ),
  ),
});

const keyAsk = t.Object({ kid: t.Optional(t.String({ minLength: 1, maxLength: 128 })) });

/**
 * The route's budgets (`OSN_RATE_LIMITS.arcJwksIp` and `arcJwksIpHour`): the
 * minute one, per address or app zone, first, so a flood is refused before it
 * reaches the hour one, which bounds the reads of the whole list. The minute
 * one also budgets, under keys of their own, the asks for one key osn-api
 * cannot verify, and a direct caller's asks.
 */
export interface ArcJwksRateLimiters {
  readonly minute: RateLimiterBackend;
  readonly hour: RateLimiterBackend;
}

const WORKER_SUBREQUEST_ADDRESS = "2a06:98c0:3600::103";

async function admittedBy(limiter: RateLimiterBackend, key: string): Promise<boolean> {
  try {
    return await limiter.check(key);
  } catch {
    return false;
  }
}

const HOUR_REFUSAL_MEMO = duration({ seconds: 60 });

const HOUR_REFUSAL_MEMO_MAX = 4_096;

const REFUSAL_LOG_INTERVAL = duration({ seconds: 60 });

const MEMORY_FULL_LOG_INTERVAL = duration({ seconds: 60 });

const ADDRESSES_HOUR_KEY = "addresses";

const MAX_ASK_LIFE = OUTBOUND_KEY_LIFE.add({ seconds: 300 });

const MAX_ASK_LIFE_SEC = MAX_ASK_LIFE.total("seconds");

const NO_KID_SECRETS: ArcKidSecrets = { kidSecret: undefined };

const SHARED_PLATFORM_ZONES: ReadonlySet<string> = new Set(["workers.dev", "pages.dev"]);

function appZone(
  headers: Record<string, string | undefined>,
  trustCloudflare: boolean,
  appHosts: readonly string[],
): string | null {
  if (!trustCloudflare) return null;
  const zone = headers["cf-worker"]?.trim().toLowerCase();
  if (!zone || !zone.includes(".") || SHARED_PLATFORM_ZONES.has(zone)) return null;
  const from = headers["cf-connecting-ip"];
  if (from !== undefined && from !== WORKER_SUBREQUEST_ADDRESS) return null;
  return appHosts.some((host) => host === zone || host.endsWith(`.${zone}`)) ? zone : null;
}

/**
 * `GET /.well-known/arc-jwks.json`: the public keys osn-api signs its ARC
 * calls to apps with (`lib/outbound-arc.ts`), never cached by the client.
 *
 * `?kid=<kid>` asks for the one key an app needs (`@shared/osn-auth-client/arc`).
 * An ask no osn-api could have minted a kid for is answered with no key and
 * no read. A kid whose MAC verifies under osn-api's kid secret is answered
 * from this isolate's memory, which reads the database at most once a minute
 * for it (`lib/outbound-key-memory.ts`); a key written a moment ago is read
 * on its first ask. An app's ask for a kid osn-api verifies spends no budget,
 * so while this isolate holds the secret value a key was minted under,
 * nothing a sender makes an app ask for can refuse the asks for it. A kid
 * osn-api cannot verify (a made-up one, or one minted under a secret value
 * this isolate does not hold, during a rotation) is answered from
 * memory when its key is held, and otherwise read under a minute budget of
 * its own per address or app zone, which the native binding counts in each
 * Cloudflare location; a key that read finds is held, an absence never. A
 * direct caller's asks also spend its address's minute budget. No ask calls
 * the coordination store.
 *
 * Without `kid` it serves the whole list, read fresh, at most
 * `PUBLISHED_OUTBOUND_KEYS_BOUND` keys, the newest: apps on the code before
 * key-by-id fetch it, and a person may read it. Each caller's address (an
 * IPv6 one by its /64) has a minute budget and every address shares one hour
 * budget; a configured app's fetch is budgeted under its zone instead, apart
 * from every other Worker, which share one address. An address that cannot
 * be resolved is refused, as at every per-IP limiter here.
 *
 * Each refusal is counted (`osn.arc.jwks.refused`, by lane and reason), and
 * the first in each minute per lane is logged. A refusal is 429 before any
 * key is read. A refused app fetches again 30 seconds later, so it recovers
 * once its window ends. An isolate remembers an hour refusal for a minute, a
 * failing store's included, so after the store recovers an app can wait up
 * to about 90 seconds.
 */
export function createArcJwksRoutes(
  dbLayer: Layer.Layer<Db> = DbLive,
  loggerLayer: Layer.Layer<never> = Layer.empty,
  runtime?: AppRuntime,
  limiters: ArcJwksRateLimiters = {
    minute: memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
    hour: memoryLimiter(OSN_RATE_LIMITS.arcJwksIpHour),
  },
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = {},
  appHosts: readonly string[] = [],
  kidSecrets: ArcKidSecrets = NO_KID_SECRETS,
) {
  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));
  const checksKids = holdsArcKidKey(kidSecrets);
  const memory = createOutboundKeyMemory();
  let memoryFullLoggedAt = Temporal.Instant.fromEpochMilliseconds(0);

  const hourRefused = new Map<string, Temporal.Instant>();

  const rememberHourRefusal = (key: string, now: Temporal.Instant): void => {
    for (const [held, until] of hourRefused) {
      if (Temporal.Instant.compare(until, now) <= 0) hourRefused.delete(held);
    }
    if (hourRefused.size >= HOUR_REFUSAL_MEMO_MAX) return;
    hourRefused.set(key, now.add(HOUR_REFUSAL_MEMO));
  };

  const refusal = async (minuteKey: string, hourKey: string): Promise<ArcJwksRefusal | null> => {
    const now = clockNow();
    const refusedUntil = hourRefused.get(hourKey);
    if (refusedUntil !== undefined && Temporal.Instant.compare(refusedUntil, now) > 0) {
      return (await admittedBy(limiters.minute, minuteKey)) ? "hour" : "minute";
    }
    if (!(await admittedBy(limiters.minute, minuteKey))) return "minute";
    if (!(await admittedBy(limiters.hour, hourKey))) {
      rememberHourRefusal(hourKey, now);
      return "hour";
    }
    return null;
  };

  const loggedAt = {
    app: Temporal.Instant.fromEpochMilliseconds(0),
    address: Temporal.Instant.fromEpochMilliseconds(0),
  } satisfies Record<ArcJwksLane, Temporal.Instant>;

  const refused = (lane: ArcJwksLane, reason: ArcJwksRefusal): void => {
    metricArcJwksRefused(lane, reason);
    const now = clockNow();
    if (Temporal.Instant.compare(now, loggedAt[lane].add(REFUSAL_LOG_INTERVAL)) < 0) return;
    loggedAt[lane] = now;
    void run(
      Effect.logWarning("osn.arc key list refused a caller over its budget", { lane, reason }),
    ).catch(() => undefined);
  };

  const memoryFull = (): void => {
    const now = clockNow();
    if (Temporal.Instant.compare(now, memoryFullLoggedAt.add(MEMORY_FULL_LOG_INTERVAL)) < 0) return;
    memoryFullLoggedAt = now;
    void run(
      Effect.logWarning("osn.arc key memory is full; answering without holding", {
        max: KEY_MEMORY_MAX,
      }),
    ).catch(() => undefined);
  };

  const keyById = async (
    ask: string,
    lane: ArcJwksLane,
    minuteKey: string | null,
    probeKey: string,
  ): Promise<PublishedArcKey | null | ArcJwksRefusal> => {
    if (minuteKey !== null && !(await admittedBy(limiters.minute, minuteKey))) return "minute";
    const now = toEpochSeconds(clockNow());
    const id = readArcKeyAsk(ask, now, MAX_ASK_LIFE_SEC);
    if (id === null) {
      metricArcJwksKeyLookup(lane, "refused");
      return null;
    }
    const read = () => run(publishedOutboundKeyById(id));
    if (checksKids && (await checkArcKid(ask, kidSecrets, now)) !== null) {
      const answer = await memory.answer(id, read, true);
      if (answer.full) memoryFull();
      metricArcJwksKeyLookup(lane, answer.read ? "read" : "memory");
      return answer.key;
    }
    const held = memory.held(id);
    if (held) {
      metricArcJwksKeyLookup(lane, "memory");
      return held.key;
    }
    if (!(await admittedBy(limiters.minute, probeKey))) return "probe";
    metricArcJwksKeyLookup(lane, "probe");
    const answer = await memory.answer(id, read, false);
    if (answer.full) memoryFull();
    return answer.key;
  };

  return new Elysia().get(
    "/.well-known/arc-jwks.json",
    {
      query: keyAsk,
      response: { 200: arcJwkSet, 429: errorResponse, 500: errorResponse },
      detail: { operationId: "getArcJwks" },
    },
    async ({ headers, set, server, request, query }) => {
      set.headers["cache-control"] = "no-store";
      const zone = appZone(headers, clientIpConfig.trustCloudflare === true, appHosts);
      const ip = getClientIp(headers, {
        ...clientIpConfig,
        socketIp: server?.requestIP?.(request)?.address ?? null,
      });
      const lane: ArcJwksLane = zone === null ? "address" : "app";
      const refuse = (reason: ArcJwksRefusal) => {
        refused(lane, reason);
        set.status = 429;
        return { error: "rate_limited" };
      };
      if (zone === null && isUnresolvedIp(ip)) return refuse("unresolved");
      const caller = zone === null ? clientNetwork(ip) : `zone:${zone}`;
      try {
        if (query.kid !== undefined) {
          const answer = await keyById(
            query.kid,
            lane,
            zone === null ? caller : null,
            `probe:${caller}`,
          );
          if (typeof answer === "string") return refuse(answer);
          return { keys: answer === null ? [] : [answer] };
        }
        const reason = await refusal(caller, zone === null ? ADDRESSES_HOUR_KEY : caller);
        if (reason !== null) return refuse(reason);
        return { keys: [...(await run(publishedOutboundKeys))] };
      } catch (e) {
        const { status, body } = publicError(e, loggerLayer);
        if (e instanceof OutboundKeyReadError) {
          set.status = 500;
          return { error: "internal_error" };
        }
        set.status = status;
        return body;
      }
    },
  );
}
