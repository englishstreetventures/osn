/** A side of the anchor a panel opens on. */
export type PanelSide = "top" | "right" | "bottom" | "left";

/** How a panel lines up along the side it opens on. */
export type PanelAlign = "start" | "center" | "end";

/** A rectangle in the viewport, as `getBoundingClientRect` returns one. */
export type PanelRect = { x: number; y: number; width: number; height: number };

/**
 * A UI SDK panel's transform origin, shared by `PopoverContent` and the menu's
 * panel: the corner, or the middle of the edge, that faces its anchor, read
 * from UI SDK's `data-side` and `data-align` (left-to-right only).
 */
export const PANEL_CORNER =
  "base:data-[side=bottom]:data-[align=center]:origin-top base:data-[side=bottom]:data-[align=start]:origin-top-left base:data-[side=bottom]:data-[align=end]:origin-top-right base:data-[side=top]:data-[align=center]:origin-bottom base:data-[side=top]:data-[align=start]:origin-bottom-left base:data-[side=top]:data-[align=end]:origin-bottom-right base:data-[side=left]:data-[align=center]:origin-right base:data-[side=left]:data-[align=start]:origin-top-right base:data-[side=left]:data-[align=end]:origin-bottom-right base:data-[side=right]:data-[align=center]:origin-left base:data-[side=right]:data-[align=start]:origin-top-left base:data-[side=right]:data-[align=end]:origin-bottom-left";

const EDGE = 8;

/**
 * The end a panel lines up with, which UI SDK never flips: the one asked for,
 * or the other where the asked end would pass the window's 8px margin and the
 * other passes it by less.
 */
export function flippedAlign(
  wanted: "start" | "end",
  side: PanelSide,
  anchor: PanelRect,
  panel: HTMLElement,
): "start" | "end" {
  const across = side === "top" || side === "bottom";
  const size = across ? panel.offsetWidth : panel.offsetHeight;
  const from = across ? anchor.x : anchor.y;
  const to = from + (across ? anchor.width : anchor.height);
  const room = (across ? window.innerWidth : window.innerHeight) - EDGE;
  const pastEnd = from + size - room;
  const pastStart = EDGE - (to - size);
  if (wanted === "start") return pastEnd > 0 && pastStart < pastEnd ? "end" : "start";
  return pastStart > 0 && pastEnd < pastStart ? "start" : "end";
}
