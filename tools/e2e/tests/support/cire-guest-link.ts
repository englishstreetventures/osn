import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

import { ORIGINS } from "../../src/config";

const LINKS = new URL("../../../../cire/api/src/lib/guest-comms-links.ts", import.meta.url).href;

/**
 * The link an email to a wedding's guest carries, for the address in their
 * invitation. No flow can read it from an email: cire-api mails guests only
 * when a host sends something, and no host route does yet. Sealed by cire-api's
 * own code under the value its dev server uses, in Bun, because Node has no
 * `Uint8Array.toBase64`.
 */
export function cireGuestLink(
  kind: "unsubscribe" | "confirm",
  seat: { weddingId: string; guestId: string; email: string },
): string {
  const target = {
    weddingId: seat.weddingId,
    guestId: seat.guestId,
    to: {
      address: createHash("sha256").update(`${seat.weddingId}:${seat.email}`).digest("hex"),
    },
  };
  const script = `
    const links = await import(${JSON.stringify(LINKS)});
    const keys = await links.deriveGuestLinkKeys(links.LOCAL_GUEST_LINK_SECRET);
    const token = await links.sealGuestLink(keys.${kind}, ${JSON.stringify(target)});
    process.stdout.write(links.guestLinkUrl(${JSON.stringify(ORIGINS.cireApi)}, "${kind}", token));
  `;
  return execFileSync("bun", ["-e", script], { encoding: "utf8" });
}
