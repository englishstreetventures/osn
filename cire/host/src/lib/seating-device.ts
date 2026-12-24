/** A floor frame narrower than this is a phone's: there a ratio room keeps
 *  its least scale and scrolls; on a wider one it fits the width. A device
 *  whose screen's short side reaches it can arrange without a mouse. */
export const NARROW_PANEL_PX = 480;

/** The narrowest window Seating opens on Floor in, on a device that can
 *  arrange; below it Seating opens on List. */
export const FLOOR_FIRST_MIN_PX = 720;

/** The media query for a mouse, trackpad or pen anywhere on the device. */
export const FINE_POINTER = "(any-pointer: fine)";

/** Whether the device can arrange the floor: it has a fine pointer, or a
 *  screen whose short side is a tablet's. A window that cannot say counts
 *  as one that can. */
export function arrangeableDevice(): boolean {
  if (typeof matchMedia !== "function") return true;
  if (matchMedia(FINE_POINTER).matches) return true;
  return Math.min(screen.width, screen.height) >= NARROW_PANEL_PX;
}

/** Whether Seating opens on Floor rather than List: a device that can
 *  arrange, in a window at least {@link FLOOR_FIRST_MIN_PX} wide. A window
 *  that cannot say what pointer it has opens on List. */
export function seatingOpensOnFloor(): boolean {
  if (typeof matchMedia !== "function") return false;
  return arrangeableDevice() && innerWidth >= FLOOR_FIRST_MIN_PX;
}
