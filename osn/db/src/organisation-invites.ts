/** How long an organisation invite or ownership offer stays open: 30 days, in seconds. */
export const ORGANISATION_INVITE_LIFETIME_SECONDS = 30 * 24 * 60 * 60;

/**
 * The `expires_at` of an invite or offer made at `createdAtSeconds` (Unix
 * seconds). The one place the lifetime is applied: osn-api's invite writes and
 * the E2E rows that stand in for them both call it.
 */
export function organisationInviteExpiresAt(createdAtSeconds: number): number {
  return createdAtSeconds + ORGANISATION_INVITE_LIFETIME_SECONDS;
}
