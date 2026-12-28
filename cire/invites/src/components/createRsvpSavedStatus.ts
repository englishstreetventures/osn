import { createEffect, createSignal, type Accessor } from "solid-js";

const SPEAK_AFTER_CLOSE_MS = 150;
const NONE: readonly string[] = [];

interface RsvpSavedStatusOptions {
  sheet: Accessor<unknown>;
  household: Accessor<unknown>;
}

/**
 * What the page says aloud when an RSVP is saved, for `RsvpSavedStatus` to
 * hold. `announce` takes the event's name as the save lands; `words` is what
 * the region holds.
 *
 * The sheet is a modal dialog, so a region at the page root is inert while it
 * is up, and words put in it then are never spoken. The words wait until no
 * sheet is open, whichever event's it is and however it closes, and name every
 * event saved meanwhile. An open sheet empties the region, and so does a save
 * with none open, so each save changes its text, one for the same event
 * included.
 *
 * They go in `SPEAK_AFTER_CLOSE_MS` after the close. Closing hands focus back
 * to the event card and takes the page out of `inert`, so by then the region
 * is exposed and empty, and what the guest hears first is where they are.
 *
 * `sheet` is the open sheet and `household` the signed-in one, each null for
 * none. Signing out empties the region, so the next household to use the
 * device does not find the last one's event in it.
 */
export function createRsvpSavedStatus(options: RsvpSavedStatusOptions) {
  const [waiting, setWaiting] = createSignal(NONE);
  const [words, setWords] = createSignal("");

  createEffect(
    () => ({
      signedIn: options.household() !== null,
      covered: options.sheet() !== null,
      next: waiting(),
    }),
    ({ signedIn, covered, next }) => {
      if (!signedIn) setWaiting(NONE);
      if (!signedIn || covered) {
        setWords("");
        return;
      }
      if (next.length === 0) return;
      setWords("");
      const timer = setTimeout(() => {
        setWords(next.map((name) => `Your RSVP for ${name} has been saved.`).join(" "));
        setWaiting(NONE);
      }, SPEAK_AFTER_CLOSE_MS);
      return () => clearTimeout(timer);
    },
  );

  return {
    words,
    announce: (eventName: string) => {
      setWaiting((names) => (names.includes(eventName) ? names : [...names, eventName]));
    },
  };
}
