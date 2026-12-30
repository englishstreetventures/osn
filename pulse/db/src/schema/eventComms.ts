import { instant } from "@shared/db-utils/instant";
import { Temporal } from "@shared/temporal";
import { sqliteTable, text, index } from "drizzle-orm/sqlite-core";

import { events } from "./events";

/**
 * Append-only log of communication blasts sent (or queued) for an event.
 *
 * Rows are created by the comms service when the organiser sends a blast.
 * Actual sending is stubbed today — `sentAt` is filled immediately with the
 * timestamp the row was created and no external SMS/email is dispatched.
 * When real providers land, the stub becomes a queue write and `sentAt`
 * becomes null until the provider confirms delivery.
 */
export const eventComms = sqliteTable(
  "event_comms",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id),
    channel: text("channel", { enum: ["sms", "email"] }).notNull(),
    body: text("body").notNull(),
    sentByProfileId: text("sent_by_profile_id").notNull(),
    sentAt: instant("sent_at"),
    createdAt: instant("created_at")
      .notNull()
      .$defaultFn(() => Temporal.Now.instant()),
  },
  (t) => [
    index("event_comms_event_idx").on(t.eventId),
    index("event_comms_sent_by_idx").on(t.sentByProfileId),
  ],
);

export type EventComm = typeof eventComms.$inferSelect;
export type NewEventComm = typeof eventComms.$inferInsert;
