import { Effect, Schema, SchemaTransformation } from "effect";

import { REGISTRY_IMAGE_KEY } from "../services/invite-assets";

const MAX_TITLE_CHARS = 200;
const MAX_HEADLINE_CHARS = 200;
const MAX_DESCRIPTION_CHARS = 2000;
const MAX_MESSAGE_CHARS = 2000;
const MAX_NOTE_CHARS = 1000;
const MAX_DISPLAY_NAME_CHARS = 120;
const MAX_CATEGORY_CHARS = 60;
const MAX_ADDRESS_CHARS = 500;
const MAX_URL_CHARS = 2048;
const MAX_QUANTITY = 99;
const MAX_MINOR = 9_000_000_000_000;

function parseHttpsUrl(value: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  return parsed;
}

const HttpsUrl = Schema.String.check(
  Schema.isMaxLength(MAX_URL_CHARS),
  Schema.makeFilter((value) =>
    parseHttpsUrl(value) !== null
      ? undefined
      : "must be an absolute https:// URL without embedded credentials",
  ),
).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (value) => parseHttpsUrl(value)?.href ?? value,
      encode: (value) => value,
    }),
  ),
);

const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_TITLE_CHARS));
const Headline = Schema.String.check(Schema.isMaxLength(MAX_HEADLINE_CHARS));
const Description = Schema.String.check(Schema.isMaxLength(MAX_DESCRIPTION_CHARS));
const Message = Schema.String.check(Schema.isMaxLength(MAX_MESSAGE_CHARS));
const Note = Schema.String.check(Schema.isMaxLength(MAX_NOTE_CHARS));
const DisplayName = Schema.String.check(Schema.isMaxLength(MAX_DISPLAY_NAME_CHARS));
const Category = Schema.String.check(Schema.isMaxLength(MAX_CATEGORY_CHARS));
const ShippingAddress = Schema.String.check(Schema.isMaxLength(MAX_ADDRESS_CHARS));
const IsoDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter((s) => {
    const t = Date.parse(`${s}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s
      ? undefined
      : "not a real calendar date";
  }),
);

const ImageKey = Schema.String.check(Schema.isMaxLength(512), Schema.isPattern(REGISTRY_IMAGE_KEY));

const Minor = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_MINOR),
);
const Quantity = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1, maximum: MAX_QUANTITY }),
);
const TargetMinor = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(MAX_MINOR),
);
const ItemKind = Schema.Literals(["product", "cash_fund"]);

const SettingsFields = {
  published: Schema.optional(Schema.Boolean),
  headline: Schema.optional(Schema.NullOr(Headline)),
  message: Schema.optional(Schema.NullOr(Message)),
  cashGiftsEnabled: Schema.optional(Schema.Boolean),
  shippingAddress: Schema.optional(Schema.NullOr(ShippingAddress)),
  shippingVisibleFrom: Schema.optional(Schema.NullOr(IsoDate)),
};

/**
 * Settings patch. Every field optional; an absent field is unchanged.
 *
 * `cashGiftsEnabled` is accepted here but the service is not the last word on it
 * — the route refuses to turn it on without a Stripe account that can actually
 * take charges, so the flag can never claim a capability the wedding lacks.
 *
 * `expected` carries, for each field the caller is changing, the value it saw
 * before it changed it. The service refuses the write if another organiser has
 * saved a different value since — see `registryService.updateSettings`.
 */
export const UpdateRegistrySettingsBody = Schema.Struct({
  ...SettingsFields,
  expected: Schema.optional(Schema.Struct(SettingsFields)),
});
export type UpdateRegistrySettingsBody = Schema.Schema.Type<typeof UpdateRegistrySettingsBody>;

/**
 * Create item. Only the title is required — a registry entry with nothing but a
 * name ("a good bottle of something") is a legitimate thing to list.
 *
 * `priceMinor` has NO currency field: it is denominated in the wedding's primary
 * currency (`weddings.currency`) by definition. Accepting a per-item currency
 * here is exactly the mistake that makes a gift list unreadable. The same holds
 * for a cash fund's `targetMinor`.
 *
 * `kind` picks a gift to reserve (`product`, the default) or a cash fund, and
 * `allowPartial` makes a cash fund a group gift, which needs a `targetMinor`.
 * Which fields each kind may carry is the service's check, not this schema's:
 * the defaults below cannot tell "left out" from "sent as the default".
 */
export const CreateRegistryItemBody = Schema.Struct({
  kind: ItemKind.pipe(Schema.withDecodingDefaultType(Effect.succeed("product" as const))),
  title: Title,
  description: Schema.NullOr(Description).pipe(
    Schema.withDecodingDefaultType(Effect.succeed(null)),
  ),
  imageKey: Schema.NullOr(ImageKey).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  externalUrl: Schema.NullOr(HttpsUrl).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  priceMinor: Schema.NullOr(Minor).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  quantityWanted: Quantity.pipe(Schema.withDecodingDefaultType(Effect.succeed(1))),
  category: Schema.NullOr(Category).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  targetMinor: Schema.NullOr(TargetMinor).pipe(
    Schema.withDecodingDefaultType(Effect.succeed(null)),
  ),
  allowPartial: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false))),
});
export type CreateRegistryItemBody = Schema.Schema.Type<typeof CreateRegistryItemBody>;

/**
 * Update item: partial patch. Absent ⇒ unchanged; explicit null clears. An
 * item's `kind` and `allowPartial` are set when it is created and never
 * patched; a body carrying either has it dropped here.
 */
export const UpdateRegistryItemBody = Schema.Struct({
  targetMinor: Schema.optional(Schema.NullOr(TargetMinor)),
  title: Schema.optional(Title),
  description: Schema.optional(Schema.NullOr(Description)),
  imageKey: Schema.optional(Schema.NullOr(ImageKey)),
  externalUrl: Schema.optional(Schema.NullOr(HttpsUrl)),
  priceMinor: Schema.optional(Schema.NullOr(Minor)),
  quantityWanted: Schema.optional(Quantity),
  category: Schema.optional(Schema.NullOr(Category)),
});
export type UpdateRegistryItemBody = Schema.Schema.Type<typeof UpdateRegistryItemBody>;

/**
 * Link preview request — the URL of a shop page the organiser wants scraped.
 *
 * Reuses `HttpsUrl`, so the scheme and credential checks happen at the boundary
 * before the service ever sees the string. That is the OUTER of two identical
 * gates, not the only one: `services/link-preview.ts` re-checks the scheme on
 * the input and on every redirect hop, because a `Location` header never passes
 * through here.
 */
export const RegistryLinkPreviewBody = Schema.Struct({
  url: HttpsUrl,
});
export type RegistryLinkPreviewBody = Schema.Schema.Type<typeof RegistryLinkPreviewBody>;

/**
 * Thumbnail request — one candidate image the picker wants to show.
 *
 * In a body rather than a query string so the shop URL stays out of the request
 * line, where request logs would keep it. Same `HttpsUrl` outer gate as the
 * preview; `services/link-thumbnail.ts` runs the full guard on it regardless,
 * since a client can post any URL here.
 */
export const RegistryLinkThumbBody = Schema.Struct({
  url: HttpsUrl,
});
export type RegistryLinkThumbBody = Schema.Schema.Type<typeof RegistryLinkThumbBody>;

/**
 * Save-from-URL request — the ONE candidate the organiser picked out of the
 * preview, whose bytes get copied into R2.
 *
 * Same `HttpsUrl` as the preview above, and for the same reason: this is the
 * outer of two gates. It is tempting to treat this URL as already-vetted since
 * we emitted it a moment ago, but it arrives in a request body — a client can
 * post any URL here, in any order, without ever calling the preview — so the
 * service re-runs the full SSRF guard on it regardless of what this schema says.
 */
export const RegistrySaveImageFromUrlBody = Schema.Struct({
  url: HttpsUrl,
});
export type RegistrySaveImageFromUrlBody = Schema.Schema.Type<typeof RegistrySaveImageFromUrlBody>;

/** Reorder: the new order of item ids across the whole wedding's list. */
export const ReorderRegistryItemsBody = Schema.Struct({
  orderedIds: Schema.Array(Schema.NonEmptyString).check(Schema.isMaxLength(500)),
});
export type ReorderRegistryItemsBody = Schema.Schema.Type<typeof ReorderRegistryItemsBody>;

/** Thank-you toggle. `kind` picks which table the id lives in. */
export const SetThankedBody = Schema.Struct({
  thanked: Schema.Boolean,
});
export type SetThankedBody = Schema.Schema.Type<typeof SetThankedBody>;

/** Hide or show a gift's note in the couple's gift log. `kind` picks the table. */
export const SetNoteHiddenBody = Schema.Struct({
  hidden: Schema.Boolean,
});
export type SetNoteHiddenBody = Schema.Schema.Type<typeof SetNoteHiddenBody>;

export const GiftKindSchema = Schema.Literals(["claim", "contribution"]);

const MIN_CONTRIBUTION_MINOR = 500;
const MAX_CONTRIBUTION_MINOR = 1_000_000;

const ContributionAmount = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: MIN_CONTRIBUTION_MINOR, maximum: MAX_CONTRIBUTION_MINOR }),
);

/**
 * Body of a guest's "give money" request. Everything but the amount is
 * optional, and both free-text fields are bounded here rather than at Stripe:
 * they ride along as checkout METADATA, which Stripe caps at 500 characters per
 * value and rejects — as a 400 the guest would meet in the middle of paying —
 * anything longer.
 */
export const ContributeBody = Schema.Struct({
  amountMinor: ContributionAmount,
  /** Giving to one of the couple's cash funds, rather than in general. */
  itemId: Schema.NullOr(Schema.String.check(Schema.isMaxLength(64))).pipe(
    Schema.withDecodingDefaultType(Effect.succeed(null)),
  ),
  message: Schema.NullOr(Schema.String.check(Schema.isMaxLength(400))).pipe(
    Schema.withDecodingDefaultType(Effect.succeed(null)),
  ),
  displayName: Schema.NullOr(DisplayName).pipe(
    Schema.withDecodingDefaultType(Effect.succeed(null)),
  ),
});
export type ContributeBody = Schema.Schema.Type<typeof ContributeBody>;

export const ClaimItemBody = Schema.Struct({
  quantity: Quantity.pipe(Schema.withDecodingDefaultType(Effect.succeed(1))),
  status: Schema.Literals(["reserved", "purchased"]).pipe(
    Schema.withDecodingDefaultType(Effect.succeed("reserved" as const)),
  ),
  note: Schema.NullOr(Note).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  displayName: Schema.NullOr(DisplayName).pipe(
    Schema.withDecodingDefaultType(Effect.succeed(null)),
  ),
});
export type ClaimItemBody = Schema.Schema.Type<typeof ClaimItemBody>;

/**
 * Give this wedding the Stripe account the caller connected on another wedding
 * of theirs. It names that WEDDING, never an account: the account comes off the
 * named wedding's row, and only when cire's own record says the caller
 * connected it there.
 */
export const ReuseStripeAccountBody = Schema.Struct({
  fromWeddingId: Schema.NonEmptyString.check(Schema.isMaxLength(64)),
});
export type ReuseStripeAccountBody = Schema.Schema.Type<typeof ReuseStripeAccountBody>;

/**
 * Retire the wedding's Stripe account. `handTo` names the owner its holder
 * hands money gifts to, or is null; the key is required, so a body that says
 * nothing about it is refused rather than read as a disconnect. `generation`
 * is the `stripeAccountGeneration` of the settings the caller was shown: the
 * retire acts only while the row is still at it, so a page showing an account
 * since replaced retires nothing.
 */
export const RetireStripeAccountBody = Schema.Struct({
  handTo: Schema.NullOr(Schema.NonEmptyString.check(Schema.isMaxLength(64))),
  generation: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
});
export type RetireStripeAccountBody = Schema.Schema.Type<typeof RetireStripeAccountBody>;
