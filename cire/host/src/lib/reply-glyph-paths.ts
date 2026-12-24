import { Ban, Check, type IconNode, X } from "lucide";

/**
 * The question mark a maybe carries, in a 24-unit box with a 3-unit stroke:
 * drawn 1.4 units low, so its ink, heavy at the hook, sits mid-circle
 * (`cire/host/DESIGN.md` §Status marks). `StatusMark` and the floor plan's
 * chairs draw it from here, so the two cannot drift.
 */
export const QUESTION_GLYPH: IconNode = [
  ["path", { d: "M8.5 10.4a3.5 3.5 0 1 1 5.3 3c-1.1.6-1.8 1.4-1.8 2.6" }],
  ["path", { d: "M12 19.9h.01" }],
];

/**
 * The raw drawing of each reply's glyph, as `lucide` and {@link QUESTION_GLYPH}
 * hold it: the floor plan draws them inside a chair, where an `<svg>` of its
 * own would not turn with the room. The same nodes `icons.ts` draws `Check`,
 * `X` and `Ban` from.
 */
export const REPLY_GLYPHS = {
  check: Check,
  x: X,
  ban: Ban,
  question: QUESTION_GLYPH,
} as const satisfies Readonly<Record<string, IconNode>>;

/** One of the reply glyphs. */
export type ReplyGlyph = keyof typeof REPLY_GLYPHS;
