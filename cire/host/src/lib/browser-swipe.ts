let animated = false;

/**
 * Notes whether the browser has itself animated the Back or Forward that
 * `event` reports, as Safari and Chrome do for a swipe from the screen's edge.
 *
 * Call it in the handler that changes the route, before the change: a window's
 * listeners run in the order they were added, and the page can update between
 * two of them, so a listener of the view's own hears of the swipe too late.
 */
export function noteBrowserSwipe(event: PopStateEvent): void {
  animated = event.hasUAVisualTransition === true;
  if (animated) setTimeout(() => (animated = false), 0);
}

/** Whether the change being made now follows a swipe the browser has animated. */
export const browserHasSwiped = (): boolean => animated;
