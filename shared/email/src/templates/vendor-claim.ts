import { emailButton, emailEscape } from "./button";
import { plainName } from "./guest-frame";
import type { RenderedEmail } from "./index";

export interface VendorClaimInviteData {
  readonly claimUrl: string;
  /** Who the greeting names, where `plainName` lets it: anyone may have typed it. */
  readonly vendorName: string;
  /** The privacy notice for vendors. */
  readonly noticeUrl: string;
  /** The mailbox that notice gives for questions and requests. */
  readonly contactEmail: string;
}

const wrap = (bodyHtml: string): string =>
  `<!doctype html><html lang="en"><body style="font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;max-width:480px;margin:0 auto;padding:24px">${bodyHtml}</body></html>`;

export function renderVendorClaimInvite(data: VendorClaimInviteData): RenderedEmail {
  const subject = `Claim your listing on Cire Weddings`;
  const name = plainName(data.vendorName);
  const greeting = name === null ? "Hi," : `Hi ${name},`;
  const text = [
    greeting,
    ``,
    `An organiser has created a directory listing for your wedding services on Cire Weddings.`,
    ``,
    `Claim your listing to manage your profile, respond to enquiries, and connect with couples:`,
    ``,
    data.claimUrl,
    ``,
    `If you weren't expecting this or don't offer wedding services, you can safely ignore this message.`,
    ``,
    `How Cire uses your address, and how to have it removed: ${data.noticeUrl}`,
    `Questions: ${data.contactEmail}`,
  ].join("\n");
  const html = wrap(
    `<h2>Claim your listing on Cire Weddings</h2>` +
      `<p>${emailEscape(greeting)}</p>` +
      `<p>An organiser has created a directory listing for your wedding services on Cire Weddings.</p>` +
      `<p>Claim your listing to manage your profile, respond to enquiries, and connect with couples:</p>` +
      emailButton(data.claimUrl, "Claim your listing") +
      `<p style="color:#666;font-size:14px">Or copy this link: ${emailEscape(data.claimUrl)}</p>` +
      `<p style="color:#666;font-size:14px">If you weren't expecting this or don't offer wedding services, you can safely ignore this message.</p>` +
      `<p style="color:#666;font-size:14px"><a href="${emailEscape(data.noticeUrl)}">How Cire uses your address, and how to have it removed</a>. Questions: <a href="mailto:${emailEscape(data.contactEmail)}">${emailEscape(data.contactEmail)}</a></p>`,
  );
  return { subject, text, html };
}
