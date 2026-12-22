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
