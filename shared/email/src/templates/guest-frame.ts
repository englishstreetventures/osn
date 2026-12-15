import { emailEscape } from "./button";

/**
 * What every email to a wedding's guest carries, whatever it is about. cire's
 * guest comms pipeline fills it for each address; a guest template's data
 * extends it.
 */
export interface GuestMailFrame {
  /** The wedding as the couple named it, e.g. "Ama & Jonah". */
  readonly weddingName: string;
  /**
   * A link that stops this wedding's emails to this address without signing
   * in. Also named in `List-Unsubscribe` and `List-Unsubscribe-Post`
   * (RFC 8058), so a mail client can offer one-click unsubscribe.
   */
  readonly unsubscribeUrl: string;
  /** Cire's guest privacy notice. */
  readonly privacyNoticeUrl: string;
  /**
   * The wedding's hosts gave this address, not the guest: the email says so
   * and links the notice (GDPR Art. 14).
   */
  readonly hostAdded: boolean;
}

/** The fields of {@link GuestMailFrame}, which the pipeline fills. */
export const GUEST_FRAME_FIELDS = [
  "weddingName",
  "unsubscribeUrl",
  "privacyNoticeUrl",
  "hostAdded",
] as const satisfies readonly (keyof GuestMailFrame)[];

/** `text` with every line break turned into a space. */
export const oneLine = (text: string): string => text.replaceAll(/[\r\n]+/g, " ");

const MUTED = "color:#666;font-size:14px";

/** The footer every guest email ends with, and its unsubscribe headers. */
export interface GuestFooter {
  /** The footer's lines of plain text. */
  readonly text: readonly string[];
  /** The footer as HTML. */
  readonly html: string;
  /** `List-Unsubscribe` and `List-Unsubscribe-Post`. */
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * The footer every guest email ends with, as text lines and HTML, and the
 * unsubscribe headers. URLs lose any line break first, so no value can start
 * a new header. `why` says why this address gets the email; by default, that
 * the reader is on the guest list, which holds for any email sent after the
 * address was confirmed.
 */
export function guestFooter(
  frame: GuestMailFrame,
  why = `You are getting this because you are on the guest list for ${oneLine(frame.weddingName)}, which sends its news through Cire Weddings.`,
): GuestFooter {
  const unsubscribeUrl = frame.unsubscribeUrl.replaceAll(/[\r\n]+/g, "");
  const privacyNoticeUrl = frame.privacyNoticeUrl.replaceAll(/[\r\n]+/g, "");
  const added = "The hosts added this address.";
  const text = [
    "--",
    why,
    ...(frame.hostAdded ? [added] : []),
    `Stop emails about this wedding: ${unsubscribeUrl}`,
    `How Cire uses your address: ${privacyNoticeUrl}`,
    "",
    "Cire Weddings",
  ];
  const html =
    `<hr style="border:none;border-top:1px solid #ddd;margin:24px 0">` +
    `<p style="${MUTED}">${emailEscape(why)}${frame.hostAdded ? ` ${emailEscape(added)}` : ""}</p>` +
    `<p style="${MUTED}"><a href="${emailEscape(unsubscribeUrl)}">Stop emails about this wedding</a></p>` +
    `<p style="${MUTED}"><a href="${emailEscape(privacyNoticeUrl)}">How Cire uses your address</a></p>` +
    `<p style="${MUTED}">Cire Weddings</p>`;
  return {
    text,
    html,
    headers: {
      "List-Unsubscribe": `<${unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
