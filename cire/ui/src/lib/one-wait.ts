import { onCleanup } from "solid-js";

let startedAt: number | null = null;
let waiting = 0;

/**
 * How long the reader has been waiting, in milliseconds, when this placeholder
 * is drawn. Call it once, in a component that stands for content on its way.
 *
 * Placeholders that follow each other are one wait: the portal's outline, then
 * a panel's while its chunk is fetched, then the view's own while it reads. One
 * drawn while another stands, or in the frame the last one left, counts from
 * the first one's start, so `late-in` holds once and never blanks the page
 * again. A frame painted with no placeholder ends the wait.
 *
 * `since` is a start the caller knows, on `performance.now()`'s clock.
 */
export function joinWait(since?: number): number {
  startedAt = since ?? startedAt ?? performance.now();
  waiting += 1;
  onCleanup(() => {
    waiting -= 1;
    requestAnimationFrame(() => {
      if (waiting === 0) startedAt = null;
    });
  });
  return performance.now() - startedAt;
}
