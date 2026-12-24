import type { EmailChangeRequest } from "@osn/client";
import { epochMilliseconds } from "@shared/temporal/now";

import { EMAIL_CHANGE_PENDING_KEY } from "./pending-waits";

export type PendingEmailChangePhase = "check_email" | "confirmed" | "step_up";

/**
 * The email-change request this tab waits on: the request, the new address, and
 * which phase the flow reached. Not its pairing number, which is never stored:
 * the view holds it in memory, and a reloaded tab gets it back from its first poll.
 */
export interface PendingEmailChange extends Omit<EmailChangeRequest, "pairingCode"> {
  readonly email: string;
  readonly phase: PendingEmailChangePhase;
  /** The profile that was active as the change began; a form on another never resumes it. */
  readonly profileId?: string;
}

function isPhase(value: unknown): value is PendingEmailChangePhase {
  return value === "check_email" || value === "confirmed" || value === "step_up";
}

/** Per tab, never sent anywhere, never shared with another site. */
export function writeStoredEmailChangeWait(value: PendingEmailChange | null): void {
  try {
    if (value === null) sessionStorage.removeItem(EMAIL_CHANGE_PENDING_KEY);
    else sessionStorage.setItem(EMAIL_CHANGE_PENDING_KEY, JSON.stringify(value));
  } catch {}
}

/**
 * The stored wait, when it is whole, has not expired and began under
 * `profileId`; clears one that is broken, expired or another profile's. A
 * wait stored with no profile matches only a form that gives none.
 */
export function storedEmailChangeWait(profileId?: string): PendingEmailChange | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(EMAIL_CHANGE_PENDING_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  let stored: Partial<PendingEmailChange> | null = null;
  try {
    stored = JSON.parse(raw) as Partial<PendingEmailChange>;
  } catch {
    writeStoredEmailChangeWait(null);
    return null;
  }
  if (
    !stored ||
    typeof stored.requestId !== "string" ||
    typeof stored.claimSecret !== "string" ||
    typeof stored.email !== "string" ||
    typeof stored.expiresAt !== "number" ||
    !isPhase(stored.phase) ||
    (stored.profileId !== undefined && typeof stored.profileId !== "string") ||
    stored.expiresAt * 1000 <= epochMilliseconds()
  ) {
    writeStoredEmailChangeWait(null);
    return null;
  }
  if (stored.profileId !== profileId) {
    if (profileId !== undefined) writeStoredEmailChangeWait(null);
    return null;
  }
  const base: PendingEmailChange = {
    requestId: stored.requestId,
    claimSecret: stored.claimSecret,
    email: stored.email,
    expiresAt: stored.expiresAt,
    phase: stored.phase,
  };
  return stored.profileId === undefined ? base : { ...base, profileId: stored.profileId };
}
