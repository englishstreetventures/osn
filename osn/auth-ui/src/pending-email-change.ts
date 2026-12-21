import type { EmailChangeRequest } from "@osn/client";

export type PendingEmailChangePhase = "check_email" | "confirmed" | "step_up";

/**
 * The email-change request this tab waits on: the request, the new address, and
 * which phase the flow reached. Not its pairing number, which is never stored:
 * the view holds it in memory, and a reloaded tab gets it back from its first poll.
 */
export interface PendingEmailChange extends Omit<EmailChangeRequest, "pairingCode"> {
  readonly email: string;
  readonly phase: PendingEmailChangePhase;
}

/** Per tab, never sent anywhere, never shared with another site. */
export const EMAIL_CHANGE_PENDING_KEY = "osn.email_change.pending";

function isPhase(value: unknown): value is PendingEmailChangePhase {
  return value === "check_email" || value === "confirmed" || value === "step_up";
}

export function writePendingEmailChange(value: PendingEmailChange | null): void {
  try {
    if (value === null) sessionStorage.removeItem(EMAIL_CHANGE_PENDING_KEY);
    else sessionStorage.setItem(EMAIL_CHANGE_PENDING_KEY, JSON.stringify(value));
  } catch {}
}

/** Clears any pending email-change wait stored for this tab (e.g. on sign-out or sign-in). */
export function clearPendingEmailChange(): void {
  writePendingEmailChange(null);
}

/** The stored email-change wait, when it is whole and unexpired; clears one that is not. */
export function storedPendingEmailChange(): PendingEmailChange | null {
  let stored: Partial<PendingEmailChange> | null = null;
  try {
    const raw = sessionStorage.getItem(EMAIL_CHANGE_PENDING_KEY);
    stored = raw === null ? null : (JSON.parse(raw) as Partial<PendingEmailChange>);
  } catch {
    stored = null;
  }
  if (
    !stored ||
    typeof stored.requestId !== "string" ||
    typeof stored.claimSecret !== "string" ||
    typeof stored.email !== "string" ||
    typeof stored.expiresAt !== "number" ||
    !isPhase(stored.phase) ||
    stored.expiresAt * 1000 <= Date.now()
  ) {
    if (stored) writePendingEmailChange(null);
    return null;
  }
  return {
    requestId: stored.requestId,
    claimSecret: stored.claimSecret,
    email: stored.email,
    expiresAt: stored.expiresAt,
    phase: stored.phase,
  };
}
