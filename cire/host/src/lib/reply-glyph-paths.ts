import { QUESTION_PATH } from "@cire/ui/lib/status-mark";
import { Ban, type IconNode, X } from "lucide";

/**
 * The raw drawing of each glyph a reply puts on a chair: the floor plan draws
 * them inside the chair, where an `<svg>` of its own would not turn with the
 * room. The question mark is `StatusMark`'s own path, and the cross and the ban
 * are the nodes `icons.ts` draws `X` and `Ban` from. Each is centred on
 * (12, 12) of its 24-unit box.
 */
export const REPLY_GLYPHS = {
  x: X,
  ban: Ban,
  question: [["path", { d: QUESTION_PATH }]],
} as const satisfies Readonly<Record<string, IconNode>>;

/** One of the reply glyphs. */
export type ReplyGlyph = keyof typeof REPLY_GLYPHS;
