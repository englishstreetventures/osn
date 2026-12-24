import { createEffect, createSignal, type Accessor } from "solid-js";

const SPEAK_AFTER_CLOSE_MS = 150;

interface RsvpSavedStatusOptions {
  sheet: Accessor<unknown>;
  household: Accessor<unknown>;
}

/**
 * What the page says aloud when an RSVP is saved, for {@link RsvpSavedStatus}
 * to hold. `saved` takes the event's name as the save lands; `words` is what
 * the region holds.
 *
 * The sheet is a modal dialog, so a region at the page root is inert while it
 * is up, and words put in it then are never spoken. The words wait for the
 * sheet to close, however it closes. An open sheet empties the region, so each
 * save changes its text, one for the same event included.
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
  const [waiting, setWaiting] = createSignal<string | null>(null);
  const [words, setWords] = createSignal("");

  createEffect(
    () => ({
      signedIn: options.household() !== null,
      covered: options.sheet() !== null,
      next: waiting(),
    }),
    ({ signedIn, covered, next }) => {
      if (!signedIn) setWaiting(null);
      if (!signedIn || covered) {
        setWords("");
        return;
      }
      if (next === null) return;
      const timer = setTimeout(() => {
        setWords(next);
        setWaiting(null);
      }, SPEAK_AFTER_CLOSE_MS);
      return () => clearTimeout(timer);
    },
  );

  return {
    words,
    saved: (eventName: string) => {
      setWaiting(`Your RSVP for ${eventName} has been saved.`);
    },
  };
}

/**
 * The page's live region for a saved RSVP. Mount one at the root of the invite
 * page, outside the sheet and never conditionally: a region created together
 * with its words is often not spoken.
 */
export function RsvpSavedStatus(props: { words: string }) {
  return (
    <p
      class="sr-only"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this stands outside any form.
      role="status"
    >
      {props.words}
    </p>
  );
}
