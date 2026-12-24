import type { FrameId } from "@cire/invite-frames";

import { motionScale } from "../lib/motion-scale";

/** A frame pack's reveal. */
export interface RevealPack {
  /** Picks the pack's timing in its own `page.css` (`[data-unlock-pack]`). */
  name: FrameId;
  /**
   * The pause between the welcome's rise and the events' step: the events
   * section takes its place in the layout first. Script waits it out, so it
   * lives here rather than in the stylesheet, and is stretched by
   * `--motion-scale` as the stylesheet's times are.
   */
  layoutBeatMs: number;
}

/**
 * The one thing this sequence cannot do itself: swap the code form out for the
 * welcome banner, the reveal's first move.
 *
 * Both elements' `display` is a reactive SolidJS binding, and Solid diffs a
 * style binding against the last value IT wrote. So an imperative
 * `style.display = "none"` on the form from here does not just duplicate the
 * binding — it desynchronises it: Solid still believes `display` is `""`, and
 * every later attempt to restore the form is a no-op it skips. The form could
 * never be shown again for the life of the page.
 *
 * So the sequence reports the moment instead of performing it, and the island
 * flips one signal. One owner for `display`.
 */
export interface RevealHooks {
  /**
   * Fired once, before any step: the code form leaves the layout and the
   * welcome takes its place. The welcome's step starts straight after, and a
   * CSS animation never starts on a `display: none` element, so the island
   * must apply the swap before this returns.
   */
  onFormHidden?: () => void;
  /**
   * Awaited just before the events step, so the entrance has something to
   * animate. The event cards come from a `lazy` component, so on a cold cache
   * their chunk can still be in flight when the claim resolves — see
   * `awaitEventCards`, which is what the island passes here and which caps its
   * own wait. Awaiting it HERE rather than before the sequence is deliberate:
   * the wait then runs alongside the welcome's rise and the layout beat,
   * instead of on top of them, so a warm cache costs nothing and a cold one
   * usually costs nothing either. The island starts the fetch at claim time,
   * so by this point it is normally already in flight.
   *
   * Not awaited on the reduced-motion path: there is no entrance to protect
   * there, and holding a reveal back for an animation the guest has asked not
   * to see is the wrong trade.
   */
  waitForEvents?: () => Promise<void>;
}

type Step = "welcome" | "shimmer" | "section" | "card";

const SLACK_MS = 1000;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function settleRevealed(welcomeEl: HTMLElement, eventsSection: HTMLElement, hooks?: RevealHooks) {
  hooks?.onFormHidden?.();
  welcomeEl.style.opacity = "1";
  eventsSection.style.display = "";
  eventsSection.style.opacity = "1";
}

function isRevealAnimation(animation: Animation): boolean {
  return (
    "animationName" in animation &&
    typeof animation.animationName === "string" &&
    animation.animationName.startsWith("unlock-")
  );
}

function endTimeOf(animation: Animation): number {
  return Number(animation.effect?.getComputedTiming().endTime) || 0;
}

function play(pack: RevealPack, step: Step, elements: readonly HTMLElement[]): Promise<void> {
  try {
    for (const el of elements) {
      el.dataset.unlockPack = pack.name;
      el.dataset.unlock = step;
    }
    const animations = elements.flatMap((el) =>
      typeof el.getAnimations === "function" ? el.getAnimations().filter(isRevealAnimation) : [],
    );
    if (animations.length === 0) return Promise.resolve();
    const cap = Math.max(...animations.map(endTimeOf)) + SLACK_MS;
    return Promise.race([
      Promise.all(animations.map((animation) => animation.finished)).then(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, cap)),
    ]).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

function release(elements: readonly HTMLElement[]) {
  for (const el of elements) {
    delete el.dataset.unlock;
    delete el.dataset.unlockPack;
    el.style.removeProperty("--unlock-i");
  }
}

/**
 * Plays the unlock reveal on `pack`'s timing:
 * 1. the code form closes at once, through `hooks.onFormHidden`;
 * 2. the welcome rises, and its heading shimmers;
 * 3. after the layout beat, the events rise, their cards one after another.
 */
export async function runUnlockReveal(
  pack: RevealPack,
  welcomeEl: HTMLElement,
  eventsSection: HTMLElement,
  hooks?: RevealHooks,
) {
  if (prefersReducedMotion()) {
    settleRevealed(welcomeEl, eventsSection, hooks);
    return;
  }

  hooks?.onFormHidden?.();

  welcomeEl.style.opacity = "1";
  void play(pack, "welcome", [welcomeEl]).then(() => release([welcomeEl]));
  const heading = welcomeEl.querySelector("h2");
  if (heading) void play(pack, "shimmer", [heading]).then(() => release([heading]));

  eventsSection.style.display = "";
  await Promise.all([
    hooks?.waitForEvents?.() ?? Promise.resolve(),
    new Promise((resolve) => setTimeout(resolve, pack.layoutBeatMs * motionScale())),
  ]);

  const cards = [...eventsSection.querySelectorAll<HTMLElement>("[data-event-card]")];
  cards.forEach((card, index) => {
    card.style.opacity = "0";
    card.style.setProperty("--unlock-i", String(index));
  });

  try {
    await Promise.all([play(pack, "section", [eventsSection]), play(pack, "card", cards)]);
  } finally {
    eventsSection.style.opacity = "1";
    for (const card of cards) card.style.opacity = "1";
    release([eventsSection, ...cards]);
  }
}
