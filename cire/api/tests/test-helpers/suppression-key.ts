import type { emailSuppressions } from "@cire/db";

import { addressKey, mailboxKey, seatStopKey } from "../../src/services/email-suppression";

/**
 * The key a suppression row of `reason` has for an address's hash. An
 * `account_stopped` row that names a seat is of that seat's own address, and one
 * under no seat is taken to be of the account's.
 */
export const suppressionKey = (
  reason: typeof emailSuppressions.$inferInsert.reason,
  guestId: string | null,
): ((hash: string) => string) => {
  if (reason === "unsubscribed") return mailboxKey;
  if (reason !== "account_stopped") return addressKey;
  return guestId === null ? mailboxKey : seatStopKey;
};
