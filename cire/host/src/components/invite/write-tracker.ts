/**
 * Runs the invite builder's writes, and reads the invite again after writes
 * whose answers cannot be trusted to hold the newest row: two were out at the
 * same time, so the last answer to arrive may lack the other's change, or an
 * answer was not a customisation, as when a crop is refused because its photo
 * changed.
 *
 * The read goes out once no write is. Until one lands, the page is unsettled,
 * and every write that finishes with no other out asks for a read: so a write
 * that starts during a read, or after a failed one, gets a read of its own.
 *
 * `readAgain` shows the row it reads and answers whether it did. It must not
 * reject, and must show nothing once `isCurrent()` is false: a newer write has
 * started, whose answer or whose own read is newer.
 *
 * `write` resolves when `run` has, and, if `run` called `answerUnusable` and was
 * the last write out, when the read after it has too. `unsettled` says whether a
 * write is out, or the newest row is still to be read.
 */
export function createWriteTracker(readAgain: (isCurrent: () => boolean) => Promise<boolean>) {
  let out = 0;
  let started = 0;
  let stale = false;

  async function finish(): Promise<void> {
    out -= 1;
    if (out > 0 || !stale) return;
    const at = started;
    const isCurrent = () => started === at;
    if ((await readAgain(isCurrent)) && isCurrent()) stale = false;
  }

  async function write(run: (answerUnusable: () => void) => Promise<void>): Promise<void> {
    if (out > 0) stale = true;
    out += 1;
    started += 1;
    let waits = false;
    try {
      await run(() => {
        stale = true;
        waits = true;
      });
    } catch (err) {
      void finish();
      throw err;
    }
    const finished = finish();
    if (waits) await finished;
  }

  const unsettled = () => out > 0 || stale;

  return { write, unsettled };
}
