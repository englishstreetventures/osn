import type { D1Database } from "@cloudflare/workers-types";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";

/** The Worker's bindings. */
export interface Env {
  readonly DB?: D1Database;
  /** 20 calls a minute, keyed by profile. */
  readonly RL_AI_PROFILE_20_60?: WorkersRateLimitBinding;
  /** `true` turns AI on; any other value, or none, leaves it off. */
  readonly AI_ENABLED?: string;
  /** The most every call together may cost in a UTC day, in millionths of a US dollar. */
  readonly AI_DAILY_CAP?: string;
  /** The most every free group together may cost in a UTC day, in millionths of a US dollar. */
  readonly AI_FREE_DAILY_CAP?: string;
  /** The most one owner's free groups may ever cost, in millionths of a US dollar. */
  readonly AI_FREE_OWNER_CAP?: string;
  readonly MUSUBI_AI_ANTHROPIC_KEY?: string;
  /** The tier: only `dev` and `local` may run `probe`. */
  readonly OSN_ENV?: string;
}

/** The three spending limits, in millionths of a US dollar. */
export interface Limits {
  readonly dailyCap: number;
  readonly freeDailyCap: number;
  readonly freeOwnerCap: number;
}

/**
 * What the Worker may do. `missing` names each limit or key that is absent or
 * malformed while the flag is on, and is empty while the flag is off.
 */
export type AiConfig =
  | {
      readonly on: true;
      readonly keyed: true;
      readonly limits: Limits;
      readonly key: string;
    }
  | {
      readonly on: false;
      readonly keyed: boolean;
      readonly missing: readonly (keyof Env)[];
    };

const WHOLE_NUMBER = /^\d+$/;

const limitOf = (value: string | undefined): number | null => {
  if (value === undefined || !WHOLE_NUMBER.test(value)) return null;
  const limit = Number(value);
  return Number.isSafeInteger(limit) ? limit : null;
};

/** Reads the flag, the three limits and the key. AI is on only when all five are well formed. */
export const configOf = (env: Env): AiConfig => {
  const key = env.MUSUBI_AI_ANTHROPIC_KEY?.trim() ?? "";
  const keyed = key !== "";
  if (env.AI_ENABLED !== "true") return { on: false, keyed, missing: [] };
  const dailyCap = limitOf(env.AI_DAILY_CAP);
  const freeDailyCap = limitOf(env.AI_FREE_DAILY_CAP);
  const freeOwnerCap = limitOf(env.AI_FREE_OWNER_CAP);
  if (dailyCap !== null && freeDailyCap !== null && freeOwnerCap !== null && keyed) {
    return { on: true, keyed, limits: { dailyCap, freeDailyCap, freeOwnerCap }, key };
  }
  const read = {
    AI_DAILY_CAP: dailyCap !== null,
    AI_FREE_DAILY_CAP: freeDailyCap !== null,
    AI_FREE_OWNER_CAP: freeOwnerCap !== null,
    MUSUBI_AI_ANTHROPIC_KEY: keyed,
  } satisfies Partial<Record<keyof Env, boolean>>;
  const missing = (Object.keys(read) as (keyof typeof read)[]).filter((name) => !read[name]);
  return { on: false, keyed, missing };
};
