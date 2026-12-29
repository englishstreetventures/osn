/** Whether setup stands beside its picture, as in a wide window, or under it.
 *  `scene.css` says which, at the width its layout changes, and `el` is
 *  anything within the picture's stage. */
export const isWide = (el: Element): boolean =>
  getComputedStyle(el).getPropertyValue("--layout").trim() === "wide";
