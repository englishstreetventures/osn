import { editRefusal } from "./row-edits";

/** What a vendor's invite panel sends: a first listing, or the invite alone. */
export type InviteKind = "list" | "again";

/** The invite panel under a vendor's row. */
export interface InvitePanel {
  readonly vendorId: string;
  readonly kind: InviteKind;
  readonly address: string;
  /** Why the last send came to nothing, in words for the form. */
  readonly refusal: string | null;
  /** Where the invite went, once one has gone. */
  readonly sent: { readonly kind: InviteKind; readonly to: string } | null;
}

/** Why cire-api turned a listing or an invite down, or `status` 0 for no answer at all. */
export function inviteRefusal(kind: InviteKind, status: number, code?: string): string {
  if (code === "invite_limit")
    return "This vendor has had as many invites as one can get in a day. Try again tomorrow.";
  if (status === 429) return "Too many tries for now. Wait a minute, then try again.";
  if (status === 404) return editRefusal(status, "vendor");
  if (kind === "list")
    return status === 409
      ? "This vendor is already listed."
      : "Couldn't list that vendor in the directory.";
  return status === 409
    ? "This vendor can't be invited again. They may have claimed the listing."
    : "Couldn't send that invite. Try again.";
}

/** What the form says when the server did its part and the email did not go. */
export const notSent = (kind: InviteKind, to: string): string =>
  kind === "list"
    ? `Listed, but the claim invite to ${to} did not send.`
    : `The invite to ${to} did not send. Try again.`;
