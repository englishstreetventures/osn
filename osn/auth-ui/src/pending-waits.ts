/** The emailed step-up link this tab waits on (`pending-step-up.ts`). */
export const STEP_UP_PENDING_KEY = "osn.step_up.pending";

/** The email change this tab waits on (`pending-email-change.ts`). */
export const EMAIL_CHANGE_PENDING_KEY = "osn.email_change.pending";

/**
 * Forgets every emailed link a signed-in session of this tab waits on, for the
 * moment that session ends or another begins.
 *
 * This module imports nothing, so an app that runs it from its entry chunk
 * brings none of the views with it. Keep it so.
 */
export function clearPendingWaits(): void {
  try {
    sessionStorage.removeItem(STEP_UP_PENDING_KEY);
    sessionStorage.removeItem(EMAIL_CHANGE_PENDING_KEY);
  } catch {}
}
