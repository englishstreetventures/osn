import { DEFAULT_FRAME_ID, type FrameId } from "@cire/invite-frames";

interface FramePreviewLayout {
  /** Where the hero's title block sits in the frame. */
  readonly heroAnchor: "center" | "bottom-left" | "arch";
  /** How section copy (eyebrow / heading / body) is aligned. */
  readonly align: "center" | "left";
  /** The code-entry section: a full-bleed band, a left-aligned inset panel, or
   *  a centred double-bordered stationery card. */
  readonly welcome: "band" | "panel" | "framed";
  /** Whether the events header is closed by a full-width hairline rule. */
  readonly eventsRule: boolean;
}

export const LAYOUTS = {
  classic: { heroAnchor: "center", align: "center", welcome: "band", eventsRule: false },
  gala: { heroAnchor: "bottom-left", align: "left", welcome: "panel", eventsRule: true },
  atelier: { heroAnchor: "arch", align: "center", welcome: "framed", eventsRule: true },
} satisfies Record<FrameId, FramePreviewLayout>;

/** The layout for a frame id. An unknown id (a wedding on a pack this build
 *  doesn't carry, mid-deploy) previews as the default pack — the same fallback
 *  the guest site's registry makes, so the two never disagree about what an
 *  unrecognised id renders as.
 *
 *  `Object.hasOwn`, not a bare lookup with `??`: indexing an object literal
 *  with a caller-supplied string resolves PROTOTYPE keys too, so `constructor`
 *  / `__proto__` / `toString` each return something truthy, the `??` never
 *  fires, and every field reads `undefined` — a fourth, unintended shape
 *  instead of the documented default-pack fallback. */
export function frameLayout(frameId: string | null | undefined): FramePreviewLayout {
  return frameId != null && Object.hasOwn(LAYOUTS, frameId)
    ? LAYOUTS[frameId as FrameId]
    : LAYOUTS[DEFAULT_FRAME_ID];
}
