import { createSignal, onSettled, type Accessor } from "solid-js";

import { createSharedSignal } from "../lib/shared-signal";

/** The hero's built-in title for a hero the organiser gave no title. */
export const HERO_FALLBACK_TITLE = "You're Invited";

/** The greeting for a household that has replied before, fully or in part. */
export const WELCOME_BACK = "Welcome back to your invite";

/** Shown to that household while it still owes replies and may still give them. */
export const REPLIES_OWED = "You still have replies to give";

const [returning, setReturning] = createSharedSignal(false);

export const returningHousehold: Accessor<boolean> = returning;

/**
 * Publish whether the page holds a returning household. Ignored in the Worker,
 * where a module-scope value would outlive the request and reach the next
 * one's HTML; the server never knows the household anyway.
 */
export function setReturningHousehold(value: boolean): void {
  if (typeof window === "undefined") return;
  setReturning(value);
}

/**
 * Whether the hero's fallback title shows "Welcome back to your invite" rather
 * than "You're Invited": true for a returning household, once the hero has
 * mounted.
 *
 * The server always shows "You're Invited", and so does the hero's first
 * client render, which runs during hydration: hydration keeps the server's
 * attributes rather than writing them (`setAttribute` and `className` return
 * early while hydrating), so a different first value would leave the server's
 * choice on screen with nothing to change it later. The swap waits for the
 * hero's mount.
 */
export function createWelcomeBack(): Accessor<boolean> {
  const [mounted, setMounted] = createSignal(false);
  onSettled(() => {
    setMounted(true);
  });
  return () => mounted() && returning();
}
