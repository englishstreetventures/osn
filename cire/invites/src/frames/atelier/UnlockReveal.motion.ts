import { runUnlockReveal, type RevealHooks } from "../../components/unlock-reveal";

export type { RevealHooks } from "../../components/unlock-reveal";

const ATELIER = { name: "atelier", layoutBeatMs: 180 } as const;

export function unlockRevealSequence(
  welcomeEl: HTMLElement,
  eventsSection: HTMLElement,
  hooks?: RevealHooks,
): Promise<void> {
  return runUnlockReveal(ATELIER, welcomeEl, eventsSection, hooks);
}
