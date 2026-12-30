import { instant } from "@shared/db-utils/instant";
import { Temporal } from "@shared/temporal";
import { sqliteTable, text, integer, real, index } from "drizzle-orm/sqlite-core";

/**
 * Recurring event series — the template that `events` rows are materialised from.
 *
 * Instances live in the `events` table with `series_id` set to the series row's id.
 * Editing `event_series` row → bulk updates future non-override instances.
 * Editing a single `events` row sets `instance_override = true` so it survives
 * subsequent series-level edits.
 *
 * Chosen over a virtual/RRULE-on-read model because every existing discovery,
 * RSVP, ICS, comms, and map query already assumes a concrete `events.id`.
 */
export const eventSeries = sqliteTable(
  "event_series",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description"),
    location: text("location"),
    venue: text("venue"),
    latitude: real("latitude"),
    longitude: real("longitude"),
    category: text("category"),
    imageUrl: text("image_url"),
    durationMinutes: integer("duration_minutes"),
    visibility: text("visibility", { enum: ["public", "private"] })
      .notNull()
      .default("public"),
    guestListVisibility: text("guest_list_visibility", {
      enum: ["public", "connections", "private"],
    })
      .notNull()
      .default("public"),
    joinPolicy: text("join_policy", { enum: ["open", "guest_list"] })
      .notNull()
      .default("open"),
    allowInterested: integer("allow_interested", { mode: "boolean" }).notNull().default(true),
    commsChannels: text("comms_channels").notNull().default('["email"]'),
    rrule: text("rrule").notNull(),
    dtstart: instant("dtstart").notNull(),
    until: instant("until"),
    materializedThrough: instant("materialized_through").notNull(),
    timezone: text("timezone").notNull().default("UTC"),
    status: text("status", { enum: ["active", "ended", "cancelled"] })
      .notNull()
      .default("active"),
    chatId: text("chat_id"),
    createdByProfileId: text("created_by_profile_id").notNull(),
    createdByName: text("created_by_name"),
    createdByAvatar: text("created_by_avatar"),
    createdAt: instant("created_at")
      .notNull()
      .$defaultFn(() => Temporal.Now.instant()),
    updatedAt: instant("updated_at")
      .notNull()
      .$defaultFn(() => Temporal.Now.instant()),
  },
  (t) => [index("event_series_created_by_idx").on(t.createdByProfileId)],
);

export type EventSeries = typeof eventSeries.$inferSelect;
export type NewEventSeries = typeof eventSeries.$inferInsert;
