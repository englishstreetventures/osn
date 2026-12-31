import type { Component } from "solid-js";

/**
 * A part's import, as `lazyPart` and `lazyDialog` take it. It fails until
 * `fails` is set false, and waits for `held` where one is set.
 */
export function chunkLoader<P extends object>(part: Component<P>) {
  const state: { fails: boolean; held?: Promise<void> } = { fails: true };
  const load = async () => {
    await state.held;
    if (state.fails) throw new TypeError("Failed to fetch dynamically imported module: /part.js");
    return { default: part };
  };
  return { state, load };
}
