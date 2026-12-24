/** What {@link buildInviteMessage} writes one household's invite from. */
export interface InviteMessage {
  readonly weddingName: string;
  /** The household's own claim code. */
  readonly familyCode: string;
  readonly weddingSlug: string;
  /** The guest site's origin, with no slash at its end. It is used as it is given. */
  readonly webOrigin: string;
  /** The line the wedding's hosts wrote, if they did. */
  readonly customMessage?: string | null;
}

/** A wedding's invitation page: one fixed path, the slug in the query string. */
export const invitationPageUrl = (webOrigin: string, weddingSlug: string): string =>
  `${webOrigin}/cire/invite?slug=${encodeURIComponent(weddingSlug)}`;

/** The first line of an invite: the hosts' own, trimmed, or the usual one where it is blank. */
export const inviteOpeningLine = (weddingName: string, customMessage?: string | null): string =>
  customMessage?.trim() || `You're invited to ${weddingName}! View your invitation and RSVP below.`;

/**
 * The invite one household gets, whether a host copies it or Cire emails it. A
 * fixed three-line shape that carries nothing of the household but its code:
 *
 *   {message}
 *   {invitation page}
 *   Your invitation code: {familyCode}
 *
 * Line 1 is the hosts' `customMessage`, or the usual words. Line 2 is the
 * wedding's invitation page. Line 3 is the household's claim code, under the
 * words the guest site's own field uses (`Invitation code`), so a guest who has
 * never seen the product knows what the string is for; they type it on that page.
 * Lines 2 and 3 follow whatever the hosts wrote, so their own line never costs a
 * guest the code.
 */
export const buildInviteMessage = ({
  weddingName,
  familyCode,
  weddingSlug,
  webOrigin,
  customMessage,
}: InviteMessage): string =>
  `${inviteOpeningLine(weddingName, customMessage)}\n${invitationPageUrl(webOrigin, weddingSlug)}\nYour invitation code: ${familyCode}`;
