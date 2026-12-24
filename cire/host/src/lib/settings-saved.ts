import { invalidateRegistry, peekCachedRegistry } from "./registry-store";
import { setFreshSettings, type WeddingSettings } from "./settings-store";
import { invalidateTasks } from "./tasks-store";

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
  sent: Partial<Pick<WeddingSettings, "weddingMonth">>,
): void {
  setFreshSettings(weddingId, saved);
  if ("weddingMonth" in sent) invalidateTasks(weddingId);
  if (peekCachedRegistry(weddingId)?.currency !== saved.currency) invalidateRegistry(weddingId);
}
