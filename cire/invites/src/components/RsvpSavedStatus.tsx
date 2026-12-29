/**
 * The page's live region for a saved RSVP: it holds what
 * `createRsvpSavedStatus` has to say. Mount one at the root of the invite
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
