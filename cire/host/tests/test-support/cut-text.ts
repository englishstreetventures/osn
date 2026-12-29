/** `text` without its spaces, as {@link lettersShown} gives what is drawn. */
export const lettersOf = (text: string | null) => (text ?? "").replaceAll(/\s/g, "");

/**
 * The letters of `el`'s text that are drawn inside its box, so a word cut by
 * an ellipsis, a line clamp or the box's edge counts for what a reader sees.
 * Spaces are left out: one at the end of a line has no width.
 */
export function lettersShown(el: Element): string {
  const box = el.getBoundingClientRect();
  const range = document.createRange();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let shown = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    for (let i = 0; i < node.data.length; i += 1) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const drawn = range.getBoundingClientRect();
      const inside =
        drawn.width > 0 &&
        drawn.left >= box.left - 1 &&
        drawn.right <= box.right + 1 &&
        drawn.top + drawn.height / 2 <= box.bottom;
      if (inside) shown += node.data[i];
    }
  }
  return lettersOf(shown);
}

function scrollsSideways(el: Element): boolean {
  for (let box = el.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowX)) return true;
  }
  return false;
}

/**
 * The controls in `root` that end past the window's sides, by name. One in a
 * strip that scrolls sideways is left out: it can be brought into view.
 */
export function pastTheScreen(root: ParentNode): string[] {
  return [...root.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea")]
    .filter((el) => el.checkVisibility() && !scrollsSideways(el))
    .filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && (box.left < -0.5 || box.right > window.innerWidth + 0.5);
    })
    .map((el) => el.getAttribute("aria-label") ?? el.textContent!.trim());
}
