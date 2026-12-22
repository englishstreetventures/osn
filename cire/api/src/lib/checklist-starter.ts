import type { TimeframeBucket } from "./checklist-buckets";

/** Days from the wedding's anchor (its first event in or after its month, or
 *  that month's 1st) to the due date of an item in each bucket. Negative is
 *  before the day; `day_of` is the day itself. */
export const STARTER_OFFSET_DAYS = {
  "12m": -365,
  "9m": -270,
  "6m": -180,
  "3m": -90,
  "1m": -30,
  "2w": -14,
  week_of: -7,
  day_of: 0,
} as const satisfies Record<TimeframeBucket, number>;

interface StarterItem {
  /** Stable identity; lower-case words joined by hyphens. Never renamed. */
  readonly key: string;
  readonly bucket: TimeframeBucket;
  readonly title: string;
}

/** In display order: bucket by bucket, then the order within each bucket. */
export const STARTER_ITEMS = [
  { key: "agree-budget", bucket: "12m", title: "Agree on an overall budget" },
  { key: "draft-guest-list", bucket: "12m", title: "Draft a first guest list" },
  { key: "book-venues", bucket: "12m", title: "Visit and book your venues" },

  { key: "book-key-suppliers", bucket: "9m", title: "Book the suppliers you most want" },
  { key: "send-save-the-dates", bucket: "9m", title: "Send save-the-dates" },
  {
    key: "guest-travel-stay",
    bucket: "9m",
    title: "Look into travel and places to stay for guests coming from afar",
  },

  { key: "plan-outfits", bucket: "6m", title: "Plan what you will wear" },
  { key: "book-other-suppliers", bucket: "6m", title: "Book the remaining suppliers" },
  { key: "design-invitations", bucket: "6m", title: "Design your invitations" },

  { key: "set-rsvp-deadline", bucket: "3m", title: "Choose the date replies are due by" },
  { key: "send-invitations", bucket: "3m", title: "Send your invitations" },
  { key: "check-paperwork", bucket: "3m", title: "Check any legal paperwork and its deadlines" },

  { key: "chase-replies", bucket: "1m", title: "Follow up on missing replies" },
  { key: "confirm-numbers", bucket: "1m", title: "Confirm final guest numbers with suppliers" },
  {
    key: "share-dietary-needs",
    bucket: "1m",
    title: "Send guests' dietary needs to whoever is providing the food",
  },

  { key: "confirm-timings", bucket: "2w", title: "Confirm timings with every supplier" },
  {
    key: "share-plan-for-the-day",
    bucket: "2w",
    title: "Share the plan for the day with everyone helping",
  },

  { key: "settle-balances", bucket: "week_of", title: "Pay any balances due before the day" },
  { key: "pack-for-the-day", bucket: "week_of", title: "Pack what you need for the day" },

  {
    key: "hand-over-contacts",
    bucket: "day_of",
    title: "Give someone you trust the supplier contacts and the plan",
  },
] as const satisfies readonly StarterItem[];
