import { repliesCount, type RepliesCount } from "./rail-counts";
import type { RsvpEvent } from "./rsvps-store";
import type { WeddingSettings } from "./settings-store";
import { daysUntil, formatWeddingDate } from "./wedding-date";

/** What the rail's wedding card shows, from the reads the Overview makes. */
export interface RailCard {
  /** The date and the days to it, negative once past; `"unset"` when the
   *  wedding has none; `null` while that is not known, and for a stored value
   *  that is not a date. */
  date: { days: number; text: string } | "unset" | null;
  /** `null` while nobody is invited, or while that is not known. */
  replies: RepliesCount | null;
}

export function railCard(input: {
  settings: Pick<WeddingSettings, "weddingDate"> | null;
  replies: readonly RsvpEvent[] | null;
  now: number;
}): RailCard {
  return { date: cardDate(input.settings, input.now), replies: repliesCount(input.replies) };
}

function cardDate(
  settings: Pick<WeddingSettings, "weddingDate"> | null,
  now: number,
): RailCard["date"] {
  if (!settings) return null;
  const iso = settings.weddingDate;
  if (!iso) return "unset";
  const days = daysUntil(iso, now);
  return days === null ? null : { days, text: formatWeddingDate(iso) };
}
