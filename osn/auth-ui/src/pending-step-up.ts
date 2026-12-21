import type { StepUpEmailRequest, StepUpPurpose } from "@osn/client";

/**
 * The emailed step-up link this tab waits on: the request and its purpose.
 * Not its pairing number, which is never stored: the view holds it in memory,
 * and a reloaded tab gets it back from its first poll.
 */
export interface PendingStepUp extends Omit<StepUpEmailRequest, "pairingCode"> {
  readonly purpose: StepUpPurpose;
  readonly profileId?: string;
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

/** The stored wait for `purpose`, when it is whole, unexpired, and matches `profileId`; clears invalid or mismatched entries. */
export function storedPendingStepUp(
  purpose: StepUpPurpose,
  profileId?: string,
): PendingStepUp | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(STEP_UP_PENDING_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  let stored: Partial<PendingStepUp> | null = null;
  try {
    stored = JSON.parse(raw) as Partial<PendingStepUp>;
  } catch {
    writePendingStepUp(null);
    return null;
  }
  if (
    !stored ||
    typeof stored.requestId !== "string" ||
    typeof stored.claimSecret !== "string" ||
    typeof stored.purpose !== "string" ||
    typeof stored.expiresAt !== "number" ||
    (stored.profileId !== undefined && typeof stored.profileId !== "string") ||
    stored.expiresAt * 1000 <= Date.now()
  ) {
    writePendingStepUp(null);
    return null;
  }
  if (profileId !== undefined && stored.profileId !== undefined && stored.profileId !== profileId) {
    writePendingStepUp(null);
    return null;
  }
  if (stored.purpose !== purpose) return null;
  const base: PendingStepUp = {
    requestId: stored.requestId,
    claimSecret: stored.claimSecret,
    purpose: stored.purpose as StepUpPurpose,
    expiresAt: stored.expiresAt,
  };
  return stored.profileId === undefined ? base : { ...base, profileId: stored.profileId };
}

/** Whether this tab has an unexpired emailed step-up wait for `purpose`. */
export function hasPendingStepUp(purpose: StepUpPurpose, profileId?: string): boolean {
  if (typeof sessionStorage === "undefined") return false;
  return storedPendingStepUp(purpose, profileId) !== null;
}
