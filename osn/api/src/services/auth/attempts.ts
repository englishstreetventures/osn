import { Effect } from "effect";

import type { CeremonyStore } from "../../lib/ceremony-store";
import { now } from "../../lib/clock";
import type { CoordinationError } from "./errors";
import { storeCall } from "./store-call";

/**
 * Where a counted guess stands. `open`: under the cap. `last`: the guess that
 * reaches it — a wrong code here spends the entry. `spent`: past it; refuse
 * without comparing.
 */
type AttemptStanding = "open" | "last" | "spent";

/** A guess counted against a live entry. */
interface CountedGuess<V> {
  readonly entry: V;
  readonly standing: AttemptStanding;
}

/**
 * Read the entry at `key`, which allows `max` guesses in all, and count this
 * guess against it, in one store call. `null` when there is no live entry —
 * nothing was counted — or when the entry's own expiry has passed.
 */
export const guessEntry = <V extends { readonly expiresAt: number }>(
  store: CeremonyStore<V>,
  key: string,
  max: number,
): Effect.Effect<CountedGuess<V> | null, CoordinationError> =>
  Effect.gen(function* () {
    const { value, n } = yield* storeCall(store, "guess", () => store.guess(key));
    if (value === null || now().epochMilliseconds > value.expiresAt) return null;
    if (n > max) return { entry: value, standing: "spent" };
    return { entry: value, standing: n === max ? "last" : "open" };
  });

/**
 * Delete `entry`, the one a guess read at `key`, and its guess count with it,
 * while it is still the live one.
 */
export const spendEntry = <V>(
  store: CeremonyStore<V>,
  key: string,
  entry: V,
): Effect.Effect<void, CoordinationError> =>
  storeCall(store, "delete", () => store.delete(key, entry));

/**
 * Claim `entry`, the one a guess read at `key`, for the right code. True for
 * exactly one caller, and only while `entry` is still the live one.
 */
export const claimEntry = <V>(
  store: CeremonyStore<V>,
  key: string,
  entry: V,
): Effect.Effect<boolean, CoordinationError> =>
  storeCall(store, "consume", () => store.consume(key, entry));
