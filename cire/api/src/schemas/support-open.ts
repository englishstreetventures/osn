import { Schema } from "effect";

const OPENING = {
  sendKey: Schema.String.check(Schema.isUUID(4)),
  text: Schema.String,
  replyTo: Schema.String,
  turnstileToken: Schema.optional(Schema.String),
};

/**
 * The body of `POST /api/support/open`. A guest names the invite by its slug
 * and says nothing of who they are. `sendKey` is the browser's own random UUID,
 * as `crypto.randomUUID()` makes one: nobody is signed in to tell two senders
 * apart, so a key that two could share would answer one with the other's
 * ticket. Decode it with `onExcessProperty: "error"`, so a page cannot add a
 * name. The support Worker holds the rules on the text and the address.
 */
export const OpenSupportBody = Schema.Union([
  Schema.Struct({
    ...OPENING,
    from: Schema.Literal("guest"),
    slug: Schema.NonEmptyString,
    page: Schema.Literals(["invite", "gifts"]),
  }),
  Schema.Struct({
    ...OPENING,
    from: Schema.Literal("signed_out"),
    page: Schema.Literals(["help", "sign-in-host", "sign-in-vendor"]),
  }),
]);

/** Who sends: someone on an invite, or someone on the marketing site. */
export type OpenSupportSender = (typeof OpenSupportBody)["Type"]["from"];
