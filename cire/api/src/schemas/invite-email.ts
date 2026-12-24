import { Schema } from "effect";

import { MAX_ROWS } from "./import";

const MAX_ID_LENGTH = 64;

const FamilyId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ID_LENGTH));

/** `POST …/invite-email/preview`: every household of the wedding, or the ones a host picked. */
export const InviteEmailPreviewBody = Schema.Struct({
  households: Schema.Union([
    Schema.Literal("all"),
    Schema.Array(FamilyId).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ROWS)),
  ]),
});
export type InviteEmailPreviewBody = Schema.Schema.Type<typeof InviteEmailPreviewBody>;
