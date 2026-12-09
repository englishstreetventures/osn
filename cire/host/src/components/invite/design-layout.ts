import { DEFAULT_DESIGN_ID, type DesignId } from "@cire/invite-designs";

interface DesignPreviewLayout {
  /** Where the hero's title block sits in the frame. */
  readonly heroAnchor: "center" | "bottom-left";
  /** How section copy (eyebrow / heading / body) is aligned. */
  readonly align: "center" | "left";
  /** The code-entry section: a full-bleed band, or an inset bordered panel that
   *  sits on the surface rather than filling it. */
  readonly welcome: "band" | "panel";
  /** Whether the events header is closed by a full-width hairline rule. */
  readonly eventsRule: boolean;
}

export const LAYOUTS = {
  classic: { heroAnchor: "center", align: "center", welcome: "band", eventsRule: false },
  gala: { heroAnchor: "bottom-left", align: "left", welcome: "panel", eventsRule: true },
} satisfies Record<DesignId, DesignPreviewLayout>;

/** The layout for a design id. An unknown id (a wedding on a pack this build
 *  doesn't carry, mid-deploy) previews as the default pack — the same fallback
 *  the guest site's registry makes, so the two never disagree about what an
 *  unrecognised id renders as.
 *
 *  `Object.hasOwn`, not a bare lookup with `??`: indexing an object literal
 *  with a caller-supplied string resolves PROTOTYPE keys too, so `constructor`
 *  / `__proto__` / `toString` each return something truthy, the `??` never
 *  fires, and every field reads `undefined` — a fourth, unintended shape
 *  instead of the documented default-pack fallback. */
export function designLayout(designId: string | null | undefined): DesignPreviewLayout {
  return designId != null && Object.hasOwn(LAYOUTS, designId)
    ? LAYOUTS[designId as DesignId]
    : LAYOUTS[DEFAULT_DESIGN_ID];
}
