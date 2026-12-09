import { createSignal } from "solid-js";

const KEY_PREFIX = "musubi:recovery-codes-prompt-dismissed:";

function keyFor(profileId: string): string {
  return `${KEY_PREFIX}${profileId}`;
}

export function isRecoveryPromptDismissed(profileId: string | null): boolean {
  if (!profileId) return false;
  try {
    return localStorage.getItem(keyFor(profileId)) === "1";
  } catch {
    return false;
  }
}

export function dismissRecoveryPrompt(profileId: string | null): void {
  if (!profileId) return;
  try {
    localStorage.setItem(keyFor(profileId), "1");
  } catch {}
}

const [savedFor, setSavedFor] = createSignal<ReadonlySet<string>>(new Set());

export function markRecoveryCodesSaved(profileId: string): void {
  setSavedFor((held) => new Set(held).add(profileId));
}

export function recoveryCodesSaved(profileId: string): boolean {
  return savedFor().has(profileId);
}
