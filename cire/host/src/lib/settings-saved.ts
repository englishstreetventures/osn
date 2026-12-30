import { invalidateRegistry, peekCachedRegistry } from "./registry-store";
import {
  type CurrencyAndTotal,
  patchCurrencyAndTotal,
  setFreshSettings,
  type WeddingSettings,
} from "./settings-store";
import { invalidateTasks } from "./tasks-store";
import { createWriteQueue } from "./write-queue";

/** How long a save of the settings may take before it is given up. */
export const SETTINGS_WAIT_MS = 15_000;

const inTurn = createWriteQueue();

/**
 * Sends a save of one wedding's settings, from Settings or from setup, once the one
 * before it has ended, as {@link createWriteQueue} does. `send` is given a signal
 * that stops it after {@link SETTINGS_WAIT_MS}, so a save that never answers holds
 * up the next no longer than that, and as soon as `stop` does. One stopped before
 * its turn is never sent, and answers null.
 */
export function inSettingsTurn<T>(
  weddingId: string,
  send: (signal: AbortSignal) => Promise<T>,
  stop?: AbortSignal,
): Promise<T | null> {
  return inTurn(weddingId, async () => {
    if (stop?.aborted) return null;
    const limit = new AbortController();
    const giveUp = () => limit.abort();
    const timer = setTimeout(giveUp, SETTINGS_WAIT_MS);
    stop?.addEventListener("abort", giveUp);
    try {
      return await send(limit.signal);
    } finally {
      clearTimeout(timer);
      stop?.removeEventListener("abort", giveUp);
    }
  });
}

const invalidateRegistryUnlessIn = (weddingId: string, currency: string) => {
  if (peekCachedRegistry(weddingId)?.currency !== currency) invalidateRegistry(weddingId);
};

/**
 * A save of the wedding's settings landed, from Settings or from setup: `saved` is
 * the profile it answered with, and `sent` what went. The checklist's due dates
 * follow the month and the gift list its currency, so either is read again when next
 * shown, and a read of it that is out is dropped. The budget is the caller's, since
 * setup draws it straight after.
 */
export function settingsSaved(
  weddingId: string,
  saved: WeddingSettings,
  sent: Partial<WeddingSettings>,
): void {
  setFreshSettings(weddingId, saved);
  if ("weddingMonth" in sent) invalidateTasks(weddingId);
  invalidateRegistryUnlessIn(weddingId, saved.currency);
}

/**
 * A budget total was refused because the wedding is in another currency: puts that
 * one, and the total if `held` has it, on the profile, and has the gift list read
 * again. The budget is the caller's, as in {@link settingsSaved}.
 */
export function takeCurrencyFromRefusal(weddingId: string, held: CurrencyAndTotal): void {
  patchCurrencyAndTotal(weddingId, held);
  invalidateRegistryUnlessIn(weddingId, held.currency);
}
