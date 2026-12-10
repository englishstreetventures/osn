import { emailButton } from "./button";
import { utcDay } from "./date";
import type { RenderedEmail } from "./index";

/**
 * An invite to join an organisation, to the invited profile's account. Every
 * name in it is a handle: the organisation's name is free text its admins
 * wrote, and the reader may never have agreed to hear from it.
 */
export interface OrganisationInviteData {
  readonly instanceName: string;
  readonly organisationHandle: string;
  /** The reader's profile the invite is for; the account may hold several. */
  readonly invitedHandle: string;
  readonly inviterHandle: string;
  /** The role the invite grants on joining. */
  readonly role: "admin" | "member";
  /** The page that lists the reader's open invites, to join or decline. */
  readonly joinUrl: string;
  /** Unix seconds: the invite is refused from then on. */
  readonly expiresAt: number;
}

/** An offer of an organisation to one of its members, to that member's account. Handles only, as {@link OrganisationInviteData}. */
export interface OrganisationOwnershipOfferData {
  readonly instanceName: string;
  readonly organisationHandle: string;
  /** The reader's profile the organisation is offered to. */
  readonly offeredHandle: string;
  /** The owner who made the offer. */
  readonly ownerHandle: string;
  /** The page that lists the reader's open offers, to accept or decline. */
  readonly acceptUrl: string;
  /** Unix seconds: the offer is refused from then on. */
  readonly expiresAt: number;
}

const esc = (s: string): string =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const wrap = (bodyHtml: string): string =>
  `<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;max-width:480px;margin:0 auto;padding:24px">${bodyHtml}</body></html>`;

const button = (url: string, label: string): string =>
  `${emailButton(url, label)}<p style="color:#666;word-break:break-all">${esc(url)}</p>`;

export function renderOrganisationInvite(data: OrganisationInviteData): RenderedEmail {
  const name = data.instanceName;
  const role = data.role === "admin" ? "an admin" : "a member";
  const lead = `@${data.inviterHandle} invited your profile @${data.invitedHandle} to join @${data.organisationHandle} on ${name} as ${role}.`;
  const how = `To join or decline, sign in to ${name}, switch to @${data.invitedHandle} if it isn't the profile you're using, and open Organisations. The invite is open until ${utcDay(data.expiresAt)}.`;
  const ignore = `Nothing happens unless you join. If you don't know them, ignore this email.`;
  const text = [lead, `${how}\n\n${data.joinUrl}`, ignore].join("\n\n");
  const html = wrap(
    `<h2>You're invited to an organisation on ${esc(name)}</h2><p>${esc(lead)}</p><p>${esc(how)}</p>${button(data.joinUrl, "Open Organisations")}<p style="color:#666">${esc(ignore)}</p>`,
  );
  return { subject: `You're invited to an organisation on ${name}`, text, html };
}

export function renderOrganisationOwnershipOffer(
  data: OrganisationOwnershipOfferData,
): RenderedEmail {
  const name = data.instanceName;
  const lead = `@${data.ownerHandle} offers your profile @${data.offeredHandle} ownership of @${data.organisationHandle} on ${name}.`;
  const what = `If you accept, @${data.offeredHandle} becomes its owner and @${data.ownerHandle} stays an admin. Nothing changes unless you accept.`;
  const how = `To accept or decline, sign in to ${name}, switch to @${data.offeredHandle} if it isn't the profile you're using, and open Organisations. The offer is open until ${utcDay(data.expiresAt)}.`;
  const text = [lead, what, `${how}\n\n${data.acceptUrl}`].join("\n\n");
  const html = wrap(
    `<h2>You're offered an organisation on ${esc(name)}</h2><p>${esc(lead)}</p><p>${esc(what)}</p><p>${esc(how)}</p>${button(data.acceptUrl, "Open Organisations")}`,
  );
  return { subject: `You're offered an organisation on ${name}`, text, html };
}
