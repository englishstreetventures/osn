import {
  FONT_CHOICES,
  FONT_STYLE_CHOICES,
  FONT_WEIGHT_CHOICES,
  HEADING_SIZE_CHOICES,
  type PalettePresetKey,
  type SectionTone,
  type VisibilitySection,
} from "@cire/theme";

import type { ImageCrop } from "../../lib/image-crop";
import type { PaletteState } from "../PaletteField";

/** The four sections whose tone an organiser chooses. */
export type ThemeSection = "hero" | "story" | "details" | "welcome";

export type ImageSlot = "hero" | "story" | "footer";

const FONT_LABELS = {
  default: "Default",
  cormorant: "Cormorant (serif)",
  lato: "Lato (sans)",
  georgia: "Georgia (serif)",
  "system-sans": "System sans",
  "system-mono": "System mono",
} satisfies Record<string, string>;
export const FONT_OPTIONS = FONT_CHOICES.map((value) => ({
  value,
  label: FONT_LABELS[value] ?? value,
}));

const label = (value: string, labels: Record<string, string>) => ({
  value,
  label: labels[value] ?? value,
});
export const HEADING_SIZE_OPTIONS = HEADING_SIZE_CHOICES.map((v) =>
  label(v, { default: "Default", small: "Small", large: "Large" }),
);
export const FONT_WEIGHT_OPTIONS = FONT_WEIGHT_CHOICES.map((v) =>
  label(v, { default: "Default", light: "Light", regular: "Regular", bold: "Bold" }),
);
export const FONT_STYLE_OPTIONS = FONT_STYLE_CHOICES.map((v) =>
  label(v, { default: "Default", normal: "Normal", italic: "Italic" }),
);

export interface InviteTheme {
  headingFont: string | null;
  bodyFont: string | null;
  headingSize?: string | null;
  headingWeight?: string | null;
  headingStyle?: string | null;
  bodyWeight?: string | null;
  bodyStyle?: string | null;
  /** Which curated scheme the organiser started from. */
  palettePreset: string | null;
  /** The five colour seeds; every other colour is derived from them. */
  palette: Partial<Record<"ground" | "card" | "ink" | "gilt" | "bloom", string | null>>;
  /** Which derived surface each section sits on. */
  tones: Partial<Record<ThemeSection, string | null>>;
}

export interface HeroDisplay {
  blur: number;
  titleBackdrop: { opacity: number; blur: number };
}

export const HERO_BLUR_MIN = 0;
export const HERO_BLUR_MAX = 40;
export const HERO_BLUR_DEFAULT = 28;
export const BACKDROP_OPACITY_MIN = 0;
export const BACKDROP_OPACITY_MAX = 100;
export const BACKDROP_BLUR_MIN = 0;
export const BACKDROP_BLUR_MAX = 20;

export interface InviteCustomisation {
  hero: {
    title: string | null;
    subtitle: string | null;
    imageUrl: string | null;
    imageCrop: ImageCrop | null;
    imageCropMobile?: ImageCrop | null;
  };
  story: {
    eyebrow: string | null;
    heading: string | null;
    body: string | null;
    imageUrl: string | null;
    imageCrop: ImageCrop | null;
  };
  details?: { eyebrow: string | null; heading: string | null };
  welcome?: { message: string | null };
  footer?: { message: string | null; imageUrl?: string | null; imageCrop?: ImageCrop | null };
  heroDisplay: HeroDisplay;
  theme: InviteTheme;
  visibility?: Partial<Record<VisibilitySection, boolean>>;
  faqs?: FaqEntry[];
  inviteMessage: string | null;
  frameId?: string;
  envelopeId?: string | null;
  envelopeEntitled?: boolean;
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** Whether a write's answer is a customisation: it holds every object the type requires. */
export function isInviteCustomisation(body: unknown): body is InviteCustomisation {
  return (
    isObject(body) &&
    "hero" in body &&
    isObject(body.hero) &&
    "story" in body &&
    isObject(body.story) &&
    "heroDisplay" in body &&
    isObject(body.heroDisplay) &&
    "theme" in body &&
    isObject(body.theme)
  );
}

/** Whether a catalog design is locked for this wedding: premium, with no
 *  `premium_templates` among the wedding list's entitlement keys. The API puts
 *  that key there for a Crimson wedding as well as for one holding the one-off
 *  entitlement, and enforces the same rule regardless — this only drives the
 *  aria-disabled state + lock badge. */
export function isFrameLocked(tier: "free" | "premium", entitlements: readonly string[]): boolean {
  return tier === "premium" && !entitlements.includes("premium_templates");
}

/** A "default" font selection collapses to null (keep the built-in token). */
export function fontOrDefault(value: string): string | null {
  return value === "default" ? null : value;
}

export const DEFAULTS = {
  heroTitle: "You're Invited",
  heroSubtitle: "We can't wait to celebrate with you",
  storyEyebrow: "Our Story",
  storyHeading: "How It All Began",
  storyBody:
    "Every love story is beautiful, and we can't wait to celebrate the next chapter of ours with the people we love most…",
  detailsEyebrow: "Celebrate With Us",
  detailsHeading: "Your Events",
  welcomeMessage: "We are delighted to invite you to celebrate with us.",
  faqEyebrow: "Good to Know",
  faqHeading: "Questions & Answers",
};

/** One FAQ entry, as the organiser API sends it (`FaqEntry` in cire/api). */
export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
}

/**
 * The FAQ's bounds — a mirror of `FAQ_LIMITS` in
 * `cire/api/src/schemas/invite-faq.ts`, so the organiser meets a counter and a
 * disabled "Add" rather than a 400 or a 409. Keep in lockstep with the server.
 */
export const FAQ_CAPS = {
  maxEntries: 30,
  question: 200,
  answer: 1000,
} as const;

/**
 * Per-field character caps — a client-side mirror of `InviteTextBody` in
 * `cire/api/src/schemas/invite.ts`, so the organiser hits a live counter
 * instead of a 400 at save time. Keep in lockstep with the server schema.
 */
export const COPY_CAPS = {
  heroTitle: 120,
  heroSubtitle: 200,
  storyEyebrow: 80,
  storyHeading: 160,
  storyBody: 4000,
  detailsEyebrow: 80,
  detailsHeading: 160,
  welcomeMessage: 300,
  footerMessage: 300,
  inviteMessage: 600,
} as const;

/** Human-readable slot names for the upload toasts + remove confirms. */
export const SLOT_LABELS = {
  hero: "Hero",
  story: "Story",
  footer: "Closing",
} satisfies Record<ImageSlot, string>;

/**
 * The FAQ's preview line: the first few questions, as a guest scans them, or a
 * placeholder while there are none. Shared by the inline card and the composed
 * preview so the two say the same thing.
 */
export function faqSampleBody(questions: readonly string[]): string {
  if (questions.length === 0) return "Your questions and answers appear here.";
  return sampleCopy(questions.slice(0, 3).join(" · "), "");
}

/** Trimmed live copy (or the default when blank), truncated to fit a preview card. */
export function sampleCopy(value: string, fallback: string, max = 90): string {
  const text = value.trim().length > 0 ? value.trim() : fallback;
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * The organiser's full editable state, held in ONE `createStore` draft. All
 * the copy buffers, theme picks and hero-display sliders live here; the two
 * payload builders below serialise it, and dirty-checking is a memoised
 * comparison of those serialisations against the last server-acknowledged
 * snapshot — which is what lets the save bar show live "Unsaved changes"
 * state (the old signal-per-field + non-reactive snapshot shape could not).
 */
interface InviteDraft {
  heroTitle: string;
  heroSubtitle: string;
  storyEyebrow: string;
  storyHeading: string;
  storyBody: string;
  detailsEyebrow: string;
  detailsHeading: string;
  welcomeMessage: string;
  footerMessage: string;
  inviteMessage: string;
  headingFont: string;
  bodyFont: string;
  headingSize: string;
  headingWeight: string;
  headingStyle: string;
  bodyWeight: string;
  bodyStyle: string;
  palette: PaletteState;
  tones: Record<ThemeSection, SectionTone | null>;
  heroBlur: number;
  titleBackdropOpacity: number;
  titleBackdropBlur: number;
  /** Which sections show on the invite — saved with the rest of the draft. */
  visibility: SectionSwitches;
}

/** One switch per switchable section; `true` shows the section when it has content. */
type SectionSwitches = Record<VisibilitySection, boolean>;

export function emptyDraft(): InviteDraft {
  return {
    heroTitle: "",
    heroSubtitle: "",
    storyEyebrow: "",
    storyHeading: "",
    storyBody: "",
    detailsEyebrow: "",
    detailsHeading: "",
    welcomeMessage: "",
    footerMessage: "",
    inviteMessage: "",
    headingFont: "default",
    bodyFont: "default",
    headingSize: "default",
    headingWeight: "default",
    headingStyle: "default",
    bodyWeight: "default",
    bodyStyle: "default",
    palette: { preset: null, seeds: {} },
    tones: { hero: null, story: null, details: null, welcome: null },
    heroBlur: HERO_BLUR_DEFAULT,
    titleBackdropOpacity: 0,
    titleBackdropBlur: 0,
    visibility: visibilityFrom(undefined),
  };
}

/** The draft a loaded customisation seeds — the old per-signal `seed()`, as data. */
export function draftFromCustomisation(d: InviteCustomisation): InviteDraft {
  return {
    heroTitle: d.hero.title ?? "",
    heroSubtitle: d.hero.subtitle ?? "",
    storyEyebrow: d.story.eyebrow ?? "",
    storyHeading: d.story.heading ?? "",
    storyBody: d.story.body ?? "",
    detailsEyebrow: d.details?.eyebrow ?? "",
    detailsHeading: d.details?.heading ?? "",
    welcomeMessage: d.welcome?.message ?? "",
    footerMessage: d.footer?.message ?? "",
    inviteMessage: d.inviteMessage ?? "",
    headingFont: d.theme.headingFont ?? "default",
    bodyFont: d.theme.bodyFont ?? "default",
    headingSize: d.theme.headingSize ?? "default",
    headingWeight: d.theme.headingWeight ?? "default",
    headingStyle: d.theme.headingStyle ?? "default",
    bodyWeight: d.theme.bodyWeight ?? "default",
    bodyStyle: d.theme.bodyStyle ?? "default",
    palette: {
      preset: (d.theme.palettePreset as PalettePresetKey | null) ?? null,
      seeds: {
        ground: d.theme.palette?.ground ?? null,
        card: d.theme.palette?.card ?? null,
        ink: d.theme.palette?.ink ?? null,
        gilt: d.theme.palette?.gilt ?? null,
        bloom: d.theme.palette?.bloom ?? null,
      },
    },
    tones: {
      hero: (d.theme.tones?.hero as SectionTone | null) ?? null,
      story: (d.theme.tones?.story as SectionTone | null) ?? null,
      details: (d.theme.tones?.details as SectionTone | null) ?? null,
      welcome: (d.theme.tones?.welcome as SectionTone | null) ?? null,
    },
    heroBlur: d.heroDisplay?.blur ?? HERO_BLUR_DEFAULT,
    titleBackdropOpacity: d.heroDisplay?.titleBackdrop?.opacity ?? 0,
    titleBackdropBlur: d.heroDisplay?.titleBackdrop?.blur ?? 0,
    visibility: visibilityFrom(d.visibility),
  };
}

function visibilityFrom(stored: InviteCustomisation["visibility"]): InviteDraft["visibility"] {
  return {
    hero: stored?.hero ?? true,
    story: stored?.story ?? true,
    faq: stored?.faq ?? true,
    footer: stored?.footer ?? true,
  };
}

/** The `/invite/text` request body from the draft. */
export function textPayload(draft: InviteDraft) {
  return {
    heroTitle: draft.heroTitle || null,
    heroSubtitle: draft.heroSubtitle || null,
    storyEyebrow: draft.storyEyebrow || null,
    storyHeading: draft.storyHeading || null,
    storyBody: draft.storyBody || null,
    detailsEyebrow: draft.detailsEyebrow || null,
    detailsHeading: draft.detailsHeading || null,
    welcomeMessage: draft.welcomeMessage || null,
    footerMessage: draft.footerMessage || null,
    inviteMessage: draft.inviteMessage || null,
  };
}

/** The `/invite/theme` request body from the draft. */
export function themePayload(draft: InviteDraft) {
  return {
    headingFont: fontOrDefault(draft.headingFont),
    bodyFont: fontOrDefault(draft.bodyFont),
    headingSize: fontOrDefault(draft.headingSize),
    headingWeight: fontOrDefault(draft.headingWeight),
    headingStyle: fontOrDefault(draft.headingStyle),
    bodyWeight: fontOrDefault(draft.bodyWeight),
    bodyStyle: fontOrDefault(draft.bodyStyle),
    palettePreset: draft.palette.preset,
    paletteGround: draft.palette.seeds.ground ?? null,
    paletteCard: draft.palette.seeds.card ?? null,
    paletteInk: draft.palette.seeds.ink ?? null,
    paletteGilt: draft.palette.seeds.gilt ?? null,
    paletteBloom: draft.palette.seeds.bloom ?? null,
    heroTone: draft.tones.hero,
    storyTone: draft.tones.story,
    detailsTone: draft.tones.details,
    welcomeTone: draft.tones.welcome,
    heroBlur: draft.heroBlur,
    titleBackdropOpacity: draft.titleBackdropOpacity,
    titleBackdropBlur: draft.titleBackdropBlur,
  };
}

/**
 * The `/invite/visibility` request body from the draft. The API takes a partial
 * body, but the builder always sends every section it knows, like the other two.
 */
export function visibilityPayload(draft: InviteDraft): InviteDraft["visibility"] {
  return visibilityFrom(draft.visibility);
}
