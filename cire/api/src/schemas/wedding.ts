import { Schema } from "effect";

import { MAX_DISPLAY_NAME } from "../lib/slug";

const CodeStyle = Schema.Literals(["simple", "secure"]);
type CodeStyle = Schema.Schema.Type<typeof CodeStyle>;

/**
 * Body for `POST /api/organiser/weddings`. The owner is taken from the verified
 * OSN token upstream — never from the request — so the only inputs are the human
 * display name (trimmed, non-empty, length-capped) and an optional claim-code
 * `codeStyle` (default `secure` applied in the service when omitted).
 */
export const CreateWeddingBody = Schema.Struct({
  displayName: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_DISPLAY_NAME)),
  codeStyle: Schema.optional(CodeStyle),
});
export type CreateWeddingBody = Schema.Schema.Type<typeof CreateWeddingBody>;

/**
 * Body for `POST /api/organiser/weddings/:weddingId/remint`. The only input is
 * the target `codeStyle` — the wedding + caller come from the path + verified
 * token. Reminting rotates every guest family's claim code onto this style.
 */
export const RemintBody = Schema.Struct({
  codeStyle: CodeStyle,
});
export type RemintBody = Schema.Schema.Type<typeof RemintBody>;

/**
 * Body for `POST /api/organiser/weddings/:weddingId/families/:familyId/mark-shared`:
 * the claim code in the message that was copied. The mark says that this code
 * was sent, so it is refused once the household has another.
 */
export const MarkSharedBody = Schema.Struct({
  publicId: Schema.String.check(Schema.isMaxLength(200)),
});
export type MarkSharedBody = Schema.Schema.Type<typeof MarkSharedBody>;

const MAX_CONFIRM_SLUG = 200;

/**
 * Body for `DELETE /api/organiser/weddings/:weddingId`. The owner types the
 * wedding's slug to confirm. Not trimmed or case-folded: only the exact slug
 * deletes, and anything else is a `confirmation_mismatch`.
 */
export const DeleteWeddingBody = Schema.Struct({
  confirmSlug: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CONFIRM_SLUG)),
});
export type DeleteWeddingBody = Schema.Schema.Type<typeof DeleteWeddingBody>;
