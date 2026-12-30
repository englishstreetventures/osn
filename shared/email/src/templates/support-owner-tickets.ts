import { emailButtonWithUrl, emailEscape as esc, emailFrame } from "./button";
import type { RenderedEmail } from "./index";

/** Tells the owner that tickets wait. It holds nothing of any ticket. */
export interface SupportOwnerTicketsData {
  /** The deployment that sent it. All but `production` are named in the subject. */
  readonly env: string;
  readonly inboxUrl: string;
}

/** How the subject of an email to the owner starts. */
export const supportOn = (env: string): string =>
  env === "production" ? "Support" : `Support (${env})`;

export function renderSupportOwnerTickets(data: SupportOwnerTicketsData): RenderedEmail {
  const lead = `Someone is waiting for an answer in the support inbox.`;
  const often = `At most one of these is sent an hour, however many tickets arrive.`;
  const text = [lead, data.inboxUrl, often].join("\n\n");
  const html = emailFrame(
    `<p>${esc(lead)}</p>${emailButtonWithUrl(data.inboxUrl, "Open the inbox")}<p style="color:#666">${esc(often)}</p>`,
  );
  return { subject: `${supportOn(data.env)}: new tickets are waiting`, text, html };
}
