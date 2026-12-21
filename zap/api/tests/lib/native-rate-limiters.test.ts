import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  findMissingZapRateLimitBinding,
  REQUIRED_ZAP_RATE_LIMIT_TIERS,
  selectZapRateLimiters,
  ZAP_RATE_LIMITS,
  type ZapRateLimitBindings,
} from "../../src/lib/native-rate-limiters";
import { createDefaultZapRateLimiters, type ZapRateLimiters } from "../../src/routes/chats";

interface WranglerRateLimit {
  readonly name: string;
  readonly namespace_id: string;
  readonly simple: { readonly limit: number; readonly period: number };
}

interface WranglerConfig {
  readonly env: {
    readonly dev: { readonly ratelimits: readonly WranglerRateLimit[] };
    readonly staging: { readonly ratelimits: readonly WranglerRateLimit[] };
    readonly production: { readonly ratelimits: readonly WranglerRateLimit[] };
  };
}

const wrangler = Bun.TOML.parse(
  readFileSync(fileURLToPath(new URL("../../wrangler.toml", import.meta.url)), "utf8"),
) as WranglerConfig;

describe("native zap rate-limiters", () => {
  it("declares every required tier in dev, staging, and production wrangler.toml with unique namespace_ids and matching budgets", () => {
    const seenNamespaces = new Set<string>();
    for (const envName of ["dev", "staging", "production"] as const) {
      const limits = wrangler.env[envName].ratelimits;
      expect(limits.map((l) => l.name)).toEqual([...REQUIRED_ZAP_RATE_LIMIT_TIERS]);
      for (const l of limits) {
        expect(seenNamespaces.has(l.namespace_id)).toBe(false);
        seenNamespaces.add(l.namespace_id);
        expect(l.simple.period).toBe(60);
      }
      const byName = new Map(limits.map((l) => [l.name, l]));
      for (const spec of Object.values(ZAP_RATE_LIMITS)) {
        const decl = byName.get(spec.tier);
        expect(decl).toBeDefined();
        expect(decl!.simple.limit).toBe(spec.maxRequests);
        expect(spec.windowMs).toBe(60_000);
      }
    }
  });

  it("findMissingZapRateLimitBinding detects absent or invalid bindings and returns undefined when all are present", () => {
    const ok = { limit: async () => ({ success: true }) };
    const full: ZapRateLimitBindings = {
      RL_ZAP_IP_20_60: ok,
      RL_ZAP_IP_30_60: ok,
      RL_ZAP_IP_60_60: ok,
      RL_ZAP_USER_20_60: ok,
      RL_ZAP_USER_30_60: ok,
      RL_ZAP_USER_60_60: ok,
    };
    expect(findMissingZapRateLimitBinding(full)).toBeUndefined();
    for (const tier of REQUIRED_ZAP_RATE_LIMIT_TIERS) {
      const partial: Partial<ZapRateLimitBindings> = { ...full };
      delete partial[tier];
      expect(findMissingZapRateLimitBinding(partial)).toBe(tier);
    }
  });

  it("prefixes keys by endpoint namespace so slots sharing a tier never collide and fails closed on throw", async () => {
    const calls: { tier: string; key: string }[] = [];
    const makeBinding = (tier: string, shouldThrow = false) => ({
      limit: async ({ key }: { key: string }) => {
        calls.push({ tier, key });
        if (shouldThrow) throw new Error("edge unavailable");
        return { success: true };
      },
    });
    const bindings: ZapRateLimitBindings = {
      RL_ZAP_IP_20_60: makeBinding("RL_ZAP_IP_20_60"),
      RL_ZAP_IP_30_60: makeBinding("RL_ZAP_IP_30_60"),
      RL_ZAP_IP_60_60: makeBinding("RL_ZAP_IP_60_60"),
      RL_ZAP_USER_20_60: makeBinding("RL_ZAP_USER_20_60"),
      RL_ZAP_USER_30_60: makeBinding("RL_ZAP_USER_30_60"),
      RL_ZAP_USER_60_60: makeBinding("RL_ZAP_USER_60_60", true),
    };
    const limiters = selectZapRateLimiters(bindings, createDefaultZapRateLimiters());
    for (const slot of Object.keys(ZAP_RATE_LIMITS) as (keyof ZapRateLimiters)[]) {
      const allowed = await limiters[slot].check("subject-1");
      expect(allowed).toBe(ZAP_RATE_LIMITS[slot].tier !== "RL_ZAP_USER_60_60");
    }
    const keysByTier = new Map<string, Set<string>>();
    for (const c of calls) {
      const set = keysByTier.get(c.tier) ?? new Set<string>();
      expect(set.has(c.key)).toBe(false);
      set.add(c.key);
      keysByTier.set(c.tier, set);
    }
  });
});
