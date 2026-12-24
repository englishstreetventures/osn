import { emailButtonWithUrl, emailEscape, emailFrame } from "./button";
import { type GuestMailFrame, guestFooter, plainFooterReason, plainName } from "./guest-frame";
import type { RenderedEmail } from "./index";

/** The email that says a wedding's guest saved an address on their invitation. */
export interface GuestAddressSavedData extends GuestMailFrame {
  /** The wedding's invitation page, or null to leave the link out. It must hold no household's code. */
  readonly invitationUrl: string | null;
}

/**
 * The first email to an address a guest has just saved. Nobody has checked that
 * the address is theirs, so it shows the wedding's {@link plainName} or neutral
 * words, and nothing of the guest or their household.
 */
export function renderGuestAddressSaved(data: GuestAddressSavedData): RenderedEmail {
  const name = plainName(data.weddingName);
  const wedding = name ?? "a wedding on Cire";
  const subject = `Your email is saved for ${wedding}`;
  const invitationUrl = data.invitationUrl?.replaceAll(/[\r\n]+/g, "") ?? null;
  const lead = `A guest of ${wedding} saved their email address on the invitation. News about the wedding comes here from now on: save-the-dates, the invitation and reminders.`;
  const stranger =
    "If this is not your wedding invitation, someone may have typed your address by mistake. The link below stops these emails.";
  const footer = guestFooter(data, plainFooterReason(name));

  const text = [
    "Hello,",
    "",
    lead,
    "",
    ...(invitationUrl === null ? [] : [`Open the invitation: ${invitationUrl}`, ""]),
    stranger,
    "",
    ...footer.text,
  ].join("\n");

  const html = emailFrame(
    `<h2>Your email is saved</h2>` +
      `<p>Hello,</p>` +
      `<p>${emailEscape(lead)}</p>` +
      (invitationUrl === null ? "" : emailButtonWithUrl(invitationUrl, "Open the invitation")) +
      `<p style="color:#666">${emailEscape(stranger)}</p>` +
      footer.html,
  );

  return { subject, text, html, headers: footer.headers };
}
