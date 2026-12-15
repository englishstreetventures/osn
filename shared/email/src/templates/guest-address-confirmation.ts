import { emailButtonWithUrl, emailEscape, emailFrame } from "./button";
import { type GuestMailFrame, guestFooter, readsAsLink, weddingPhrase } from "./guest-frame";
import type { RenderedEmail } from "./index";

/** The email that asks a guest to confirm their address before any other guest email. */
export interface GuestAddressConfirmationData extends GuestMailFrame {
  /** A link that confirms the address for this wedding without signing in. */
  readonly confirmUrl: string;
}

const SUBJECT_NAME_MAX = 60;

const shortened = (name: string): string => {
  const characters = [...name];
  return characters.length <= SUBJECT_NAME_MAX
    ? name
    : `${characters.slice(0, SUBJECT_NAME_MAX - 1).join("")}…`;
};

/**
 * The one guest email that goes to an address nobody has confirmed, so it
 * carries no host's link: a wedding name that reads as one ({@link readsAsLink})
 * is left out for neutral words. The subject shows at most 60 characters of it.
 */
export function renderGuestAddressConfirmation(data: GuestAddressConfirmationData): RenderedEmail {
  const unnamed = readsAsLink(data.weddingName);
  const wedding = unnamed ? "a wedding on Cire" : weddingPhrase(data.weddingName);
  const subject = `Confirm your email for ${unnamed ? wedding : weddingPhrase(shortened(data.weddingName))}`;
  const confirmUrl = data.confirmUrl.replaceAll(/[\r\n]+/g, "");
  const lead = `${unnamed ? "A wedding on Cire" : wedding} sends its news by email: save-the-dates, the invitation and reminders. Before we send any of it, please confirm this is your address.`;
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
