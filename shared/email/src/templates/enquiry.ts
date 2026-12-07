/**
 * Enquiry email templates.
 *
 * Three transactional templates for the enquiry thread flow:
 *   - enquiry-new:   sent to vendor when a couple sends a new enquiry; the
 *                    email-only form is the whole enquiry, for a vendor with
 *                    no Cire subscription
 *   - enquiry-reply: sent to the other party when someone replies in a thread
 *   - enquiry-quote: sent to the couple when a vendor attaches a quote
 */

import type { RenderedEmail } from "./index";

const esc = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const wrap = (bodyHtml: string): string =>
  `<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;max-width:480px;margin:0 auto;padding:24px">${bodyHtml}</body></html>`;

/** An enquiry that opens, or waits to open, as a thread in Cire. */
export interface EnquiryNewThreadData {
  readonly emailOnly?: false;
  readonly vendorName: string;
  readonly weddingName: string;
  readonly message: string;
  readonly threadUrl: string;
  readonly unclaimed: boolean;
  readonly claimUrl?: string;
}

/**
 * An enquiry to a vendor without a Cire subscription: the whole enquiry is
 * this email, with no link into Cire. It carries the couple's name (the
 * wedding's display name) and their message. With `coupleEmail` it also
 * carries their address, so the vendor can answer them directly; without it
 * the email says their contact details are not included and asks the vendor
 * to subscribe, to reply in Cire.
 */
export interface EnquiryNewEmailOnlyData {
  readonly emailOnly: true;
  readonly vendorName: string;
  readonly weddingName: string;
  readonly message: string;
  readonly coupleEmail?: string;
}

export type EnquiryNewData = EnquiryNewThreadData | EnquiryNewEmailOnlyData;

const NO_ADDRESS_LINE =
  "This email does not include their contact details. Subscribe to Cire Vendor Pro to reply to couples in Cire: their enquiries then open as conversations there.";

function renderEnquiryNewEmailOnly(data: EnquiryNewEmailOnlyData): RenderedEmail {
  const subject = `New enquiry from ${data.weddingName}`;
  const address = data.coupleEmail;
  const replyText =
    address === undefined
      ? [NO_ADDRESS_LINE]
      : [
          `Reply to them at ${address}. Replying to this email reaches them too.`,
          ``,
          `With a Cire Vendor Pro subscription, enquiries like this one open as conversations in Cire.`,
        ];
  const text = [
    `Hi ${data.vendorName},`,
    ``,
    `${data.weddingName} sent you an enquiry on Cire Weddings:`,
    ``,
    data.message,
    ``,
    ...replyText,
    ``,
    `— Cire Weddings`,
  ].join("\n");
  const replyHtml =
    address === undefined
      ? `<p>${esc(NO_ADDRESS_LINE)}</p>`
      : `<p>Reply to them at <strong>${esc(address)}</strong>. Replying to this email reaches them too.</p>` +
        `<p style="color:#666;font-size:13px">With a Cire Vendor Pro subscription, enquiries like this one open as conversations in Cire.</p>`;
  const html = wrap(
    `<h2>New enquiry from ${esc(data.weddingName)}</h2>` +
      `<p>Hi ${esc(data.vendorName)},</p>` +
      `<p>${esc(data.weddingName)} sent you an enquiry on Cire Weddings:</p>` +
      `<blockquote>${esc(data.message)}</blockquote>` +
      replyHtml,
  );
  return { subject, text, html };
}

export function renderEnquiryNew(data: EnquiryNewData): RenderedEmail {
  if (data.emailOnly === true) return renderEnquiryNewEmailOnly(data);
  const subject = `New enquiry from ${data.weddingName}`;
  const claimTextBlock =
    data.unclaimed && data.claimUrl
      ? [``, `Claim your listing to reply and manage your enquiries:`, data.claimUrl]
      : [``, `Reply to this enquiry:`, data.threadUrl];
  const text = [
    `Hi ${data.vendorName},`,
    ``,
    `${data.weddingName} sent you an enquiry on Cire Weddings:`,
    ``,
    data.message,
    ...claimTextBlock,
    ``,
    `— Cire Weddings`,
  ].join("\n");
  const claimHtmlBlock =
    data.unclaimed && data.claimUrl
      ? `<p>Claim your listing to reply and manage your enquiries:</p><p><a href="${esc(data.claimUrl)}">Claim your listing</a></p>`
      : `<p><a href="${esc(data.threadUrl)}">Reply to this enquiry</a></p>`;
  const html = wrap(
    `<h2>New enquiry from ${esc(data.weddingName)}</h2>` +
      `<p>Hi ${esc(data.vendorName)},</p>` +
      `<p>${esc(data.weddingName)} sent you an enquiry on Cire Weddings:</p>` +
      `<blockquote>${esc(data.message)}</blockquote>` +
      claimHtmlBlock,
  );
  return { subject, text, html };
}

export interface EnquiryReplyData {
  readonly recipientName: string;
  readonly senderName: string;
  readonly message: string;
  readonly threadUrl: string;
}

export function renderEnquiryReply(data: EnquiryReplyData): RenderedEmail {
  const subject = `New reply from ${data.senderName}`;
  const text = [
    `Hi ${data.recipientName},`,
    ``,
    `${data.senderName} replied to your enquiry thread:`,
    ``,
    data.message,
    ``,
    `View the thread: ${data.threadUrl}`,
    ``,
    `— Cire Weddings`,
  ].join("\n");
  const html = wrap(
    `<h2>New reply from ${esc(data.senderName)}</h2>` +
      `<p>Hi ${esc(data.recipientName)},</p>` +
      `<blockquote>${esc(data.message)}</blockquote>` +
      `<p><a href="${esc(data.threadUrl)}">View the thread</a></p>`,
  );
  return { subject, text, html };
}

export interface EnquiryQuoteData {
  readonly vendorName: string;
  readonly amountFormatted: string;
  readonly note?: string;
  readonly threadUrl: string;
}

export function renderEnquiryQuote(data: EnquiryQuoteData): RenderedEmail {
  const subject = `You received a quote from ${data.vendorName}`;
  const text = [
    `${data.vendorName} sent you a quote: ${data.amountFormatted}`,
    ...(data.note ? [``, data.note] : []),
    ``,
    `View the quote: ${data.threadUrl}`,
    ``,
    `This quote is informational — no booking or payment happens on Cire.`,
    ``,
    `— Cire Weddings`,
  ].join("\n");
  const html = wrap(
    `<h2>You received a quote from ${esc(data.vendorName)}</h2>` +
      `<p><strong>${esc(data.amountFormatted)}</strong></p>` +
      (data.note ? `<blockquote>${esc(data.note)}</blockquote>` : ``) +
      `<p><a href="${esc(data.threadUrl)}">View the quote</a></p>` +
      `<p style="color:#666;font-size:13px">This quote is informational — no booking or payment happens on Cire.</p>`,
  );
  return { subject, text, html };
}
