import { families, weddingInviteCustomisations, weddings } from "@cire/db";
import { isEnvelopeId, type EnvelopeId } from "@cire/envelope";
import type {
  FontChoice,
  FontStyleChoice,
  FontWeightChoice,
  HeadingSizeChoice,
  PalettePresetKey,
  SectionTone,
  VisibilitySection,
} from "@cire/theme";
import { VISIBILITY_SECTIONS } from "@cire/theme";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService, dbQuery, outerColumn } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import { metricInviteAssetUploaded, metricInviteSaved } from "../metrics";
import {
  decodeCrop,
  HERO_BLUR_DEFAULT,
  type CropScreen,
  type ImageCrop,
  type InviteImageSlot,
  type InviteTextBody,
  type InviteThemeBody,
  type InviteVisibilityBody,
  slotRequiresSession,
} from "../schemas/invite";
import { isDrawnOn, versionFromKey } from "./event-image";
import { deleteAsset, storeAsset } from "./invite-assets";
import type { AssetR2Error, AssetsR2Service } from "./invite-assets";
import { holdsPremiumTemplatesSql, mayUsePremiumTemplates, normaliseTier } from "./tiers";

class WeddingNotFound extends Data.TaggedError("WeddingNotFound")<{
  readonly slug?: string;
}> {}

class InviteImageChanged extends Data.TaggedError("InviteImageChanged") {}

/**
 * Per-section theme as the invite renders it. Every field is nullable; `null`
 * means "use the built-in default token", so an un-themed invite renders exactly
 * as before. Fonts are bounded enum keys (the guest site maps them to a concrete
 * font-family stack); colours have already passed the server-side allow-list on
 * write, so the guest site can interpolate them into CSS variables safely (it
 * still re-validates defensively).
 */
interface InviteTheme {
  headingFont: FontChoice | null;
  bodyFont: FontChoice | null;
  /**
   * Global typography options (migration 0048) — heading size/weight/style +
   * body weight/style. Closed enum keys; the guest site resolves each to a
   * fixed CSS value in `@cire/theme` (`null` / unknown ⇒ the pack's built-in
   * look).
   */
  headingSize: HeadingSizeChoice | null;
  headingWeight: FontWeightChoice | null;
  headingStyle: FontStyleChoice | null;
  bodyWeight: FontWeightChoice | null;
  bodyStyle: FontStyleChoice | null;
  /** Which curated scheme the organiser started from (presentation only). */
  palettePreset: PalettePresetKey | null;
  /**
   * The five colour seeds. Every other colour on the invite is derived from
   * these by `derivePalette` in `@cire/theme`; a `null` seed falls back to that
   * role's value in the default preset, so a partly-filled scheme is always
   * renderable and an un-themed invite looks exactly as it always has.
   */
  palette: {
    ground: string | null;
    card: string | null;
    ink: string | null;
    gilt: string | null;
    bloom: string | null;
  };
  /** Which derived surface each section sits on (`null` ⇒ the page ground). */
  tones: {
    hero: SectionTone | null;
    story: SectionTone | null;
    details: SectionTone | null;
    welcome: SectionTone | null;
    registry: SectionTone | null;
  };
}

/**
 * Hero display sliders the organiser picked (migration 0018 replaced the coarse
 * enums). Always concrete (never null) — the DB columns are NOT NULL with
 * defaults that reproduce today's look, so an un-customised wedding reports
 * `{ blur: 28, titleBackdrop: { opacity: 0, blur: 0 } }` and the guest site
 * renders exactly as before.
 *
 *  - `blur` (0–40) — the hero backdrop's server-side Gaussian blur radius.
 *  - `titleBackdrop.opacity` (0–100) — opacity (÷100) of the legibility panel
 *    behind the hero title.
 *  - `titleBackdrop.blur` (0–20) — frosted-glass blur in px behind the title.
 */
interface HeroDisplay {
  blur: number;
  titleBackdrop: { opacity: number; blur: number };
}

/**
 * The customisation as the invite renders it. Text fields are the raw stored
 * overrides (`null` ⇒ the guest site / organiser preview falls back to the
 * built-in default copy). Image fields are ready-to-use URL *paths* — clients
 * prepend their API origin — carrying a `?v=` cache-buster derived from that
 * SLOT's own R2 key (`versionFromKey`), so a re-uploaded image isn't served
 * stale and bumping one slot never busts another's cache.
 */
export interface InviteCustomisation {
  hero: {
    title: string | null;
    subtitle: string | null;
    imageUrl: string | null;
    imageCrop: ImageCrop | null;
    imageCropMobile: ImageCrop | null;
  };
  story: {
    eyebrow: string | null;
    heading: string | null;
    body: string | null;
    imageUrl: string | null;
    imageCrop: ImageCrop | null;
  };
  details: {
    eyebrow: string | null;
    heading: string | null;
  };
  welcome: {
    message: string | null;
  };
  registry: {
    eyebrow: string | null;
    heading: string | null;
  };
  footer: {
    message: string | null;
    imageUrl: string | null;
    imageCrop: ImageCrop | null;
  };
  heroDisplay: HeroDisplay;
  theme: InviteTheme;
  visibility: Record<VisibilitySection, boolean>;
  inviteMessage: string | null;
  frameId: string;
  envelopeId: EnvelopeId | null;
}

const EMPTY_THEME: InviteTheme = {
  headingFont: null,
  bodyFont: null,
  headingSize: null,
  headingWeight: null,
  headingStyle: null,
  bodyWeight: null,
  bodyStyle: null,
  palettePreset: null,
  palette: { ground: null, card: null, ink: null, gilt: null, bloom: null },
  tones: { hero: null, story: null, details: null, welcome: null, registry: null },
};

const DEFAULT_HERO_DISPLAY: HeroDisplay = {
  blur: HERO_BLUR_DEFAULT,
  titleBackdrop: { opacity: 0, blur: 0 },
};

const EMPTY: InviteCustomisation = {
  hero: { title: null, subtitle: null, imageUrl: null, imageCrop: null, imageCropMobile: null },
  story: { eyebrow: null, heading: null, body: null, imageUrl: null, imageCrop: null },
  details: { eyebrow: null, heading: null },
  welcome: { message: null },
  registry: { eyebrow: null, heading: null },
  footer: { message: null, imageUrl: null, imageCrop: null },
  heroDisplay: DEFAULT_HERO_DISPLAY,
  theme: EMPTY_THEME,
  visibility: { hero: true, story: true, faq: true, footer: true },
  inviteMessage: null,
  frameId: "classic",
  envelopeId: null,
};

/**
 * What the organiser `GET /invite` returns: the customisation, plus whether the
 * wedding may use premium envelopes now (`mayUsePremiumTemplates`). With it
 * false, a stored `envelopeId` stays the organiser's choice but guests are
 * served none. Only this read carries it; the writes answer
 * {@link InviteCustomisation}, since none of them changes the tier or the
 * entitlement.
 */
type OrganiserInviteCustomisation = InviteCustomisation & { envelopeEntitled: boolean };

/**
 * What the public `GET /api/invite/:slug` returns. The closing section's and
 * the FAQ's switches are left out with those sections, which ride the claim
 * payload instead (see `getForSlug`), and the organiser-only invite message is
 * left out entirely: it is the line an organiser copies to send a household,
 * and the guest site never reads it. `envelopeId` is `null` unless the wedding
 * may use premium templates.
 */
type PublicInviteCustomisation = Omit<InviteCustomisation, "visibility" | "inviteMessage"> & {
  visibility: Omit<InviteCustomisation["visibility"], "footer" | "faq">;
};

const SECTION_VISIBILITY_COLUMNS = {
  hero: "heroVisible",
  story: "storyVisible",
  faq: "faqVisible",
  footer: "footerVisible",
} as const satisfies Record<
  VisibilitySection,
  keyof typeof weddingInviteCustomisations.$inferSelect
>;

function imagePath(slug: string, slot: InviteImageSlot, version: string): string {
  return `/api/invite/${encodeURIComponent(slug)}/image/${slot}?v=${version}`;
}

interface WeddingRef {
  readonly id: string;
  readonly slug: string;
}

function organiserImagePath(wedding: WeddingRef, slot: InviteImageSlot, version: string): string {
  if (!slotRequiresSession(slot)) return imagePath(wedding.slug, slot, version);
  return `/api/organiser/weddings/${encodeURIComponent(wedding.id)}/invite/image/${slot}?v=${version}`;
}

function heroVersionFromKey(key: string, heroBlur: number | null): string {
  return `${versionFromKey(key)}-${heroBlur ?? HERO_BLUR_DEFAULT}`;
}

type CustomisationInsert = typeof weddingInviteCustomisations.$inferInsert;
type CustomisationColumn = keyof CustomisationInsert;

/**
 * The columns of `wedding_invite_customisations` one image slot is stored in:
 * `<slot>ImageKey` holds the R2 object key, `<slot>ImageCrop` the crop
 * rectangle, and `<slot>ImageCropMobile` the phone crop where the table has
 * one. Each name must be the slot's own column and must exist on the table, so
 * a misspelt column, another slot's column or a column the table lacks fails
 * to compile, and no two slots can share a column.
 */
export interface SlotColumns<S extends InviteImageSlot> {
  readonly key: `${S}ImageKey` & CustomisationColumn;
  readonly crop: `${S}ImageCrop` & CustomisationColumn;
  readonly cropMobile: (`${S}ImageCropMobile` & CustomisationColumn) | null;
}

/**
 * Which columns back each image slot. This is the ONE place the slot union maps
 * onto storage — every read/write below indexes this table rather than branching
 * on the slot name. That matters: while there were exactly two slots the code
 * branched `slot === "hero" ? … : …` everywhere, and adding a third (`footer`,
 * migration 0050) would have silently made every one of those branches treat it
 * as the story slot — writing the footer's image into `story_image_key`.
 *
 * Every entry is checked against the table by {@link SlotColumns}, so a slot
 * added to `INVITE_IMAGE_SLOTS` fails to compile until it has an entry here and
 * its columns exist. The asset reconciler (`asset-reconcile.ts`) and the
 * wedding purge (`maintenance-sweeps.ts`) read every slot's `key` column from
 * this map, so a new slot's images are kept live and reaped with no edit there.
 *
 * `cropMobile` is hero-only (migration 0046): the hero is the one full-bleed
 * image rendered at both wide and tall viewport aspects, so it carries a second
 * rectangle. `null` for every other slot, whose single aspect needs one.
 */
export const SLOT_COLUMNS = {
  hero: {
    key: "heroImageKey",
    crop: "heroImageCrop",
    cropMobile: "heroImageCropMobile",
  },
  story: { key: "storyImageKey", crop: "storyImageCrop", cropMobile: null },
  footer: { key: "footerImageKey", crop: "footerImageCrop", cropMobile: null },
} as const satisfies { readonly [S in InviteImageSlot]: SlotColumns<S> };

type SlotColumn = {
  [S in InviteImageSlot]: NonNullable<SlotColumns<S>[keyof SlotColumns<S>]>;
}[InviteImageSlot];

type SlotWrite = Partial<Pick<CustomisationInsert, SlotColumn>>;

/**
 * A wedding's image keys and hero blur, as a LEFT JOIN onto
 * `wedding_invite_customisations` reads them: every field is null when the
 * wedding has no customisation row yet.
 */
export interface InviteImageKeys {
  readonly heroImageKey: string | null;
  readonly storyImageKey: string | null;
  readonly footerImageKey: string | null;
  readonly heroBlur: number | null;
}

/** What an image serve needs for one slot: its R2 key, version and hero blur. */
export interface SlotImage {
  readonly key: string | null;
  readonly imageVersion: string | null;
  readonly heroBlur: number;
}

/**
 * Pick one slot's key out of a wedding's image keys, with its key-derived
 * version and the hero blur (the default when the wedding has none). Both image
 * serve routes end here: the public route after `imageKeyForSlug`, the organiser
 * route with the keys its `weddingMember()` gate joined into its own query.
 */
export function imageKeyFromRow(row: InviteImageKeys, slot: InviteImageSlot): SlotImage {
  const key = row[SLOT_COLUMNS[slot].key];
  const heroBlur = row.heroBlur ?? HERO_BLUR_DEFAULT;
  return {
    key,
    imageVersion: key
      ? slot === "hero"
        ? heroVersionFromKey(key, heroBlur)
        : versionFromKey(key)
      : null,
    heroBlur,
  };
}

function cropResetsFor(slot: InviteImageSlot): SlotWrite {
  const cols = SLOT_COLUMNS[slot];
  const resets: SlotWrite = {};
  resets[cols.crop] = null;
  if (cols.cropMobile) resets[cols.cropMobile] = null;
  return resets;
}

function normaliseCopy(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function toCustomisation(
  wedding: WeddingRef,
  c: {
    heroTitle: string | null;
    heroSubtitle: string | null;
    storyEyebrow: string | null;
    storyHeading: string | null;
    storyBody: string | null;
    detailsEyebrow: string | null;
    detailsHeading: string | null;
    welcomeMessage: string | null;
    registryEyebrow: string | null;
    registryHeading: string | null;
    footerMessage: string | null;
    heroImageKey: string | null;
    storyImageKey: string | null;
    footerImageKey: string | null;
    heroImageCrop: string | null;
    heroImageCropMobile: string | null;
    storyImageCrop: string | null;
    footerImageCrop: string | null;
    heroBlur: number | null;
    heroTitleBackdropOpacity: number | null;
    heroTitleBackdropBlur: number | null;
    themeHeadingFont: string | null;
    themeBodyFont: string | null;
    themeHeadingSize: string | null;
    themeHeadingWeight: string | null;
    themeHeadingStyle: string | null;
    themeBodyWeight: string | null;
    themeBodyStyle: string | null;
    palettePreset: string | null;
    paletteGround: string | null;
    paletteCard: string | null;
    paletteInk: string | null;
    paletteGilt: string | null;
    paletteBloom: string | null;
    heroTone: string | null;
    storyTone: string | null;
    detailsTone: string | null;
    welcomeTone: string | null;
    registryTone: string | null;
    heroVisible: boolean | null;
    storyVisible: boolean | null;
    faqVisible: boolean | null;
    footerVisible: boolean | null;
    inviteMessage: string | null;
    frameId: string | null;
    envelopeId: string | null;
    updatedAt: Temporal.Instant | null;
    imagesUpdatedAt: Temporal.Instant | null;
  },
): InviteCustomisation {
  return {
    hero: {
      title: c.heroTitle,
      subtitle: c.heroSubtitle,
      imageUrl: c.heroImageKey
        ? organiserImagePath(wedding, "hero", heroVersionFromKey(c.heroImageKey, c.heroBlur))
        : null,
      imageCrop: c.heroImageKey ? decodeCrop(c.heroImageCrop) : null,
      imageCropMobile: c.heroImageKey ? decodeCrop(c.heroImageCropMobile) : null,
    },
    story: {
      eyebrow: c.storyEyebrow,
      heading: c.storyHeading,
      body: c.storyBody,
      imageUrl: c.storyImageKey
        ? organiserImagePath(wedding, "story", versionFromKey(c.storyImageKey))
        : null,
      imageCrop: c.storyImageKey ? decodeCrop(c.storyImageCrop) : null,
    },
    details: { eyebrow: c.detailsEyebrow, heading: c.detailsHeading },
    welcome: { message: c.welcomeMessage },
    registry: { eyebrow: c.registryEyebrow, heading: c.registryHeading },
    footer: {
      message: c.footerMessage,
      imageUrl: c.footerImageKey
        ? organiserImagePath(wedding, "footer", versionFromKey(c.footerImageKey))
        : null,
      imageCrop: c.footerImageKey ? decodeCrop(c.footerImageCrop) : null,
    },
    heroDisplay: {
      blur: c.heroBlur ?? DEFAULT_HERO_DISPLAY.blur,
      titleBackdrop: {
        opacity: c.heroTitleBackdropOpacity ?? DEFAULT_HERO_DISPLAY.titleBackdrop.opacity,
        blur: c.heroTitleBackdropBlur ?? DEFAULT_HERO_DISPLAY.titleBackdrop.blur,
      },
    },
    theme: {
      headingFont: c.themeHeadingFont as FontChoice | null,
      bodyFont: c.themeBodyFont as FontChoice | null,
      headingSize: c.themeHeadingSize as HeadingSizeChoice | null,
      headingWeight: c.themeHeadingWeight as FontWeightChoice | null,
      headingStyle: c.themeHeadingStyle as FontStyleChoice | null,
      bodyWeight: c.themeBodyWeight as FontWeightChoice | null,
      bodyStyle: c.themeBodyStyle as FontStyleChoice | null,
      palettePreset: c.palettePreset as PalettePresetKey | null,
      palette: {
        ground: c.paletteGround,
        card: c.paletteCard,
        ink: c.paletteInk,
        gilt: c.paletteGilt,
        bloom: c.paletteBloom,
      },
      tones: {
        hero: c.heroTone as SectionTone | null,
        story: c.storyTone as SectionTone | null,
        details: c.detailsTone as SectionTone | null,
        welcome: c.welcomeTone as SectionTone | null,
        registry: c.registryTone as SectionTone | null,
      },
    },
    visibility: visibilityOf(c),
    inviteMessage: c.inviteMessage,
    frameId: c.frameId ?? "classic",
    envelopeId: isEnvelopeId(c.envelopeId) ? c.envelopeId : null,
  };
}

function visibilityOf(
  c: Record<(typeof SECTION_VISIBILITY_COLUMNS)[VisibilitySection], boolean | null>,
): InviteCustomisation["visibility"] {
  const out = { ...EMPTY.visibility };
  for (const section of VISIBILITY_SECTIONS) {
    out[section] = c[SECTION_VISIBILITY_COLUMNS[section]] ?? true;
  }
  return out;
}

function publicView(full: InviteCustomisation): PublicInviteCustomisation {
  const { visibility, inviteMessage: _organiserOnly, ...rest } = full;
  return {
    ...rest,
    hero: visibility.hero ? full.hero : { ...full.hero, subtitle: null },
    story: visibility.story ? full.story : EMPTY.story,
    footer: EMPTY.footer,
    visibility: { hero: visibility.hero, story: visibility.story },
  };
}

function fromWritten(
  slug: string,
  rows: readonly (typeof weddingInviteCustomisations.$inferSelect)[],
): InviteCustomisation {
  const [row] = rows;
  return row ? toCustomisation({ id: row.weddingId, slug }, row) : EMPTY;
}

const customisationColumns = {
  heroTitle: weddingInviteCustomisations.heroTitle,
  heroSubtitle: weddingInviteCustomisations.heroSubtitle,
  storyEyebrow: weddingInviteCustomisations.storyEyebrow,
  storyHeading: weddingInviteCustomisations.storyHeading,
  storyBody: weddingInviteCustomisations.storyBody,
  detailsEyebrow: weddingInviteCustomisations.detailsEyebrow,
  detailsHeading: weddingInviteCustomisations.detailsHeading,
  welcomeMessage: weddingInviteCustomisations.welcomeMessage,
  registryEyebrow: weddingInviteCustomisations.registryEyebrow,
  registryHeading: weddingInviteCustomisations.registryHeading,
  footerMessage: weddingInviteCustomisations.footerMessage,
  heroImageKey: weddingInviteCustomisations.heroImageKey,
  storyImageKey: weddingInviteCustomisations.storyImageKey,
  footerImageKey: weddingInviteCustomisations.footerImageKey,
  heroImageCrop: weddingInviteCustomisations.heroImageCrop,
  heroImageCropMobile: weddingInviteCustomisations.heroImageCropMobile,
  storyImageCrop: weddingInviteCustomisations.storyImageCrop,
  footerImageCrop: weddingInviteCustomisations.footerImageCrop,
  heroBlur: weddingInviteCustomisations.heroBlur,
  heroTitleBackdropOpacity: weddingInviteCustomisations.heroTitleBackdropOpacity,
  heroTitleBackdropBlur: weddingInviteCustomisations.heroTitleBackdropBlur,
  themeHeadingFont: weddingInviteCustomisations.themeHeadingFont,
  themeBodyFont: weddingInviteCustomisations.themeBodyFont,
  themeHeadingSize: weddingInviteCustomisations.themeHeadingSize,
  themeHeadingWeight: weddingInviteCustomisations.themeHeadingWeight,
  themeHeadingStyle: weddingInviteCustomisations.themeHeadingStyle,
  themeBodyWeight: weddingInviteCustomisations.themeBodyWeight,
  themeBodyStyle: weddingInviteCustomisations.themeBodyStyle,
  palettePreset: weddingInviteCustomisations.palettePreset,
  paletteGround: weddingInviteCustomisations.paletteGround,
  paletteCard: weddingInviteCustomisations.paletteCard,
  paletteInk: weddingInviteCustomisations.paletteInk,
  paletteGilt: weddingInviteCustomisations.paletteGilt,
  paletteBloom: weddingInviteCustomisations.paletteBloom,
  heroTone: weddingInviteCustomisations.heroTone,
  storyTone: weddingInviteCustomisations.storyTone,
  detailsTone: weddingInviteCustomisations.detailsTone,
  welcomeTone: weddingInviteCustomisations.welcomeTone,
  registryTone: weddingInviteCustomisations.registryTone,
  heroVisible: weddingInviteCustomisations.heroVisible,
  storyVisible: weddingInviteCustomisations.storyVisible,
  footerVisible: weddingInviteCustomisations.footerVisible,
  faqVisible: weddingInviteCustomisations.faqVisible,
  inviteMessage: weddingInviteCustomisations.inviteMessage,
  frameId: weddingInviteCustomisations.frameId,
  envelopeId: weddingInviteCustomisations.envelopeId,
  updatedAt: weddingInviteCustomisations.updatedAt,
  imagesUpdatedAt: weddingInviteCustomisations.imagesUpdatedAt,
};

const premiumTemplatesColumns = {
  tier: weddings.tier,
  holdsPremiumTemplates: holdsPremiumTemplatesSql(outerColumn(weddings.id)),
};

function premiumTemplatesOf(row: { tier: string; holdsPremiumTemplates: number }): boolean {
  return mayUsePremiumTemplates(normaliseTier(row.tier), Boolean(row.holdsPremiumTemplates));
}

export const inviteService = {
  /**
   * Customisation for an owned wedding (organiser GET). Single LEFT JOIN so the
   * slug, the customisation and whether premium envelopes are open come back in
   * one round-trip.
   */
  getForWeddingId(
    weddingId: string,
  ): Effect.Effect<OrganiserInviteCustomisation, WeddingNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({ slug: weddings.slug, ...customisationColumns, ...premiumTemplatesColumns })
          .from(weddings)
          .leftJoin(
            weddingInviteCustomisations,
            eq(weddingInviteCustomisations.weddingId, weddings.id),
          )
          .where(eq(weddings.id, weddingId))
          .all(),
      );
      if (!row) return yield* Effect.fail(new WeddingNotFound({}));
      return {
        ...toCustomisation({ id: weddingId, slug: row.slug }, row),
        envelopeEntitled: premiumTemplatesOf(row),
      };
    }).pipe(Effect.withSpan("cire.invite.getForWeddingId"));
  },

  /**
   * Public read by wedding slug — drives the guest site. 404 for unknown slug.
   *
   * REDACTS the closing section. Everything else here (hero, story, events
   * header, welcome greeting, theme) is public by design: it paints the invite
   * shell that anyone opening the link sees before entering a code. The closing
   * section is not — it is the couple's sign-off to the invited household, so it
   * is delivered ONLY in the claim response (`claimService.lookup`), beside the
   * events list, to a session that proved household membership.
   *
   * This is the enforcement point for that gate. The guest site's
   * `<Show when={claimResult()}>` is presentation; without this redaction the
   * note would still be one unauthenticated `curl` away, and the render gate
   * would be decoration rather than a control.
   *
   * It also leaves out what only a switched-off section shows — see
   * `publicView`.
   *
   * And it is where an envelope is gated for guests. Every envelope is
   * premium, so a wedding that may not use premium templates (a tier lowered
   * since the organiser chose one) serves `envelopeId: null`, and the organiser
   * read still shows the stored choice.
   */
  getForSlug(slug: string): Effect.Effect<PublicInviteCustomisation, WeddingNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({ id: weddings.id, ...customisationColumns, ...premiumTemplatesColumns })
          .from(weddings)
          .leftJoin(
            weddingInviteCustomisations,
            eq(weddingInviteCustomisations.weddingId, weddings.id),
          )
          .where(and(eq(weddings.slug, slug), weddingIsLive))
          .all(),
      );
      if (!row) return yield* Effect.fail(new WeddingNotFound({ slug }));
      const view = publicView(toCustomisation({ id: row.id, slug }, row));
      return premiumTemplatesOf(row) ? view : { ...view, envelopeId: null };
    }).pipe(Effect.withSpan("cire.invite.getForSlug"));
  },

  /**
   * Does this claimed guest session belong to the wedding behind `slug`?
   *
   * The gate on the closing section's image. A valid `cire_session` proves the
   * holder claimed SOME household's code — not necessarily one at this wedding —
   * so the serve route must also bind the session to the slug it is asking for.
   * Without this, any guest of any wedding could read every other wedding's
   * motif, which is a lateral read, not a gate.
   */
  sessionOwnsWedding(familyId: string, slug: string): Effect.Effect<boolean, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({ familyId: families.id })
          .from(families)
          .innerJoin(weddings, eq(weddings.id, families.weddingId))
          .where(and(eq(families.id, familyId), eq(weddings.slug, slug), weddingIsLive))
          .all(),
      );
      return Boolean(row);
    }).pipe(Effect.withSpan("cire.invite.sessionOwnsWedding"));
  },

  /**
   * Resolve the R2 key backing a slug's image slot (for serving) PLUS that
   * slot's key-derived content version (`versionFromKey` — mirrors the
   * per-event image path in `event-image.ts`) and the per-wedding `heroBlur`.
   * The serve route derives its edge-cache key from this server-side version
   * (not the client `?v=`), so an attacker can't loop distinct `?v=` values to
   * force unbounded, per-call-billed transforms. The version comes from the
   * SLOT's own key rather than the row's `updatedAt`/`imagesUpdatedAt`, so a
   * copy/colour save never bumps it (the key is unchanged), and bumping one
   * slot never busts another slot's cache (each slot's version comes from its
   * own column). `imageKeyFromRow` does the picking. The version is null when
   * there is no key — either the wedding has no customisation row yet (LEFT JOIN
   * miss) or that slot has no image — so the route 404s before it ever builds a
   * cache key.
   *
   * `heroBlur` is the per-wedding override of the hero backdrop's server-side
   * blur (migration 0018). It is resolved here alongside the key so the serve
   * route can apply it to the `hero-bg` transform WITHOUT a client query param
   * (preserving the no-arbitrary-cache-minting invariant) and fold it into the
   * cache key. A LEFT JOIN miss coalesces to the today's-look default. It is
   * ALSO part of the hero slot's version (`heroVersionFromKey`, the photo's
   * version, a dash and the blur), because a blur-only save changes the bytes we
   * serve without changing the R2 key and the response is `immutable` for a
   * year — see that function.
   */
  imageKeyForSlug(
    slug: string,
    slot: InviteImageSlot,
  ): Effect.Effect<SlotImage, WeddingNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({
            heroImageKey: weddingInviteCustomisations.heroImageKey,
            storyImageKey: weddingInviteCustomisations.storyImageKey,
            footerImageKey: weddingInviteCustomisations.footerImageKey,
            heroBlur: weddingInviteCustomisations.heroBlur,
          })
          .from(weddings)
          .leftJoin(
            weddingInviteCustomisations,
            eq(weddingInviteCustomisations.weddingId, weddings.id),
          )
          .where(and(eq(weddings.slug, slug), weddingIsLive))
          .all(),
      );
      if (!row) return yield* Effect.fail(new WeddingNotFound({ slug }));
      return imageKeyFromRow(row, slot);
    }).pipe(Effect.withSpan("cire.invite.imageKeyForSlug"));
  },

  /**
   * Upsert the text overrides for a wedding. Empty/whitespace clears to default.
   * Answers with the customisation as written; `weddingId` and `slug` build its image URLs.
   */
  upsertText(
    weddingId: string,
    slug: string,
    fields: InviteTextBody,
  ): Effect.Effect<InviteCustomisation, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const values = {
        heroTitle: normaliseCopy(fields.heroTitle),
        heroSubtitle: normaliseCopy(fields.heroSubtitle),
        storyEyebrow: normaliseCopy(fields.storyEyebrow),
        storyHeading: normaliseCopy(fields.storyHeading),
        storyBody: normaliseCopy(fields.storyBody),
        detailsEyebrow: normaliseCopy(fields.detailsEyebrow),
        detailsHeading: normaliseCopy(fields.detailsHeading),
        welcomeMessage: normaliseCopy(fields.welcomeMessage),
        footerMessage: normaliseCopy(fields.footerMessage),
        inviteMessage: normaliseCopy(fields.inviteMessage),
      };
      const rows = yield* dbQuery(() =>
        db
          .insert(weddingInviteCustomisations)
          .values({ weddingId, ...values, updatedAt: Temporal.Now.instant() })
          .onConflictDoUpdate({
            target: weddingInviteCustomisations.weddingId,
            set: { ...values, updatedAt: Temporal.Now.instant() },
          })
          .returning()
          .all(),
      );
      yield* Effect.logInfo("invite text customisation saved", { weddingId });
      yield* Effect.sync(() => metricInviteSaved("ok"));
      return fromWritten(slug, rows);
    }).pipe(Effect.withSpan("cire.invite.upsertText"));
  },

  /**
   * Upsert the invite theme — global fonts, the five colour seeds, the preset
   * key and the per-section tones. The body has already been schema-validated
   * (fonts/tones/preset ∈ closed enums, seeds ∈ the CSS-colour allow-list) at
   * the route boundary, so by the time it reaches here every value is safe to
   * persist; a `null` clears that field back to the built-in default. Answers
   * with the customisation as written; `weddingId` and `slug` build its image URLs.
   */
  upsertTheme(
    weddingId: string,
    slug: string,
    fields: InviteThemeBody,
  ): Effect.Effect<InviteCustomisation, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const [existing] = yield* dbQuery(() =>
        db
          .select({ heroBlur: weddingInviteCustomisations.heroBlur })
          .from(weddingInviteCustomisations)
          .where(eq(weddingInviteCustomisations.weddingId, weddingId))
          .all(),
      );
      const heroBlurChanged = !existing || existing.heroBlur !== fields.heroBlur;

      const themeValues = {
        themeHeadingFont: fields.headingFont,
        themeBodyFont: fields.bodyFont,
        themeHeadingSize: fields.headingSize,
        themeHeadingWeight: fields.headingWeight,
        themeHeadingStyle: fields.headingStyle,
        themeBodyWeight: fields.bodyWeight,
        themeBodyStyle: fields.bodyStyle,
        palettePreset: fields.palettePreset,
        paletteGround: fields.paletteGround,
        paletteCard: fields.paletteCard,
        paletteInk: fields.paletteInk,
        paletteGilt: fields.paletteGilt,
        paletteBloom: fields.paletteBloom,
        heroTone: fields.heroTone,
        storyTone: fields.storyTone,
        detailsTone: fields.detailsTone,
        welcomeTone: fields.welcomeTone,
        heroBlur: fields.heroBlur,
        heroTitleBackdropOpacity: fields.titleBackdropOpacity,
        heroTitleBackdropBlur: fields.titleBackdropBlur,
      };
      const values: typeof themeValues & { imagesUpdatedAt?: Temporal.Instant } = themeValues;
      if (heroBlurChanged) values.imagesUpdatedAt = Temporal.Now.instant();
      const rows = yield* dbQuery(() =>
        db
          .insert(weddingInviteCustomisations)
          .values({ weddingId, ...values, updatedAt: Temporal.Now.instant() })
          .onConflictDoUpdate({
            target: weddingInviteCustomisations.weddingId,
            set: { ...values, updatedAt: Temporal.Now.instant() },
          })
          .returning()
          .all(),
      );
      yield* Effect.logInfo("invite theme customisation saved", { weddingId });
      yield* Effect.sync(() => metricInviteSaved("ok"));
      return fromWritten(slug, rows);
    }).pipe(Effect.withSpan("cire.invite.upsertTheme"));
  },

  /**
   * Set which frame pack the wedding's invite renders as. The id has already
   * passed catalog + entitlement checks at the route boundary. Writes this
   * column and `updatedAt` only: a frame switch changes no stored image bytes.
   * Answers with the customisation as written.
   */
  setFrame(
    weddingId: string,
    slug: string,
    frameId: string,
  ): Effect.Effect<InviteCustomisation, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const rows = yield* dbQuery(() =>
        db
          .insert(weddingInviteCustomisations)
          .values({ weddingId, frameId, updatedAt: now })
          .onConflictDoUpdate({
            target: weddingInviteCustomisations.weddingId,
            set: { frameId, updatedAt: now },
          })
          .returning()
          .all(),
      );
      yield* Effect.logInfo("invite frame saved", { weddingId, frameId });
      yield* Effect.sync(() => metricInviteSaved("ok"));
      return fromWritten(slug, rows);
    }).pipe(Effect.withSpan("cire.invite.setFrame"));
  },

  /**
   * Set which envelope the wedding's guests open first, or none (`null`). The
   * id has already passed the catalog and entitlement checks at the route
   * boundary. Writes this column and `updatedAt` only: an envelope changes no
   * stored image bytes. Answers with the customisation as written.
   */
  setEnvelope(
    weddingId: string,
    slug: string,
    envelopeId: EnvelopeId | null,
  ): Effect.Effect<InviteCustomisation, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const rows = yield* dbQuery(() =>
        db
          .insert(weddingInviteCustomisations)
          .values({ weddingId, envelopeId, updatedAt: now })
          .onConflictDoUpdate({
            target: weddingInviteCustomisations.weddingId,
            set: { envelopeId, updatedAt: now },
          })
          .returning()
          .all(),
      );
      yield* Effect.logInfo("invite envelope saved", { weddingId, envelopeId });
      yield* Effect.sync(() => metricInviteSaved("ok"));
      return fromWritten(slug, rows);
    }).pipe(Effect.withSpan("cire.invite.setEnvelope"));
  },

  /**
   * Set the visibility switches the body names; a section the body leaves out
   * keeps its stored switch (a first write gives it the column default, on).
   * The content of a switched-off section is never touched, so switching it
   * back on restores it as it was. Bumps `updatedAt` only: a switch changes no
   * stored image bytes. Answers with the customisation as written.
   */
  setVisibility(
    weddingId: string,
    slug: string,
    body: InviteVisibilityBody,
  ): Effect.Effect<InviteCustomisation, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const switches: Partial<
        Record<(typeof SECTION_VISIBILITY_COLUMNS)[VisibilitySection], boolean>
      > = {};
      for (const section of VISIBILITY_SECTIONS) {
        const value = body[section];
        if (value !== undefined) switches[SECTION_VISIBILITY_COLUMNS[section]] = value;
      }
      const now = Temporal.Now.instant();
      const rows = yield* dbQuery(() =>
        db
          .insert(weddingInviteCustomisations)
          .values({ weddingId, ...switches, updatedAt: now })
          .onConflictDoUpdate({
            target: weddingInviteCustomisations.weddingId,
            set: { ...switches, updatedAt: now },
          })
          .returning()
          .all(),
      );
      yield* Effect.logInfo("invite visibility saved", { weddingId });
      yield* Effect.sync(() => metricInviteSaved("ok"));
      return fromWritten(slug, rows);
    }).pipe(Effect.withSpan("cire.invite.setVisibility"));
  },

  /**
   * Store an uploaded image for a slot and point the row at it, deleting the
   * superseded object best-effort. Answers with the customisation as written.
   */
  setImage(
    weddingId: string,
    slug: string,
    slot: InviteImageSlot,
    bytes: ArrayBuffer,
    contentType: string,
  ): Effect.Effect<InviteCustomisation, AssetR2Error, DbService | AssetsR2Service> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const keyColumn = SLOT_COLUMNS[slot].key;
      const column = weddingInviteCustomisations[keyColumn];

      const [existing] = yield* dbQuery(() =>
        db
          .select({ key: column })
          .from(weddingInviteCustomisations)
          .where(eq(weddingInviteCustomisations.weddingId, weddingId))
          .all(),
      );

      const newKey = yield* storeAsset(weddingId, slot, bytes, contentType);
      const now = Temporal.Now.instant();
      const write = cropResetsFor(slot);
      write[keyColumn] = newKey;

      const rows = yield* dbQuery(() =>
        db
          .insert(weddingInviteCustomisations)
          .values({ weddingId, ...write, updatedAt: now, imagesUpdatedAt: now })
          .onConflictDoUpdate({
            target: weddingInviteCustomisations.weddingId,
            set: { ...write, updatedAt: now, imagesUpdatedAt: now },
          })
          .returning()
          .all(),
      );

      if (existing?.key) {
        yield* deleteAsset(existing.key).pipe(
          Effect.catch((e) =>
            Effect.logWarning("invite image cleanup failed", { weddingId, reason: e.reason }),
          ),
        );
      }

      yield* Effect.logInfo("invite image uploaded", { weddingId });
      yield* Effect.sync(() => metricInviteAssetUploaded("ok", bytes.byteLength));
      return fromWritten(slug, rows);
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricInviteAssetUploaded("error"))),
      Effect.withSpan("cire.invite.setImage"),
    );
  },

  /**
   * Clear a slot's image (reset to default) and delete the object best-effort.
   * Answers with the customisation as written.
   */
  removeImage(
    weddingId: string,
    slug: string,
    slot: InviteImageSlot,
  ): Effect.Effect<InviteCustomisation, never, DbService | AssetsR2Service> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const keyColumn = SLOT_COLUMNS[slot].key;
      const column = weddingInviteCustomisations[keyColumn];
      const write = cropResetsFor(slot);
      write[keyColumn] = null;

      const [existing] = yield* dbQuery(() =>
        db
          .select({ key: column })
          .from(weddingInviteCustomisations)
          .where(eq(weddingInviteCustomisations.weddingId, weddingId))
          .all(),
      );

      const rows = yield* dbQuery(() =>
        db
          .update(weddingInviteCustomisations)
          .set({
            ...write,
            updatedAt: Temporal.Now.instant(),
            imagesUpdatedAt: Temporal.Now.instant(),
          })
          .where(eq(weddingInviteCustomisations.weddingId, weddingId))
          .returning()
          .all(),
      );

      if (existing?.key) {
        yield* deleteAsset(existing.key).pipe(
          Effect.catch((e) =>
            Effect.logWarning("invite image cleanup failed", { weddingId, reason: e.reason }),
          ),
        );
      }
      yield* Effect.logInfo("invite image removed", { weddingId });
      return fromWritten(slug, rows);
    }).pipe(Effect.withSpan("cire.invite.removeImage"));
  },

  /**
   * Save (or clear, with `crop: null`) the crop rectangle for a wedding-level
   * image slot. The rectangle has already passed the bounds validation at the
   * route boundary (`ImageCropBody`), so by the time it reaches here it is safe
   * to JSON-encode and persist. `imageVersion` names the photo the crop was drawn
   * on: when the slot holds another one, or none, the crop is refused
   * (`InviteImageChanged`) and nothing is written. The write has that photo's key
   * in its WHERE, so an upload that lands after the read is refused too. Writes
   * the crop column and `updatedAt` only. A crop is applied in CSS and changes no
   * stored image bytes, so the image's `?v=` and transform cache key stay the
   * same.
   *
   * `screen` picks which rectangle a hero save targets (migration 0046):
   * `desktop` writes `heroImageCrop`, `mobile` writes `heroImageCropMobile`. The
   * route has already rejected `mobile` for the other slots, whose mappings
   * ignore it.
   *
   * Answers with the customisation as written.
   */
  setCrop(
    weddingId: string,
    slug: string,
    slot: InviteImageSlot,
    crop: ImageCrop | null,
    screen: CropScreen,
    imageVersion: string,
  ): Effect.Effect<InviteCustomisation, InviteImageChanged, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const cols = SLOT_COLUMNS[slot];
      const cropColumn = screen === "mobile" ? (cols.cropMobile ?? cols.crop) : cols.crop;
      const write: SlotWrite = {};
      write[cropColumn] = crop ? JSON.stringify(crop) : null;
      const keyColumn = weddingInviteCustomisations[cols.key];
      const ownRow = eq(weddingInviteCustomisations.weddingId, weddingId);
      const [stored] = yield* dbQuery(() =>
        db.select({ key: keyColumn }).from(weddingInviteCustomisations).where(ownRow).all(),
      );
      const key = stored?.key ?? null;
      if (isDrawnOn(key, imageVersion)) {
        const rows = yield* dbQuery(() =>
          db
            .update(weddingInviteCustomisations)
            .set({ ...write, updatedAt: Temporal.Now.instant() })
            .where(and(ownRow, eq(keyColumn, key)))
            .returning()
            .all(),
        );
        if (rows.length > 0) {
          yield* Effect.logInfo("invite image crop saved", { weddingId });
          return fromWritten(slug, rows);
        }
      }
      yield* Effect.logInfo("invite image crop refused: the image changed", { weddingId });
      return yield* Effect.fail(new InviteImageChanged());
    }).pipe(Effect.withSpan("cire.invite.setCrop"));
  },
};
