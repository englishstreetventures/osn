import { runUnlockReveal, type RevealHooks } from "../../components/unlock-reveal";

export type { RevealHooks } from "../../components/unlock-reveal";

const GALA = { name: "gala", layoutBeatMs: 150 } as const;

export function unlockRevealSequence(
  welcomeEl: HTMLElement,
  eventsSection: HTMLElement,
  hooks?: RevealHooks,
): Promise<void> {
  return runUnlockReveal(GALA, welcomeEl, eventsSection, hooks);
}
