import { execFileSync } from "node:child_process";

import { ORIGINS } from "../../src/config";

const CIRE_API = new URL("../../../../cire/api/src/", import.meta.url);
const LINKS = new URL("lib/guest-comms-links.ts", CIRE_API).href;
const HASHES = new URL("services/email-suppression.ts", CIRE_API).href;

/**
 * The link an email to a wedding's guest carries, sent to `email` at
 * `sentAtS`, in epoch seconds, for a seat whose address a host gave: cire-api
 * mails a guest only when the guest saves an address, so no email holds one.
 * Sealed by cire-api's
 * own code under the value its dev server uses, in Bun, because Node has no
 * `Uint8Array.toBase64`.
 */
export function cireGuestLink(
  kind: "unsubscribe" | "confirm",
  sent: { weddingId: string; guestId: string; email: string; sentAtS: number },
): string {
  const { weddingId, guestId, email } = sent;
  const script = `
    const links = await import(${JSON.stringify(LINKS)});
    const { hashGuestEmail } = await import(${JSON.stringify(HASHES)});
    const { email, ...seat } = ${JSON.stringify({ weddingId, guestId, email })};
    const keys = await links.deriveGuestLinkKeys(links.LOCAL_GUEST_LINK_SECRET);
    const token = await links.sealGuestLink(keys.${kind}, {
      ...seat,
      emailHash: await hashGuestEmail(seat.weddingId, email),
      osnAccountId: null,
      sentAt: Temporal.Instant.fromEpochMilliseconds(${sent.sentAtS * 1000}),
    });
    process.stdout.write(links.guestLinkUrl(${JSON.stringify(ORIGINS.cireApi)}, "${kind}", token));
  `;
  return execFileSync("bun", ["-e", script], { encoding: "utf8" });
}
