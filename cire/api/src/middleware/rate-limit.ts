import { clientNetwork, type RateLimiterBackend } from "@shared/rate-limit";
import { type Context, Elysia } from "elysia";

import { getClientIp, isUnresolvedIp } from "../lib/client-ip";
import { readOsnProfileId } from "./upstream-context";

/**
 * Thrown by a limiter that has no counter to consult: a deployed tier whose
 * native binding is missing (`lib/registry-limiters.ts`). {@link limitByUser}
 * and {@link limitByAddress} answer it with 503, never with the request let
 * through.
 */
export class RateLimiterUnbound extends Error {
  constructor(readonly binding: string) {
    super(`${binding} binding missing`);
    this.name = "RateLimiterUnbound";
  }
}

/** The `error` a route answers with its 503 where its limiter has no counter to consult. */
export const RATE_LIMITER_UNAVAILABLE = "rate_limiter_unavailable";

/**
 * Elysia plugin enforcing per-IP rate limiting via @shared/rate-limit.
 * Returns 429 with Retry-After when the limit is exceeded.
 *
 * Fail-closed: when the client IP cannot be resolved (no/invalid
 * `cf-connecting-ip` — e.g. a request that somehow reached the Worker without
 * passing Cloudflare's edge), the request is denied with 429 rather than keyed
 * on a shared fallback bucket. Bucketing unresolved requests together is both a
 * DoS amplifier (one caller drains everyone's budget) and a spoofing bypass, so
 * "deny" is the only safe posture on a pre-auth credential surface.
 *
 * Mount it first in a route's chain — before `sessionAuth()`, `osnAuth()` and
 * any role gate, all of which run in the same before-handle phase in `.use`
 * order — so a refused request costs no session lookup, token verify or gate
 * query. One route mounts it after `sessionAuth()` instead: the registry
 * contribute route, so only a request carrying a live guest session spends its
 * budget (its header in `routes/registry-guest.ts` says why). There a caller
 * with no session gets `sessionAuth`'s 401 and never reaches this deny, and a
 * session holder with no resolvable address still gets the 429.
 *
 * `refused` is the 429 of a route a person opens in a browser, which answers
 * with a page; it keeps the same `Retry-After`. Without it the answer is JSON.
 */
export function rateLimitMiddleware(limiter: RateLimiterBackend, refused?: () => Response) {
  return new Elysia().onBeforeHandle("plugin", async ({ request, set }) => {
    const ip = getClientIp(request.headers);
    if (!isUnresolvedIp(ip) && (await limiter.check(ip))) return;
    set.status = 429;
    set.headers["retry-after"] = "60";
    return refused?.() ?? { error: "Too many requests" };
  });
}

async function charge(limiter: RateLimiterBackend, key: string, set: Context["set"]) {
  let allowed: boolean;
  try {
    allowed = await limiter.check(key);
  } catch (error) {
    if (!(error instanceof RateLimiterUnbound)) throw error;
    set.status = 503;
    return { error: RATE_LIMITER_UNAVAILABLE };
  }
  return allowed ? undefined : overLimit(set);
}

function overLimit(set: Context["set"]) {
  set.status = 429;
  set.headers["retry-after"] = "60";
  return { error: "Too many requests" };
}

/**
 * One route's own per-address check, for a handler that refuses something else
 * before it. Like {@link rateLimitMiddleware} it answers 429 past the limit and
 * for an address it cannot read; a limiter that throws {@link RateLimiterUnbound}
 * gets 503 `rate_limiter_unavailable`. An IPv6 address counts by its /64, which
 * one subscriber commonly holds whole. `prefix` keeps the addresses apart from
 * what else the limiter counts.
 */
export function limitByAddress(limiter: RateLimiterBackend, prefix = "") {
  return async ({ request, set }: Pick<Context, "request" | "set">) => {
    const ip = getClientIp(request.headers);
    return isUnresolvedIp(ip)
      ? overLimit(set)
      : charge(limiter, `${prefix}${clientNetwork(ip)}`, set);
  };
}

/**
 * The check behind {@link rateLimitMiddlewareByUser}, as a `beforeHandle` for
 * one route. The plugin covers every route after it in its group; this covers
 * the route that names it, where its neighbours have another limit or none. A
 * route's own hook runs after the plugins mounted above it, so past `osnAuth()`
 * and the role gate.
 */
export function limitByUser(limiter: RateLimiterBackend) {
  return async (ctx: Pick<Context, "set">) => {
    const { set } = ctx;
    const osnProfileId = readOsnProfileId(ctx);

    if (!osnProfileId) {
      set.status = 401;
      return { error: "unauthorised" };
    }

    return charge(limiter, osnProfileId, set);
  };
}

/**
 * Elysia plugin enforcing per-USER rate limiting via @shared/rate-limit.
 * Keys on the `osnProfileId` that `osnAuth()` resolved rather than on the
 * client IP, so each authenticated organiser has their own independent bucket.
 * Mounted after `osnAuth()`. A group mounted after its role gate charges only
 * callers the gate admits; one mounted before it (the seating, RSVP and RSVP
 * question groups) charges every signed-in caller, so a refused one still
 * spends. Returns 429 with Retry-After when the limit is exceeded.
 *
 * Fail-closed: if `osnProfileId` is absent (no upstream auth, or the plugin
 * runs before `osnAuth()`), the request is refused 401 rather than bucketed
 * under a shared key (matches `rateLimitMiddleware`'s unresolved-IP behaviour
 * and the wider fail-closed convention in this file). A limiter that throws
 * {@link RateLimiterUnbound} gets 503 `rate_limiter_unavailable`.
 */
export function rateLimitMiddlewareByUser(limiter: RateLimiterBackend) {
  return new Elysia().onBeforeHandle("plugin", limitByUser(limiter));
}
