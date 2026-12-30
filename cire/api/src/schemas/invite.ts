import {
  FONT_CHOICES,
  FONT_STYLE_CHOICES,
  FONT_WEIGHT_CHOICES,
  HEADING_SIZE_CHOICES,
  isSafeCssColor,
  PALETTE_PRESET_KEYS,
  SECTION_TONES,
  VISIBILITY_SECTIONS,
} from "@cire/theme";
import { Schema, SchemaTransformation } from "effect";

/**
 * The fixed set of customisable image slots on the invite. Closed on purpose:
 * the builder is deliberately a few well-placed slots, not a generic
 * page-builder. This union is the single source of truth — it bounds the
 * `:slot` route param, the R2 key namespace, and (imported via `import type`)
 * the bounded span/log attributes. Adding a slot is a conscious schema change,
 * never a free-form string.
 *
 * `footer` (migration 0050) is the closing section's image: a band that spans
 * the page edge to edge above the closing note. Like the note it is entirely
 * optional: no key ⇒ nothing renders.
 */
export const INVITE_IMAGE_SLOTS = ["hero", "story", "footer"] as const;
export type InviteImageSlot = (typeof INVITE_IMAGE_SLOTS)[number];

export function isInviteImageSlot(value: string): value is InviteImageSlot {
  return (INVITE_IMAGE_SLOTS as readonly string[]).includes(value);
}

/**
 * Slots the public image route serves only to a claimed household session for
 * the wedding. The closing section is addressed to invited households, so its
 * image is held to the same line as its note. The organiser portal links these
 * slots at the organiser image route instead, which admits the wedding's
 * members.
 */
export function slotRequiresSession(slot: InviteImageSlot): boolean {
  return slot === "footer";
}

/**
 * A normalised crop rectangle in SOURCE FRACTIONS (0..1): `x`/`y` are the
 * top-left of the visible region, `w`/`h` its size, each as a fraction of the
 * original image's width/height. ONE rectangle captures both pan and zoom — a
 * crop with zoom is just a smaller `{w,h}` box panned by `{x,y}`. `null` (a
 * NULL column) means "no crop" → the default centre `object-cover`, so an
 * un-cropped image renders exactly as before.
 *
 * `natW`/`natH` are the source image's NATURAL pixel dimensions, captured in the
 * browser at crop time. They are what makes the guest render distortion-proof:
 * the crop's true pixel aspect ratio is `(w·natW)/(h·natH)`, so the guest box can
 * adopt that aspect and the (UNIFORMLY-scaled) image fills it with no stretch and
 * no letterboxing. They are OPTIONAL — a legacy `{x,y,w,h}` value (saved before
 * this field existed) decodes fine and falls back to the slot's default display
 * aspect, exactly as before. So NO DB migration is needed: the crop columns stay
 * plain JSON TEXT (`hero_image_crop` / `story_image_crop` / `event_image_crop`);
 * we only widened the JSON shape and kept it legacy-tolerant.
 */
export interface ImageCrop {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Source image natural width in px (optional; absent on legacy crops). */
  natW?: number;
  /** Source image natural height in px (optional; absent on legacy crops). */
  natH?: number;
}

interface CropCandidate {
  x?: unknown;
  y?: unknown;
  w?: unknown;
  h?: unknown;
  natW?: unknown;
  natH?: unknown;
}

function isCropCandidate(value: unknown): value is CropCandidate {
  return typeof value === "object" && value !== null;
}

function isPositiveFinite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

/**
 * The valid bounds for a crop rectangle. The box must lie fully inside the
 * source: every component in [0, 1], a strictly-positive size, and the box
 * not running off the right/bottom edge. This is the security gate — the
 * rectangle is interpolated into a guest-facing inline `style`, so an
 * out-of-range value must NEVER be persisted (reject the whole save).
 *
 * The optional `natW`/`natH` are validated ONLY when present (positive finite
 * numbers); their absence is fine — a legacy `{x,y,w,h}` crop is still valid.
 * They are NOT part of the security gate (only the bounded `x,y,w,h` reach an
 * inline style), but a non-positive/NaN dim is rejected so a downstream aspect
 * computation can never divide by zero or go non-finite.
 */
export function isValidCrop(value: unknown): value is ImageCrop {
  if (!isCropCandidate(value)) return false;
  const { x, y, w, h, natW, natH } = value;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof w !== "number" ||
    typeof h !== "number"
  ) {
    return false;
  }
  if ([x, y, w, h].some((n) => !Number.isFinite(n))) return false;
  if (x < 0 || y < 0 || w <= 0 || h <= 0) return false;
  if (x > 1 || y > 1 || w > 1 || h > 1) return false;
  const EPS = 1e-6;
  if (x + w > 1 + EPS || y + h > 1 + EPS) return false;
  if (natW !== undefined && !isPositiveFinite(natW)) return false;
  if (natH !== undefined && !isPositiveFinite(natH)) return false;
  return true;
}

/**
 * The crop's true pixel aspect ratio (width ÷ height) when the source dimensions
 * were captured, else `null`. With both dims known, the displayed region's pixel
 * shape is `(w·natW) / (h·natH)`; the guest box adopts this so a uniformly-scaled
 * image fills it exactly. `null` ⇒ the caller falls back to the slot's default
 * display aspect (the legacy behaviour).
 */
export function cropAspect(crop: ImageCrop): number | null {
  const { w, h, natW, natH } = crop;
  if (!isPositiveFinite(natW) || !isPositiveFinite(natH)) return null;
  const aspect = (w * natW) / (h * natH);
  return Number.isFinite(aspect) && aspect > 0 ? aspect : null;
}

const CropField = Schema.NullOr(
  Schema.Struct({
    x: Schema.Number,
    y: Schema.Number,
    w: Schema.Number,
    h: Schema.Number,
    natW: Schema.optional(Schema.Number),
    natH: Schema.optional(Schema.Number),
  }).check(
    Schema.makeFilter((c) =>
      isValidCrop(c)
        ? undefined
        : "Invalid crop rectangle (each value 0..1, w/h > 0, x+w ≤ 1, y+h ≤ 1)",
    ),
  ),
);

/**
 * Which viewport class a crop rectangle targets (migration 0046). The hero is
 * the one full-bleed image rendered at both wide-desktop and tall-phone
 * aspects, so it carries TWO rectangles: `desktop` (the default — also what
 * every pre-0046 client saves) governs wide viewports, `mobile` governs narrow
 * ones. Closed union on purpose: it is persisted into a bounded column choice,
 * never a free-form string.
 */
export const CROP_SCREENS = ["desktop", "mobile"] as const;
export type CropScreen = (typeof CROP_SCREENS)[number];

const MAX_IMAGE_VERSION = 16;

/**
 * Request body for saving a single image's crop rectangle (the wedding-slot
 * `hero`/`story` and the per-event image share this shape). `crop: null` resets
 * the image to the default centre crop. The rectangle is validated against the
 * bounds above before it reaches the service.
 *
 * `screen` is optional and defaults to `desktop`. `mobile` is only
 * meaningful for the `hero` slot — the route rejects it elsewhere; the story and
 * event images render at a single aspect and keep one rectangle.
 *
 * `imageVersion` is the `v` of the image URL the crop was drawn on, on a reset
 * too. It is optional here so that the routes can answer a body without one, from
 * a page loaded before the field existed, in words that say to reload. The
 * longest one the API gives is 11 characters.
 */
export const ImageCropBody = Schema.Struct({
  crop: CropField,
  imageVersion: Schema.optional(Schema.String.check(Schema.isMaxLength(MAX_IMAGE_VERSION))),
  screen: Schema.optional(Schema.Literals(CROP_SCREENS)),
});
export type ImageCropBody = Schema.Schema.Type<typeof ImageCropBody>;

/**
 * Parse a JSON-encoded crop column into a validated rectangle, dropping anything
 * that isn't a well-formed in-bounds rectangle to `null`. Defence-in-depth: a
 * legacy/corrupt row never leaks a bad rectangle into the guest-facing style.
 */
export function decodeCrop(raw: string | null): ImageCrop | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return isValidCrop(parsed) ? parsed : null;
}

const copyField = (max: number) => Schema.NullOr(Schema.String.check(Schema.isMaxLength(max)));

/**
 * Full set of text overrides. The builder form always submits every field, so
 * the body is total (each key present) — a `null`/empty value clears the
 * override back to the default rather than leaving the previous value.
 */
export const InviteTextBody = Schema.Struct({
  heroTitle: copyField(120),
  heroSubtitle: copyField(200),
  storyEyebrow: copyField(80),
  storyHeading: copyField(160),
  storyBody: copyField(4000),
  detailsEyebrow: copyField(80),
  detailsHeading: copyField(160),
  welcomeMessage: copyField(300),
  footerMessage: copyField(300),
  inviteMessage: copyField(600),
});
export type InviteTextBody = Schema.Schema.Type<typeof InviteTextBody>;

const HERO_BLUR_MIN = 0;
const HERO_BLUR_MAX = 40;
export const HERO_BLUR_DEFAULT = 28;
const TITLE_BACKDROP_OPACITY_MIN = 0;
const TITLE_BACKDROP_OPACITY_MAX = 100;
const TITLE_BACKDROP_BLUR_MIN = 0;
const TITLE_BACKDROP_BLUR_MAX = 20;

function clampInt(value: number, min: number, max: number): number {
  const n = Math.round(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

const sliderField = (min: number, max: number) =>
  Schema.Int.pipe(
    Schema.decodeTo(
      Schema.Int,
      SchemaTransformation.transform({
        decode: (n) => clampInt(n, min, max),
        encode: (n) => n,
      }),
    ),
  );

/**
 * The named sections an organiser can tone. Closed on purpose — same philosophy
 * as the image slots: a few well-placed sections, not a page-builder.
 */
export const THEME_SECTIONS = ["hero", "story", "details", "welcome"] as const;

const FontField = Schema.NullOr(Schema.Literals(FONT_CHOICES));

const HeadingSizeField = Schema.NullOr(Schema.Literals(HEADING_SIZE_CHOICES));
const WeightField = Schema.NullOr(Schema.Literals(FONT_WEIGHT_CHOICES));
const StyleField = Schema.NullOr(Schema.Literals(FONT_STYLE_CHOICES));

const ToneField = Schema.NullOr(Schema.Literals(SECTION_TONES));

const PresetField = Schema.NullOr(Schema.Literals(PALETTE_PRESET_KEYS));

const isThemeColor = isSafeCssColor;

const ColorField = Schema.NullOr(
  Schema.String.check(
    Schema.makeFilter((s) =>
      isThemeColor(s) ? undefined : "Invalid colour (use hex, rgb(a), hsl(a) or oklch)",
    ),
  ),
);

/**
 * Full theme override body. Like the text body it's total — the builder always
 * submits every field, and a `null` clears that field back to the built-in
 * default token.
 *
 * The colour half is a five-seed SCHEME (migration 0044), not eight per-section
 * colours: the organiser names `ground` / `card` / `ink` / `gilt` / `bloom`, and
 * `derivePalette` in `@cire/theme` produces every other token from them. Each
 * seed still passes the same `isSafeCssColor` gate the per-section colours did —
 * the injection boundary is untouched, only the field count shrank. Section
 * identity now comes from a bounded per-section `tone`.
 */
export const InviteThemeBody = Schema.Struct({
  headingFont: FontField,
  bodyFont: FontField,
  headingSize: HeadingSizeField,
  headingWeight: WeightField,
  headingStyle: StyleField,
  bodyWeight: WeightField,
  bodyStyle: StyleField,
  palettePreset: PresetField,
  paletteGround: ColorField,
  paletteCard: ColorField,
  paletteInk: ColorField,
  paletteGilt: ColorField,
  paletteBloom: ColorField,
  heroTone: ToneField,
  storyTone: ToneField,
  detailsTone: ToneField,
  welcomeTone: ToneField,
  heroBlur: sliderField(HERO_BLUR_MIN, HERO_BLUR_MAX),
  titleBackdropOpacity: sliderField(TITLE_BACKDROP_OPACITY_MIN, TITLE_BACKDROP_OPACITY_MAX),
  titleBackdropBlur: sliderField(TITLE_BACKDROP_BLUR_MIN, TITLE_BACKDROP_BLUR_MAX),
});
export type InviteThemeBody = Schema.Schema.Type<typeof InviteThemeBody>;

/**
 * Body for `PUT /invite/visibility` — one boolean per switchable section
 * (`VISIBILITY_SECTIONS` in `@cire/theme`). PARTIAL, unlike the total text and
 * theme bodies: a key present sets that section's switch, a key absent leaves it
 * as stored. That keeps an organiser build older than a newly added section
 * saving the switches it knows about, instead of failing validation on the key
 * it does not send. A body naming no known section is rejected (400), so a
 * request that would change nothing is never mistaken for a save. Unknown keys
 * are dropped by the decode.
 */
export const InviteVisibilityBody = Schema.Struct({
  hero: Schema.optional(Schema.Boolean),
  story: Schema.optional(Schema.Boolean),
  faq: Schema.optional(Schema.Boolean),
  footer: Schema.optional(Schema.Boolean),
}).check(
  Schema.makeFilter((body) =>
    VISIBILITY_SECTIONS.some((section) => body[section] !== undefined)
      ? undefined
      : "Name at least one section",
  ),
);
export type InviteVisibilityBody = Schema.Schema.Type<typeof InviteVisibilityBody>;

/**
 * Body for `PUT /invite/frame`. Deliberately just "a string" here — catalog
 * membership (and the premium entitlement) is checked in the route against
 * `@cire/invite-frames`, so an unknown id is a 422, not a 400.
 */
export const InviteFrameBody = Schema.Struct({
  frameId: Schema.String,
});
export type InviteFrameBody = Schema.Schema.Type<typeof InviteFrameBody>;

/**
 * Body for `PUT /invite/envelope`: an envelope id, or `null` for none. Like the
 * design body, any string passes here and the route checks it against
 * `@cire/envelope`, so an unknown id is a 422, not a 400. The key is required:
 * a body without it is a 400, never a silent "none".
 */
export const InviteEnvelopeBody = Schema.Struct({
  envelopeId: Schema.NullOr(Schema.String),
});
export type InviteEnvelopeBody = Schema.Schema.Type<typeof InviteEnvelopeBody>;

const MAX_RESOLVE_SLUG = 128;

/** Body for `POST /api/invite/resolve`: the slug the guest site read from its query. */
export const InviteResolveBody = Schema.Struct({
  slug: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_RESOLVE_SLUG)),
});
export type InviteResolveBody = Schema.Schema.Type<typeof InviteResolveBody>;
