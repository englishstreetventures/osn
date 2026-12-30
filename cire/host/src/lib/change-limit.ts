/** What a change to the guest list or the schedule says when the API's
 *  per-minute rate limit refuses it (HTTP 429). */
export const TOO_MANY_CHANGES = "Too many changes at once. Wait a minute and try again.";

/** The same for an editor's save, whose form keeps what was typed. `again` is
 *  what the host does after the minute. */
export function tooManySaves(again: string): string {
  return `Too many changes at once. Your edits are still here. Wait a minute, then ${again}.`;
}

/** The same for deleting an event, which has no edits to keep. */
export const TOO_MANY_DELETES = "Too many changes at once. Wait a minute, then press Delete again.";
