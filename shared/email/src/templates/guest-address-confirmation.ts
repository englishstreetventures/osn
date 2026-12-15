import { emailButtonWithUrl, emailEscape, emailFrame } from "./button";
import { type GuestMailFrame, guestFooter, oneLine } from "./guest-frame";
import type { RenderedEmail } from "./index";

/** The email that asks a guest to confirm their address before any other guest email. */
export interface GuestAddressConfirmationData extends GuestMailFrame {
  /** A link that confirms the address for this wedding without signing in. */
  readonly confirmUrl: string;
}

export function renderGuestAddressConfirmation(data: GuestAddressConfirmationData): RenderedEmail {
  const wedding = oneLine(data.weddingName);
  const subject = `Confirm your email for ${wedding}'s wedding`;
  const confirmUrl = data.confirmUrl.replaceAll(/[\r\n]+/g, "");
  const lead = `${wedding}'s wedding sends its news by email: save-the-dates, the invitation and reminders. Before we send any of it, please confirm this is your address.`;
  const ignore =
    "If you were not expecting this, you need do nothing: we will not send this wedding's emails here unless you confirm. We ask no more than three times in all.";
  const footer = guestFooter(data);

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
