import { emailButtonWithUrl, emailEscape, emailFrame } from "./button";
import { type GuestMailFrame, guestFooter, oneLine } from "./guest-frame";
import type { RenderedEmail } from "./index";

/** The invitation a wedding's hosts send one of its households. */
export interface GuestInviteData extends GuestMailFrame {
  /** The line the hosts wrote, or the usual one. */
  readonly message: string;
  /** The wedding's invitation page. */
  readonly invitationUrl: string;
  /** This household's own claim code, which opens the invitation on that page. */
  readonly familyCode: string;
}

/**
 * The invitation, as the hosts would paste it themselves: their line, the page
 * and the household's code. The hosts chose this household and say they may write
 * to its addresses, so the wedding's name and their words are shown as they typed
 * them. An email to an address nobody vouched for shows less (`plainName`).
 */
export function renderGuestInvite(data: GuestInviteData): RenderedEmail {
  const message = data.message.replaceAll(/\r\n?/g, "\n");
  const invitationUrl = data.invitationUrl.replaceAll(/[\r\n]+/g, "");
  const stranger =
    "If this is not your wedding invitation, someone may have typed your address by mistake. The link below stops these emails.";
  const footer = guestFooter(data);

  const text = [
    message,
    invitationUrl,
    `Your invitation code: ${data.familyCode}`,
    "",
    stranger,
    "",
    ...footer.text,
  ].join("\n");

  const html = emailFrame(
    `<p>${emailEscape(message).replaceAll("\n", "<br>")}</p>` +
      emailButtonWithUrl(invitationUrl, "Open the invitation") +
      `<p>Your invitation code: <strong>${emailEscape(data.familyCode)}</strong></p>` +
      `<p style="color:#666">${emailEscape(stranger)}</p>` +
      footer.html,
  );

  return {
    subject: `You're invited to ${oneLine(data.weddingName)}`,
    text,
    html,
    headers: footer.headers,
  };
}
