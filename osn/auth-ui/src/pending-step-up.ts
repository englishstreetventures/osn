import type { StepUpEmailRequest, StepUpPurpose } from "@osn/client";

/**
 * The emailed step-up link this tab waits on: the request and its purpose.
 * Not its pairing number, which is never stored: the view holds it in memory,
 * and a reloaded tab gets it back from its first poll.
 */
export interface PendingStepUp extends Omit<StepUpEmailRequest, "pairingCode"> {
  readonly purpose: StepUpPurpose;
}

/** Per tab, never sent anywhere, never shared with another site. */
export const STEP_UP_PENDING_KEY = "osn.step_up.pending";

export function writePendingStepUp(value: PendingStepUp | null): void {
  try {
    if (value === null) sessionStorage.removeItem(STEP_UP_PENDING_KEY);
    else sessionStorage.setItem(STEP_UP_PENDING_KEY, JSON.stringify(value));
  } catch {}
}

/** Clears any pending step-up link wait stored for this tab (e.g. on sign-out or sign-in). */
export function clearPendingStepUp(): void {
  writePendingStepUp(null);
}

/** The stored wait for `purpose`, when it is whole and unexpired; clears an expired or corrupt entry. */
export function storedPendingStepUp(purpose: StepUpPurpose): PendingStepUp | null {
  let stored: Partial<PendingStepUp> | null = null;
  try {
    const raw = sessionStorage.getItem(STEP_UP_PENDING_KEY);
    stored = raw === null ? null : (JSON.parse(raw) as Partial<PendingStepUp>);
  } catch {
    stored = null;
  }
  if (
    !stored ||
    typeof stored.requestId !== "string" ||
    typeof stored.claimSecret !== "string" ||
    typeof stored.purpose !== "string" ||
    typeof stored.expiresAt !== "number" ||
    stored.expiresAt * 1000 <= Date.now()
  ) {
    if (stored) writePendingStepUp(null);
    return null;
  }
  if (stored.purpose !== purpose) return null;
  return {
    requestId: stored.requestId,
    claimSecret: stored.claimSecret,
    purpose: stored.purpose as StepUpPurpose,
    expiresAt: stored.expiresAt,
  };
}

/** Whether this tab has an unexpired emailed step-up wait for `purpose`. */
export function hasPendingStepUp(purpose: StepUpPurpose): boolean {
  if (typeof sessionStorage === "undefined") return false;
  return storedPendingStepUp(purpose) !== null;
}
