import { ARC_DEFAULT_TTL_SECONDS } from "@shared/crypto/jwk";

/**
 * How long each of pulse-api's two outbound ARC keys lives and when it is
 * replaced. One rule for both keys: the graph bridge's
 * (`services/graphBridge.ts`) and the leave-app key (`lib/outbound-arc.ts`).
 */

const HOUR_MS = 3_600_000;

/** How long an ARC token this service mints lives (`getOrCreateArcToken`'s default). */
export const ARC_TOKEN_LIFE_MS = ARC_DEFAULT_TTL_SECONDS * 1_000;

/**
 * Shortest key life. Its half, the shortest rotation interval and the shortest
 * overlap after a rotation, is an hour: at most 24 registrations a day per
 * key, each a key row osn-api keeps.
 */
export const MIN_KEY_LIFE_MS = 2 * HOUR_MS;
/**
 * Longest key life: the longest delay `setTimeout` keeps. A longer one fires
 * at once, and each new key would then rotate at once again.
 */
export const MAX_KEY_LIFE_MS = 2 ** 31 - 1;

/**
 * A key's life from a setting in hours, read when the key is made: workerd
 * fills `process.env` only inside a handler. A setting that is not a positive
 * number means `defaultHours`; the result is clamped to
 * [MIN_KEY_LIFE_MS, MAX_KEY_LIFE_MS].
 */
export function keyLifeMs(hoursSetting: string | undefined, defaultHours: number): number {
  const hours = Number.parseFloat(hoursSetting ?? "");
  const ms = (Number.isFinite(hours) && hours > 0 ? hours : defaultHours) * HOUR_MS;
  return Math.min(Math.max(ms, MIN_KEY_LIFE_MS), MAX_KEY_LIFE_MS);
}

/**
 * When a key made at `now` with `lifeMs` is replaced: `bufferMs` before its
 * end, but never less than an ARC token's life before it (a token minted with
 * the old key must not outlive it) and never earlier than half way through.
 */
export function rotationPoint(now: number, lifeMs: number, bufferMs: number): number {
  const buffer = Math.min(Math.max(bufferMs, ARC_TOKEN_LIFE_MS), lifeMs / 2);
  return now + lifeMs - buffer;
}
