/** Every word on the page that says something is being fetched, left out of
 *  sight ones and an outline's transparent ones aside. */
export function visibleWaitingWords(): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent?.trim() ?? "";
    const parent = walker.currentNode.parentElement;
    if (!/loading|^(checking|finding)\b/i.test(text) || !parent) continue;
    if (parent.closest(`.sr-only, [class~="base:sr-only"], [data-skeleton-outline], style, script`))
      continue;
    found.push(text);
  }
  return found;
}
