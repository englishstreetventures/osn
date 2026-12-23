/** The box each piece of `text` is drawn in inside `el`, whatever cuts it: the
 *  glyphs' own place, so a word an ellipsis hides measures outside `el`. */
export function wordBox(el: Element, text: string): DOMRect {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent?.indexOf(text) ?? -1;
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + text.length);
    return range.getBoundingClientRect();
  }
  throw new Error(`no "${text}" in "${el.textContent}"`);
}
