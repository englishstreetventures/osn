import type { StepUpEmailRequest, StepUpPurpose } from "@osn/client";
import { epochMilliseconds } from "@shared/temporal/now";

import { STEP_UP_PENDING_KEY } from "./pending-waits";

/**
 * The emailed step-up link this tab waits on: the request and its purpose.
 * Not its pairing number, which is never stored: the view holds it in memory,
 * and a reloaded tab gets it back from its first poll.
 */
export interface PendingStepUp extends Omit<StepUpEmailRequest, "pairingCode"> {
  readonly purpose: StepUpPurpose;
  /** The profile that was active as the link was sent; a host on another never resumes it. */
  readonly profileId?: string;
}

/** Per tab, never sent anywhere, never shared with another site. */
export function writeStoredStepUpWait(value: PendingStepUp | null): void {
  try {
    if (value === null) sessionStorage.removeItem(STEP_UP_PENDING_KEY);
    else sessionStorage.setItem(STEP_UP_PENDING_KEY, JSON.stringify(value));
  } catch {}
}

/** Forgets the stored wait when it is `requestId`'s; another request's is left alone. */
export function forgetStoredStepUpWait(requestId: string): void {
  try {
    const raw = sessionStorage.getItem(STEP_UP_PENDING_KEY);
    if (raw === null) return;
    const named = (JSON.parse(raw) as Partial<PendingStepUp> | null)?.requestId;
    if (named === requestId) sessionStorage.removeItem(STEP_UP_PENDING_KEY);
  } catch {}
}

/**
 * The stored wait for `purpose`, when it is whole, has not expired and was
 * sent under `profileId`; clears one that is broken, expired or another
 * profile's. A wait stored with no profile matches only a host that gives none.
 */
export function storedStepUpWait(purpose: StepUpPurpose, profileId?: string): PendingStepUp | null {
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
    writeStoredStepUpWait(null);
    return null;
  }
  if (
    !stored ||
    typeof stored.requestId !== "string" ||
    typeof stored.claimSecret !== "string" ||
    typeof stored.purpose !== "string" ||
    typeof stored.expiresAt !== "number" ||
    (stored.profileId !== undefined && typeof stored.profileId !== "string") ||
    stored.expiresAt * 1000 <= epochMilliseconds()
  ) {
    writeStoredStepUpWait(null);
    return null;
  }
  if (stored.profileId !== profileId) {
    if (profileId !== undefined) writeStoredStepUpWait(null);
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

/**
 * Whether this tab waits on an emailed step-up link for `purpose`, so a host
 * can open its sheet again after a reload and let it resume.
 */
export function hasPendingStepUp(purpose: StepUpPurpose, profileId?: string): boolean {
  if (typeof sessionStorage === "undefined") return false;
  return storedStepUpWait(purpose, profileId) !== null;
}
