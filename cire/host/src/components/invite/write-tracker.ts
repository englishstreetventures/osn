/**
 * Runs the invite builder's writes and reads the invite again, once, after the
 * last of them when an answer cannot be trusted: two writes were out at the
 * same time, so the last answer to arrive may not hold both, or a write says its
 * answer was not a customisation.
 *
 * The returned `write` resolves when `run` has, and, if `run` called
 * `unanswered` and was the last write out, when the reload has too. `reload`
 * must settle without rejecting. A write that starts while a reload is out
 * counts as overlapping it.
 */
export function createWriteTracker(reload: () => Promise<void>) {
  let inFlight = 0;
  let reloading = 0;
  let stale = false;

  async function readAgain() {
    reloading += 1;
    try {
      await reload();
    } finally {
      reloading -= 1;
    }
  }

  function settle(): Promise<void> | undefined {
    inFlight -= 1;
    if (inFlight > 0 || !stale) return undefined;
    stale = false;
    return readAgain();
  }

  return async function write(run: (unanswered: () => void) => Promise<void>): Promise<void> {
    if (inFlight > 0 || reloading > 0) stale = true;
    inFlight += 1;
    let awaited = false;
    try {
      await run(() => {
        stale = true;
        awaited = true;
      });
    } catch (err) {
      void settle();
      throw err;
    }
    const reread = settle();
    if (awaited) await reread;
  };
}
