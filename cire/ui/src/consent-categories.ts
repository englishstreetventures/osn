/**
 * Every category, in the order the preferences sheet lists the switches.
 * `necessary` is first and is never shown as a switch.
 */
export const CONSENT_CATEGORIES = ["necessary", "pinterest", "maps", "visits"] as const;

export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number];

export interface ConsentCategoryMeta {
  readonly id: ConsentCategory;
  /** The switch's label in the preferences sheet, and in an embed's placeholder. */
  readonly title: string;
  /** One-sentence plain-English explanation shown under the label. */
  readonly summary: string;
  /**
   * Non-optional: always granted, never shown as a switch. Only `necessary`
   * is required.
   */
  readonly required: boolean;
  /**
   * Does this category apply to a guest who has NOT yet made a decision? The
   * required category does, and so does the visit count, which runs until the
   * guest switches it off. A third party that shows content does not.
   *
   * Note this governs only the no-decision state. It has no bearing on what
   * "Reject all" writes (required categories only, always) or on what applies
   * before the stored decision has been read (also required only, so a guest
   * who refused never gets one load before their cookie is parsed), or on a
   * guest whose stored decision cannot be used (required only until they
   * answer again).
   */
  readonly defaultGranted: boolean;
}

export const CATEGORY_META = {
  necessary: {
    id: "necessary",
    title: "Strictly necessary",
    summary:
      "Keeps you signed in after you enter your code, checks you're not a bot, and remembers these choices. Always on.",
    required: true,
    defaultGranted: true,
  },
  pinterest: {
    id: "pinterest",
    title: "Pinterest moodboards",
    summary:
      "Shows the couple's Pinterest moodboard inside an event's details. It loads from Pinterest's servers, which see your IP address and browser.",
    required: false,
    defaultGranted: false,
  },
  maps: {
    id: "maps",
    title: "Google Maps",
    summary:
      "Shows an interactive map of each venue inside an event's details. It loads from Google's servers, which see your IP address and browser.",
    required: false,
    defaultGranted: false,
  },
  visits: {
    id: "visits",
    title: "Visit counts",
    summary:
      "Counts visits with Cloudflare Web Analytics, to see which pages are used and how fast they load. It loads from Cloudflare's servers, which see your IP address and browser. On unless you switch it off.",
    required: false,
    defaultGranted: true,
  },
} satisfies Record<ConsentCategory, ConsentCategoryMeta>;

/** Ordered metadata list — what the preferences dialog iterates over. */
export const CATEGORY_LIST: readonly ConsentCategoryMeta[] = CONSENT_CATEGORIES.map(
  (id) => CATEGORY_META[id],
);

/** Is `value` one of the known categories? Guards decoded/persisted input. */
export function isConsentCategory(value: unknown): value is ConsentCategory {
  return typeof value === "string" && (CONSENT_CATEGORIES as readonly string[]).includes(value);
}

/** Categories that can never be switched off. */
export function isRequiredCategory(category: ConsentCategory): boolean {
  return CATEGORY_META[category].required;
}
