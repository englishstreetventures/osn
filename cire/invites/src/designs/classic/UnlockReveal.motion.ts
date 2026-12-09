import { runUnlockReveal, type RevealHooks } from "../../components/unlock-reveal";

export type { RevealHooks } from "../../components/unlock-reveal";

const CLASSIC = { name: "classic", layoutBeatMs: 200 } as const;

export function unlockRevealSequence(
  welcomeEl: HTMLElement,
  eventsSection: HTMLElement,
  hooks?: RevealHooks,
): Promise<void> {
  return runUnlockReveal(CLASSIC, welcomeEl, eventsSection, hooks);
}
