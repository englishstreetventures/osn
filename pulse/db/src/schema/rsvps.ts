import { instant } from "@shared/db-utils/instant";
import { Temporal } from "@shared/temporal";
import { sqliteTable, text, index, unique } from "drizzle-orm/sqlite-core";

import { events } from "./events";

export const eventRsvps = sqliteTable(
  "event_rsvps",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id),
    profileId: text("profile_id").notNull(),
    status: text("status", { enum: ["going", "maybe", "not_going", "invited"] })
      .notNull()
      .default("going"),
    invitedByProfileId: text("invited_by_profile_id"),
    shareSourceFirst: text("share_source_first"),
    shareSourceFirstSeenAt: instant("share_source_first_seen_at"),
    shareSourceLast: text("share_source_last"),
    shareSourceLastSeenAt: instant("share_source_last_seen_at"),
    createdAt: instant("created_at")
      .notNull()
      .$defaultFn(() => Temporal.Now.instant()),
  },
  (t) => [
    unique("event_rsvps_pair_idx").on(t.eventId, t.profileId),
    index("event_rsvps_profile_idx").on(t.profileId),
    index("event_rsvps_profile_event_idx").on(t.profileId, t.eventId),
    index("event_rsvps_event_status_idx").on(t.eventId, t.status),
  ],
);

export type EventRsvp = typeof eventRsvps.$inferSelect;
export type NewEventRsvp = typeof eventRsvps.$inferInsert;
