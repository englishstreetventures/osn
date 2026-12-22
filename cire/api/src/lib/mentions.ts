const MENTION = /@\[(whost_[A-Za-z0-9_-]{1,64})\]/g;

/** What a mention reads as when its seat is not one of the wedding's any more,
 *  or OSN gave no name for it. */
export const UNNAMED_MENTION = "a co-host";

/** What opens a mention in a task's notes. The seat's id follows, never a
 *  handle, so a rename breaks nothing; then {@link MENTION_END}. */
export const MENTION_START = "@[";

/** What closes a mention. */
export const MENTION_END = "]";

/**
 * The seat ids `notes` mention, each once, in the order first mentioned. The
 * ids are whatever was typed: resolve them only against the seats of the
 * wedding being read.
 */
export function mentionedSeats(notes: string | null): string[] {
  if (notes === null) return [];
  return [...new Set(Array.from(notes.matchAll(MENTION), (match) => match[1]!))];
}

/** `notes` as plain text, each mention written as `nameOf` its seat. */
export function renderMentions(notes: string, nameOf: (hostId: string) => string): string {
  return notes.replace(MENTION, (_, hostId: string) => nameOf(hostId));
}
