/** Numeric stacking values, ordered low → high. The relative order is the contract. */
export const Z_LAYER = {
  /** Normal page flow (hero, story, event grid). */
  BASE: 0,
  /** An event card's own local stacking context. */
  EVENT_CARD: 10,
  /**
   * A sticky page rail — today the gift list's return link, which stays put
   * while the list scrolls under it. Must be > EVENT_CARD and > BASE: every
   * card on that page paints a background of its own and is LATER in the
   * document, so without a layer of its own the rail is painted over by the
   * list it is meant to float above. Below every overlay, like all page
   * furniture.
   */
  STICKY_RAIL: 20,
  /**
   * The fixed edge strips that colour the status bar and bottom toolbar in
   * mobile Safari (`components/edge-boot.ts`). Above page flow, below every
   * overlay. Only rendered on a device that reports a safe-area inset.
   */
  EDGE: 30,
  /**
   * The hero's scroll cue. One step above EDGE, so the cue paints over the
   * bottom strip where they overlap.
   */
  HERO_CUE: 31,
  /**
   * A link menu (`LinkMenu`: Add to calendar, Open in maps). Named for where
   * it is opened from — inside the details sheet — though that case is settled
   * by the top layer, where a sheet (`@shared/ui`'s `Modal`, opened with
   * `showModal()`) paints, rather than by this number. What the
   * number decides is a menu painted outside the top layer: in an engine
   * without the Popover API, or opened outside a sheet, where it has to clear
   * the cards and the sticky rail.
   */
  MODAL_POPOVER: 110,
  /**
   * Transient confirmation toasts (`@shared/toast`'s `<Toaster>`). Must stay
   * < CONSENT, which `z-index.test.ts` pins. Above a sheet is the top layer's
   * job, not this number's.
   *
   * Applied as `class={Z_CLASS.TOAST}`, like every other layer here:
   * `@shared/toast` sets no `z-index` of its own, precisely so the layer is the
   * consumer's to state, and the two-sided bound in
   * `InvitePage.browser.test.tsx` is what keeps it honest.
   */
  TOAST: 150,
  /**
   * The envelope opening (`@cire/envelope`): the cover the head stylesheet
   * paints from first paint, and the scene's overlay after it. It covers the
   * whole page, so it sits above every page layer, a menu and a toast
   * included, and below CONSENT. The consent prompt on the invite's pages is
   * a modal dialog in the top layer, above the envelope whatever this number
   * is: the guest answers it first.
   */
  ENVELOPE: 160,
  /** The consent banner on the legal pages. Above every page overlay. */
  CONSENT: 200,
} as const;

type ZLayer = keyof typeof Z_LAYER;

/**
 * Matching Tailwind class strings — the literals the v4 scanner picks up.
 * Apply via `class={Z_CLASS.TOAST}` (or compose with other utilities).
 */
export const Z_CLASS = {
  BASE: "z-0",
  EVENT_CARD: "z-10",
  STICKY_RAIL: "z-20",
  EDGE: "z-30",
  HERO_CUE: "z-31",
  MODAL_POPOVER: "z-110",
  TOAST: "z-150",
  ENVELOPE: "z-160",
  CONSENT: "z-200",
} as const satisfies Record<ZLayer, string>;
