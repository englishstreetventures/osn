/**
 * The confirmed state's total time-on-screen budget, measured from the moment
 * the guest clicks Save — not from the moment the server answers. Whatever the
 * request spent is deducted from it (see {@link savedDwellMs}), so this is also
 * the LONGEST the sheet can hold: an instant reply dwells for the full budget,
 * and any slower reply dwells for less.
 *
 * Tests advance fake timers by this constant to land the close, which stays
 * correct precisely because it is the maximum.
 */
export const SAVED_DWELL_MS = 600;

/**
 * The floor under {@link savedDwellMs} — the shortest the confirmed state is
 * ever held, applied when the request alone outran the budget above. Sized by
 * the sheet's `role="status"` announcement rather than by the "Saved" label
 * swap, which would be legible in half the time.
 *
 * @see wiki/decisions/rsvp-dwell-as-budget-with-announcement-floor.md
 */
export const SAVED_DWELL_MIN_MS = 500;

/**
 * How long to hold the confirmed state, given how long the submit itself took.
 *
 * `requestMs` is wall-clock from the guest's click to the reply landing — 0 for
 * the host preview, which never leaves the browser.
 */
export function savedDwellMs(requestMs: number): number {
  if (!Number.isFinite(requestMs)) return SAVED_DWELL_MIN_MS;
  const spent = Math.max(0, requestMs);
  return Math.max(SAVED_DWELL_MIN_MS, SAVED_DWELL_MS - spent);
}
