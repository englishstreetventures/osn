import { repliesCount, type RepliesCount } from "./rail-counts";
import type { RsvpEvent } from "./rsvps-store";
import { weddingCountdown, type WeddingCountdown } from "./wedding-month";

/** What the rail's wedding card shows, from the reads the Overview makes. */
export interface RailCard {
  /** What the wedding counts to; `null` while that is not known. */
  countdown: WeddingCountdown | null;
  /** `null` while nobody is invited, or while that is not known. */
  replies: RepliesCount | null;
}

/** The card, from a wedding's settings, events and replies, each `null` while
 *  unread or when its read failed. */
export function railCard(
  input: Parameters<typeof weddingCountdown>[0] & { replies: readonly RsvpEvent[] | null },
): RailCard {
  return { countdown: weddingCountdown(input), replies: repliesCount(input.replies) };
}
