import { UNKNOWN_DEVICE } from "../../lib/ua-label";

/**
 * What the enrolment knows about the device that made a new passkey, as the
 * browser reported it. None of it is signed and all of it is optional: the
 * name only picks among fixed words.
 */
export interface EnrollingDevice {
  /** `authenticatorAttachment` from the registration response. */
  readonly attachment?: string | null;
  /** The new credential's transports, as the response listed them. */
  readonly transports?: readonly string[] | null;
  /** `deriveUaLabel` of the request's User-Agent ("Safari on iOS"). */
  readonly uaLabel?: string | null;
}

/**
 * The name a new passkey gets until its owner renames it, so two passkeys on
 * one account never share a default name.
 *
 * An authenticator that lives off the device (`cross-platform`) is named by
 * its kind, since the User-Agent names the browser that ran the ceremony and
 * not the key: a phone used over QR ("Phone or tablet", the `hybrid`
 * transport), or anything else ("Security key"). Otherwise the browser and
 * system ("Chrome on Windows"), and "Passkey" when the User-Agent named
 * neither. A name the account already holds takes the first free number:
 * "Chrome on Windows #2". Every result is one of these fixed words plus a
 * number, never text the caller wrote, and at most 64 characters.
 *
 * `taken` is the account's other passkeys' names. A rename may still give two
 * passkeys one name; only the default is kept apart.
 */
export function defaultPasskeyLabel(device: EnrollingDevice, taken: ReadonlySet<string>): string {
  const base = baseName(device);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const numbered = `${base} #${n}`;
    if (!taken.has(numbered)) return numbered;
  }
}

function baseName({ attachment, transports, uaLabel }: EnrollingDevice): string {
  if (attachment === "cross-platform") {
    return transports?.includes("hybrid") ? "Phone or tablet" : "Security key";
  }
  if (uaLabel && uaLabel !== UNKNOWN_DEVICE) return uaLabel;
  return "Passkey";
}
