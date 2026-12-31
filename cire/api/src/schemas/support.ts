import { Schema } from "effect";

import { SUPPORT_SENDERS } from "../lib/support-worker";

/** The portal a person asks from: `?as=` on `GET /api/support` and `GET /api/support/tickets`. */
export const SupportPortal = Schema.Struct({ as: Schema.Literals(SUPPORT_SENDERS) });

const WRITING = {
  expectedProfile: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
};

/**
 * The body of `POST /api/support/tickets/:id/close`, and a part of every other
 * write. `expectedProfile` is the profile the page was opened for. It only
 * refuses: who is asking comes from the session, and a write from a page opened
 * for someone else goes no further.
 */
export const SupportWriteBody = Schema.Struct(WRITING);

/**
 * The body of `POST /api/support/tickets/:id/messages`. `sendKey` is the
 * browser's own random key, of 1 to 256 characters, and reaches the support
 * Worker as it is: sent again on the same ticket, it adds nothing. The Worker
 * holds the rule on how long the text may be.
 */
export const SupportMessageBody = Schema.Struct({
  ...WRITING,
  sendKey: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
  text: Schema.String,
});

const OPENING = {
  ...SupportMessageBody.fields,
  page: Schema.String,
  reason: Schema.optional(Schema.Literal("plan_full")),
  replyTo: Schema.optional(Schema.String),
};

/**
 * The body of `POST /api/support/tickets`. A host may name a wedding and a
 * vendor an organisation, and neither the other's. A key it does not list, such
 * as a name for either, is dropped. `sendKey` is the browser's own again, and
 * the support Worker gets `openingKey` in its place. The Worker holds the rules
 * on the text, the page's key and the address.
 */
export const OpenTicketBody = Schema.Union([
  Schema.Struct({
    ...OPENING,
    as: Schema.Literal("host"),
    weddingId: Schema.optional(Schema.String),
    orgId: Schema.optional(Schema.Never),
  }),
  Schema.Struct({
    ...OPENING,
    as: Schema.Literal("vendor"),
    orgId: Schema.optional(Schema.String),
    weddingId: Schema.optional(Schema.Never),
  }),
]);

/** A ticket as its writer's browser gets it. */
export interface SupportTicketView {
  /** What the other calls name the ticket by. */
  readonly id: string;
  /** What a person quotes, such as `CS-7K2M9Q`. It opens nothing. */
  readonly reference: string;
  /** `new` waits for support, `answered` has its answer, `closed` is closed by either side. */
  readonly status: "new" | "answered" | "closed";
  readonly about: {
    /** The key of the page it was sent from. */
    readonly page: string;
    /** The wedding or the listing it is about, by the name cire held when it was sent. */
    readonly subject?: { readonly id: string; readonly name: string } | undefined;
    readonly reason?: "plan_full" | undefined;
  };
  /** When it was begun, in Unix milliseconds. */
  readonly createdAt: number;
  /** When either side last wrote on it, in Unix milliseconds. */
  readonly lastMessageAt: number;
}

/** A ticket in its writer's list. */
export interface ListedSupportTicketView extends SupportTicketView {
  /** Whether it has an answer the person has not opened. */
  readonly unread: boolean;
}

/** One message of a ticket, oldest first in its list. */
export interface SupportMessageView {
  readonly id: string;
  /** `customer` is the person who reads this, `support` the answer. */
  readonly author: "customer" | "support";
  readonly text: string;
  /** In Unix milliseconds. */
  readonly createdAt: number;
}
