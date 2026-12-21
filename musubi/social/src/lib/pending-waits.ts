const PENDING_STEP_UP_KEY = "osn.step_up.pending";
const PENDING_EMAIL_CHANGE_KEY = "osn.email_change.pending";

/**
 * Clears tab-scoped `@osn/auth-ui` email-wait entries from `sessionStorage`
 * without pulling `@osn/auth-ui` into the Musubi entry chunk.
 */
export function clearPendingAuthWaits(): void {
  try {
    window.sessionStorage.removeItem(PENDING_STEP_UP_KEY);
    window.sessionStorage.removeItem(PENDING_EMAIL_CHANGE_KEY);
  } catch {}
}
