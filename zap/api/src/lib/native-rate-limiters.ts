import {
  createWorkersRateLimiter,
  type RateLimiterBackend,
  type WorkersRateLimitBinding,
} from "@shared/rate-limit";

import type { ZapRateLimiters } from "../routes/chats";

/**
 * Native Cloudflare Workers `[[ratelimits]]` tier bindings for zap-api.
 * Declared in `zap/api/wrangler.toml` (all named envs) and `zap/infra/src/declaration.ts`.
 */
export interface ZapRateLimitBindings {
  RL_ZAP_IP_20_60: WorkersRateLimitBinding;
  RL_ZAP_IP_30_60: WorkersRateLimitBinding;
  RL_ZAP_IP_60_60: WorkersRateLimitBinding;
  RL_ZAP_USER_20_60: WorkersRateLimitBinding;
  RL_ZAP_USER_30_60: WorkersRateLimitBinding;
  RL_ZAP_USER_60_60: WorkersRateLimitBinding;
}

export type ZapRateLimitTier = keyof ZapRateLimitBindings;

/** Every native tier binding required on deployed tiers, in wrangler.toml order. */
export const REQUIRED_ZAP_RATE_LIMIT_TIERS = [
  "RL_ZAP_IP_20_60",
  "RL_ZAP_IP_30_60",
  "RL_ZAP_IP_60_60",
  "RL_ZAP_USER_20_60",
  "RL_ZAP_USER_30_60",
  "RL_ZAP_USER_60_60",
] as const satisfies readonly ZapRateLimitTier[];

interface ZapLimiterSpec {
  readonly maxRequests: number;
  readonly windowMs: number;
  readonly tier: ZapRateLimitTier;
  readonly ns: string;
}

const MINUTE_MS = 60_000;

/**
 * Single source of truth for every zap-api rate-limit budget, its native
 * Cloudflare binding tier, and the key prefix that isolates counters sharing a tier.
 */
export const ZAP_RATE_LIMITS = {
  listChats: { maxRequests: 60, windowMs: MINUTE_MS, tier: "RL_ZAP_IP_60_60", ns: "list_chats" },
  getChat: { maxRequests: 60, windowMs: MINUTE_MS, tier: "RL_ZAP_IP_60_60", ns: "get_chat" },
  createChat: { maxRequests: 20, windowMs: MINUTE_MS, tier: "RL_ZAP_IP_20_60", ns: "create_chat" },
  updateChat: { maxRequests: 30, windowMs: MINUTE_MS, tier: "RL_ZAP_IP_30_60", ns: "update_chat" },
  getChatMembers: {
    maxRequests: 60,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_IP_60_60",
    ns: "get_members",
  },
  addMember: { maxRequests: 30, windowMs: MINUTE_MS, tier: "RL_ZAP_IP_30_60", ns: "add_member" },
  removeMember: {
    maxRequests: 30,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_IP_30_60",
    ns: "remove_member",
  },
  sendMessage: {
    maxRequests: 60,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_IP_60_60",
    ns: "send_message",
  },
  listMessages: {
    maxRequests: 60,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_IP_60_60",
    ns: "list_messages",
  },
  listChatsUser: {
    maxRequests: 60,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_USER_60_60",
    ns: "list_chats",
  },
  getChatUser: {
    maxRequests: 60,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_USER_60_60",
    ns: "get_chat",
  },
  createChatUser: {
    maxRequests: 20,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_USER_20_60",
    ns: "create_chat",
  },
  updateChatUser: {
    maxRequests: 30,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_USER_30_60",
    ns: "update_chat",
  },
  getChatMembersUser: {
    maxRequests: 60,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_USER_60_60",
    ns: "get_members",
  },
  addMemberUser: {
    maxRequests: 30,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_USER_30_60",
    ns: "add_member",
  },
  removeMemberUser: {
    maxRequests: 30,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_USER_30_60",
    ns: "remove_member",
  },
  sendMessageUser: {
    maxRequests: 60,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_USER_60_60",
    ns: "send_message",
  },
  listMessagesUser: {
    maxRequests: 60,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_USER_60_60",
    ns: "list_messages",
  },
  registerService: {
    maxRequests: 20,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_IP_20_60",
    ns: "register_service",
  },
  revokeServiceKey: {
    maxRequests: 20,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_IP_20_60",
    ns: "revoke_service_key",
  },
  arcKeyMiss: {
    maxRequests: 60,
    windowMs: MINUTE_MS,
    tier: "RL_ZAP_IP_60_60",
    ns: "arc_key_miss",
  },
} as const satisfies Record<keyof ZapRateLimiters, ZapLimiterSpec>;

/**
 * Returns the name of the first required native rate-limit binding that is
 * absent or lacks a `limit` function, or `undefined` when all are present.
 */
export function findMissingZapRateLimitBinding(
  env: Readonly<Partial<ZapRateLimitBindings>>,
): ZapRateLimitTier | undefined {
  for (const tier of REQUIRED_ZAP_RATE_LIMIT_TIERS) {
    const binding = env[tier];
    if (!binding || typeof binding.limit !== "function") return tier;
  }
  return undefined;
}

type MutableZapRateLimiters = {
  -readonly [K in keyof ZapRateLimiters]: ZapRateLimiters[K];
};

/**
 * Maps each zap-api limiter slot onto its native Cloudflare rate-limit binding
 * when that tier binding is present, prefixing keys with `"<ns>:"` so endpoints
 * sharing a budget tier never share counters. Missing tiers fall back to the
 * supplied in-memory limiters (used on local runs only; deployed tiers fail
 * closed before calling this).
 */
export function selectZapRateLimiters(
  bindings: Readonly<Partial<ZapRateLimitBindings>>,
  fallback: ZapRateLimiters,
): ZapRateLimiters {
  const wrapped = new Map<ZapRateLimitTier, RateLimiterBackend>();
  const backendFor = (tier: ZapRateLimitTier): RateLimiterBackend | undefined => {
    const binding = bindings[tier];
    if (!binding || typeof binding.limit !== "function") return undefined;
    let backend = wrapped.get(tier);
    if (!backend) {
      backend = createWorkersRateLimiter(binding);
      wrapped.set(tier, backend);
    }
    return backend;
  };

  const out: MutableZapRateLimiters = { ...fallback };
  for (const key of Object.keys(ZAP_RATE_LIMITS) as (keyof ZapRateLimiters)[]) {
    const spec = ZAP_RATE_LIMITS[key];
    const backend = backendFor(spec.tier);
    if (!backend) continue;
    const prefix = `${spec.ns}:`;
    out[key] = { check: (k: string) => backend.check(`${prefix}${k}`) };
  }
  return out;
}
