import { emailButtonWithUrl, emailEscape, emailFrame } from "./button";
import { type GuestMailFrame, guestFooter, weddingPhrase } from "./guest-frame";
import type { RenderedEmail } from "./index";

/** The email that asks a guest to confirm their address before any other guest email. */
export interface GuestAddressConfirmationData extends GuestMailFrame {
  /** A link that confirms the address for this wedding without signing in. */
  readonly confirmUrl: string;
}

const SHOWN_NAME_MAX = 60;
const SHOWN_DIGITS_MAX = 4;

const NEVER_SHOWN =
  /[\p{C}\p{Default_Ignorable_Code_Point}\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}⃣]/gu;
const PLAIN_NAME = /^(?:[\p{L}\p{M}\p{Nd} &+'’\-–,()]|\.(?= |$))+$/u;

function plainName(weddingName: string): string | null {
  const name = weddingName
    .normalize("NFKC")
    .replaceAll(/\s+/gu, " ")
    .replaceAll(NEVER_SHOWN, "")
    .replaceAll(/ {2,}/g, " ")
    .trim();
  const plain =
    PLAIN_NAME.test(name) &&
    /\p{L}/u.test(name) &&
    [...name].length <= SHOWN_NAME_MAX &&
    (name.match(/\p{Nd}/gu) ?? []).length <= SHOWN_DIGITS_MAX;
  return plain ? name : null;
}

/**
 * The one guest email that goes to an address nobody has confirmed, so the
 * hosts' words in it are no more than a plain name: any other wedding name
 * gives way to neutral words, in the subject, the body and the footer alike.
 *
 * Emoji and characters nobody sees are taken out of the name first, and what is
 * left is both what is judged and what is shown. It is plain when it holds only
 * letters of any script, digits, spaces and `& + ' ’ - – , . ( )`, with a full
 * stop only at the end of a word, at most 4 digits and 60 characters, and at
 * least one letter: so never an address to follow, write to or ring.
 */
export function renderGuestAddressConfirmation(data: GuestAddressConfirmationData): RenderedEmail {
  const name = plainName(data.weddingName);
  const wedding = name === null ? "a wedding on Cire" : weddingPhrase(name);
  const subject = `Confirm your email for ${wedding}`;
  const confirmUrl = data.confirmUrl.replaceAll(/[\r\n]+/g, "");
  const lead = `${name === null ? "A wedding on Cire" : wedding} sends its news by email: save-the-dates, the invitation and reminders. Before we send any of it, please confirm this is your address.`;
  const ignore =
    "If you were not expecting this, you need do nothing: we will not send this wedding's emails here unless you confirm. We ask three times at most, at least a week apart. Only someone saving this address on the invitation starts that count again.";
  const footer = guestFooter(data, wedding);

  const text = [
    "Hello,",
    "",
    lead,
    "",
    `Confirm my email: ${confirmUrl}`,
    "",
    ignore,
    "",
    ...footer.text,
  ].join("\n");

  const html = emailFrame(
    `<h2>Confirm your email</h2>` +
      `<p>Hello,</p>` +
      `<p>${emailEscape(lead)}</p>` +
      emailButtonWithUrl(confirmUrl, "Confirm my email") +
      `<p>${emailEscape(ignore)}</p>` +
      footer.html,
  );

  return { subject, text, html, headers: footer.headers };
}
