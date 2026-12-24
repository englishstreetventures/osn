import type { SeatFace } from "./hosts-store";

const MENTION = /@\[(whost_[A-Za-z0-9_-]{1,64})\]/g;

/** What a mention reads as when its seat has left the wedding, or OSN gave no
 *  name for it. */
export const UNNAMED_MENTION = "a co-host";

/** A run of a task's notes: words as typed, or one mention, by its seat. */
export type Segment = { kind: "text"; text: string } | { kind: "mention"; hostId: string };

/**
 * A task's notes in order, split at each mention. A mention is stored as
 * `@[whost_…]`, the seat's id and never a handle, so a rename breaks nothing.
 * Anything else, `@sam` and `@[front]` included, is ordinary text.
 */
export function segments(notes: string): Segment[] {
  const found: Segment[] = [];
  let at = 0;
  for (const match of notes.matchAll(MENTION)) {
    if (match.index > at) found.push({ kind: "text", text: notes.slice(at, match.index) });
    found.push({ kind: "mention", hostId: match[1]! });
    at = match.index + match[0].length;
  }
  if (at < notes.length) found.push({ kind: "text", text: notes.slice(at) });
  return found;
}

/** Do these notes mention anyone? */
export function hasMention(notes: string | null): boolean {
  return notes !== null && notes.search(MENTION) !== -1;
}

/** The name a mention shows: the display name, else the handle, else `null`. */
export function mentionName(seat: SeatFace | undefined): string | null {
  if (seat?.displayName) return seat.displayName;
  return seat?.handle ? `@${seat.handle}` : null;
}

/** Where one mention sits in a draft's text, and whose it is. */
export interface MentionRange {
  start: number;
  /** One past its last character. */
  end: number;
  hostId: string;
}

/**
 * Notes as they are edited: the words the field shows, and beside them which
 * runs of those words are mentions, in order. It knows nothing of the field,
 * so another source of edits can drive it.
 */
export interface Draft {
  text: string;
  ranges: readonly MentionRange[];
}

function labelFor(
  hostId: string,
  handle: string | undefined,
  taken: readonly { hostId: string; label: string }[],
): string {
  if (handle) return `@${handle}`;
  const same = taken.find((other) => other.hostId === hostId);
  if (same) return same.label;
  const labels = new Set(taken.map((other) => other.label));
  let n = 1;
  while (labels.has(`@co-host ${n}`)) n += 1;
  return `@co-host ${n}`;
}

const labelled = (draft: Draft) =>
  draft.ranges.map(({ start, end, hostId }) => ({ hostId, label: draft.text.slice(start, end) }));

/**
 * Stored notes as a draft: each mention written `@handle`, or `@co-host 1`,
 * `@co-host 2` for people `handleOf` knows no handle for. Line ends become the
 * `\n` a text box holds.
 */
export function toDraft(
  notes: string | null,
  handleOf: (hostId: string) => string | undefined,
): Draft {
  let text = "";
  const ranges: MentionRange[] = [];
  for (const segment of segments((notes ?? "").replace(/\r\n?/g, "\n"))) {
    if (segment.kind === "text") {
      text += segment.text;
      continue;
    }
    const { hostId } = segment;
    const start = text.length;
    text += labelFor(hostId, handleOf(hostId), labelled({ text, ranges }));
    ranges.push({ start, end: text.length, hostId });
  }
  return { text, ranges };
}

/** A draft as it is stored: every range written back as its seat's mention. */
export function fromDraft(draft: Draft): string {
  let notes = "";
  let at = 0;
  for (const { start, end, hostId } of draft.ranges) {
    notes += `${draft.text.slice(at, start)}@[${hostId}]`;
    at = end;
  }
  return notes + draft.text.slice(at);
}

function replaced(draft: Draft, from: number, to: number, words: string): Draft {
  const moved = from + words.length - to;
  return {
    text: draft.text.slice(0, from) + words + draft.text.slice(to),
    ranges: draft.ranges.flatMap((range) => {
      if (range.end <= from) return [range];
      if (range.start >= to) {
        return [{ ...range, start: range.start + moved, end: range.end + moved }];
      }
      return [];
    }),
  };
}

/**
 * The draft after the field changed to `next`, with the caret where the change
 * left it. The text after the caret is what the edit did not reach, so the edit
 * is placed where it happened: two mentions that read the same are never taken
 * for each other. A mention the edit cuts into becomes the plain text left of
 * it; the others move with their words.
 */
export function editDraft(draft: Draft, next: string, caret: number): Draft {
  const { text } = draft;
  const most = Math.min(next.length - caret, text.length);
  let after = 0;
  while (after < most && text.at(-1 - after) === next.at(-1 - after)) after += 1;
  const to = text.length - after;
  const until = next.length - after;
  let from = 0;
  while (from < to && from < until && text[from] === next[from]) from += 1;
  return replaced(draft, from, to, next.slice(from, until));
}

/** A pick, made: the draft that holds it, and where the caret goes. */
export interface PickedMention {
  draft: Draft;
  caret: number;
}

/**
 * The draft with `hostId` mentioned in place of the text from `from` to `to`,
 * a space after it unless one is there.
 */
export function insertMention(
  draft: Draft,
  from: number,
  to: number,
  hostId: string,
  handle: string | undefined,
): PickedMention {
  const label = labelFor(hostId, handle, labelled(draft));
  const spaced = /^\s/.test(draft.text.slice(to));
  const next = replaced(draft, from, to, spaced ? label : `${label} `);
  const end = from + label.length;
  const ranges = [...next.ranges, { start: from, end, hostId }].toSorted(
    (a, b) => a.start - b.start,
  );
  return { draft: { text: next.text, ranges }, caret: end + 1 };
}

const ASKED = /(?:^|[^\p{L}\p{N}_])@([\p{L}\p{N}_.-]*)$/u;

/**
 * Whom the caret is asking for: the `@` it follows and the letters typed since,
 * or `null` where it asks for nobody. An `@` inside a word (an email address)
 * asks for nobody, and neither does a mention already made.
 */
export function mentionQuery(draft: Draft, caret: number): { from: number; query: string } | null {
  const match = ASKED.exec(draft.text.slice(0, caret));
  if (!match) return null;
  const query = match[1]!;
  const from = caret - query.length - 1;
  if (draft.ranges.some((range) => range.start <= from && from < range.end)) return null;
  return { from, query };
}
