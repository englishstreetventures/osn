import { emailButtonWithUrl, emailEscape, emailFrame } from "./button";
import { type GuestMailFrame, guestFooter } from "./guest-frame";
import type { RenderedEmail } from "./index";

/** The email that asks whether an unsubscribed address may get a wedding's emails again. */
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
 * The one guest email that goes to an address after it was unsubscribed, so the
 * hosts' words in it are no more than a plain name: any other wedding name
 * gives way to neutral words, in the subject, the body and the footer alike.
 * It speaks of the address, not the reader, who may not be the guest.
 *
 * Emoji and characters nobody sees are taken out of the name first, and what is
 * left is both what is judged and what is shown. It is plain when it holds only
 * letters of any script, digits, spaces and `& + ' ’ - – , . ( )`, with a full
 * stop only at the end of a word, at most 4 digits and 60 characters, and at
 * least one letter: so never an address to follow, write to or ring.
 */
export function renderGuestAddressConfirmation(data: GuestAddressConfirmationData): RenderedEmail {
  const name = plainName(data.weddingName);
  const subject = `Confirm your email for ${name ?? "a wedding on Cire"}`;
  const confirmUrl = data.confirmUrl.replaceAll(/[\r\n]+/g, "");
  const stopped =
    name === null ? "the emails of a wedding on Cire" : `the wedding emails for ${name}`;
  const lead = `This address was unsubscribed from ${stopped}. Someone has asked for them to start again: save-the-dates, the invitation and reminders. If you want them here, please confirm this is your address.`;
  const ignore =
    "If you do not want them, ignore this email. Unless you confirm, we send nothing about this wedding here but requests like this one.";
  const footer = guestFooter(
    data,
    name === null
      ? "This email is for a guest of a wedding on Cire."
      : `This email is for a guest of ${name}, which sends its news through Cire Weddings.`,
  );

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
      `<p style="color:#666">${emailEscape(ignore)}</p>` +
      footer.html,
  );

  return { subject, text, html, headers: footer.headers };
}
