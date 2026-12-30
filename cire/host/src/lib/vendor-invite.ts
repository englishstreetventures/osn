import { parseGuestEmail } from "@cire/guest-email";

import { editRefusal } from "./row-edits";

/** What a vendor's invite panel sends: a first listing, or the invite alone. */
export type InviteKind = "list" | "again";

/** What went wrong with a send, in words, and how the form draws them. */
export interface InviteRefusal {
  readonly words: string;
  readonly tone: "warn" | "danger";
}

/** The invite panel under a vendor's row. */
export interface InvitePanel {
  readonly vendorId: string;
  /** What the panel opened to send. The form follows the row: {@link inviteKind}. */
  readonly opened: InviteKind;
  /** What went wrong with the last send. */
  readonly refusal: InviteRefusal | null;
  /** What the panel says once an invite has gone, in place of the form. */
  readonly sent: string | null;
}

/** How long a listing or an invite may go unanswered before its vendor's next write goes. */
export const INVITE_TIMEOUT_MS = 30_000;

/** What the next press sends: the invite alone once the vendor's row has an address to send to. */
export const inviteKind = (opened: InviteKind, inviteEmail?: string | null): InviteKind =>
  inviteEmail ? "again" : opened;

const refused = (words: string): InviteRefusal => ({ words, tone: "danger" });

const LIMIT_WORDS =
  "This vendor has had five invites in 24 hours, counting any that did not send. Try again later.";

const DAY_LIMIT_WORDS =
  "Cire limits how many vendor invites go out in a day, from you, from your wedding and to one address. Try again tomorrow.";

/** A refusal as cire-api answers it. */
export interface RefusalAnswer {
  readonly error?: string;
  /** Past a limit on invites, whether the listing took the new address all the same. */
  readonly addressChanged?: boolean;
}

/** Why cire-api turned a listing or an invite to `to` down, or `status` 0 for no answer at all. */
export function inviteRefusal(
  kind: InviteKind,
  to: string,
  status: number,
  { error, addressChanged }: RefusalAnswer = {},
): InviteRefusal {
  if (error === "invite_limit" || error === "invite_day_limit") {
    const words = error === "invite_limit" ? LIMIT_WORDS : DAY_LIMIT_WORDS;
    return refused(
      addressChanged ? `${words} The link sent to the old address has stopped working.` : words,
    );
  }
  if (status === 429) return refused("Too many tries for now. Wait a minute, then try again.");
  if (status === 400 && parseGuestEmail(to) === null)
    return refused("That email address doesn't look right. Check it, then try again.");
  if (status === 404) return refused(editRefusal(status, "vendor"));
  if (kind === "list")
    return refused(
      status === 409
        ? "This vendor is already listed."
        : "Couldn't list that vendor in the directory. Try again.",
    );
  return refused(
    status === 409
      ? "This vendor can't be invited again. They may have claimed the listing."
      : "Couldn't send that invite. Try again.",
  );
}

/** What the form says when no answer came in {@link INVITE_TIMEOUT_MS}: the send may have worked. */
export const noAnswer = (kind: InviteKind): InviteRefusal =>
  refused(
    kind === "list"
      ? "No answer came, so the vendor may be listed and the invite may have gone. Ask the vendor before you send another."
      : "No answer came, so the invite may have gone. Ask the vendor before you send another.",
  );

/** What the form says when the server did its part and the email did not go: a warning where a listing was made. */
export const notSent = (kind: InviteKind, to: string): InviteRefusal =>
  kind === "list"
    ? {
        words: `Listed, but the claim invite to ${to} did not send. Try again.`,
        tone: "warn",
      }
    : refused(`The invite to ${to} did not send. Try again.`);

/** What the panel says once the invite has gone. */
export const inviteSent = (kind: InviteKind, name: string, to: string): string =>
  kind === "list"
    ? `Listed! We emailed ${name} a link to claim it at ${to}.`
    : `We emailed ${name} a new link to claim their listing at ${to}.`;

/** The words on the button that sends, while it waits and while its send is out. */
export function sendLabel(kind: InviteKind, out: boolean): string {
  if (kind === "again") return out ? "Sending…" : "Send invite";
  return out ? "Listing…" : "List + invite";
}
