import type { VendorInviteTags } from "../../src/lib/vendor-invite-tags";

/** A secret as long as a deployed tier's, for an app whose vendor invites send. */
export const VENDOR_INVITE_SECRET = "x".repeat(40);

/** The tags of a mailbox and an organiser that `name` alone sets apart, for a caller of the service. */
export const inviteTags = (name = "any"): VendorInviteTags => ({
  mailbox: `mailbox-${name}`,
  organiser: `organiser-${name}`,
});
