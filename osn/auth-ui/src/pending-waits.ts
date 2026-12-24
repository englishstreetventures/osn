/** The emailed step-up link this tab waits on (`pending-step-up.ts`). */
export const STEP_UP_PENDING_KEY = "osn.step_up.pending";

/** The email change this tab waits on (`pending-email-change.ts`). */
export const EMAIL_CHANGE_PENDING_KEY = "osn.email_change.pending";

/**
 * The sign-up this tab waits on, kept in `sessionStorage` so a reload — or a
 * phone discarding the tab while the person reads their mail — resumes the
 * wait rather than losing it. Per tab, never sent anywhere, never shared with
 * another site. No birthdate and no pairing number are kept here; the
 * birthdate the person typed is the draft's (`pending-sign-up.ts`).
 */
export const SIGN_UP_PENDING_KEY = "osn.signup.pending";

/**
 * A new account whose first passkey is still to be added, in `localStorage`:
 * its profile id, the handle the server made it under, and when the session
 * the sign-up holds for it ends (milliseconds). No token: the restricted
 * session is the browser's HttpOnly cookie, which every tab shares, so this
 * is the browser's too, and the view asks the cookie for a token when the
 * person presses "Add a passkey" (and checks the token is this account's).
 * Kept so a reload, a closed dialog or a closed tab reopens on the passkey
 * step rather than at a details form whose address already has an account.
 * Removed once the passkey is in, once the session behind it has ended, or
 * once the cookie answers for anyone else.
 */
export const SIGN_UP_ENROLLING_KEY = "osn.signup.enrolling";

/**
 * Whether storage names a sign-up to come back to, unread: enough to fetch the
 * form's code early, before `hasPendingSignUp` (`pending-sign-up.ts`) says
 * whether it is whole and still live.
 */
export function mayHavePendingSignUp(): boolean {
  try {
    return (
      sessionStorage.getItem(SIGN_UP_PENDING_KEY) !== null ||
      localStorage.getItem(SIGN_UP_ENROLLING_KEY) !== null
    );
  } catch {
    return false;
  }
}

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
