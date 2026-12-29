import { Schema } from "effect";

import { MAX_MESSAGE_LENGTH } from "../services/zap-bridge";

/** The most bytes of a body that carries a message: the longest one takes 48 KB with every character escaped. */
export const MAX_ENQUIRY_BODY_BYTES = 64 * 1024;

/** A message someone writes to the other side, in characters zap-api takes. */
export const MessageText = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_MESSAGE_LENGTH),
);

/** The name a portal gives one draft, so that a send tried again stores one message. */
export const MessageKey = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/));

/** One reply in a thread, from either side. */
export const ReplyBody = Schema.Struct({
  message: MessageText,
  key: Schema.optional(MessageKey),
});
