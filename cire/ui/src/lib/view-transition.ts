/** How long a view transition may show no frame after its change. */
export const STALL_MS = 500;

/**
 * Skips a view transition the browser has stopped before its first frame.
 *
 * A window resized just before a transition, or before its first frame, can
 * leave Chromium drawing nothing until it gives up, four seconds later. The
 * time runs from the end of the update, so a slow update is never cut short,
 * and an update that throws is still reported.
 */
export function endIfStalled(transition: ViewTransition): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => clearTimeout(timer);
  const start = () => {
    timer = setTimeout(() => transition.skipTransition(), STALL_MS);
  };
  void transition.updateCallbackDone.then(start);
  transition.ready.then(clear, clear);
  transition.finished.then(clear, clear);
}
