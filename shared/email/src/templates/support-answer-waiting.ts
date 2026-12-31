import { emailButtonWithUrl, emailEscape as esc, emailFrame } from "./button";
import type { RenderedEmail } from "./index";

/** Tells someone signed in that support has answered. It holds nothing of the ticket or the answer. */
export interface SupportAnswerWaitingData {
  readonly productName: string;
  /** Where they sign in to read it. */
  readonly url: string;
}

export function renderSupportAnswerWaiting(data: SupportAnswerWaitingData): RenderedEmail {
  const { productName, url } = data;
  const lead = `${productName} support has answered your request. Sign in to ${productName} to read the answer.`;
  const why = `The answer isn't in this email, so that only you can read it.`;
  const text = [lead, url, why].join("\n\n");
  const html = emailFrame(
    `<p>${esc(lead)}</p>${emailButtonWithUrl(url, `Open ${productName}`)}<p style="color:#666">${esc(why)}</p>`,
  );
  return { subject: `${productName} support has answered you`, text, html };
}
