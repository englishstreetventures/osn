import { instant } from "@shared/db-utils/instant";
import { Temporal } from "@shared/temporal";
import { sqliteTable, text, integer, real, index } from "drizzle-orm/sqlite-core";

import { eventSeries } from "./eventSeries";
import { venues } from "./venues";

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description"),
    location: text("location"),
    venue: text("venue"),
    /**
     * Optional FK into the `venues` table. When set, the venue page at
     * `/venues/:venueId` aggregates this event into its programme. The
     * legacy free-text `venue` column above stays populated for events
     * that aren't tied to a registered venue (one-off pop-ups,
     * out-of-network spaces); we'll backfill + tighten this to NOT NULL
     * in a later migration once every active venue has a row.
     */
    venueId: text("venue_id").references(() => venues.id),
    latitude: real("latitude"),
    longitude: real("longitude"),
    category: text("category"),
    startTime: instant("start_time").notNull(),
    endTime: instant("end_time"),
    status: text("status", {
      enum: ["upcoming", "ongoing", "maybe_finished", "finished", "cancelled"],
    })
      .notNull()
      .default("upcoming"),
    imageUrl: text("image_url"),
    priceAmount: integer("price_amount"),
    priceCurrency: text("price_currency"),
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
    chatId: text("chat_id"),
    seriesId: text("series_id").references(() => eventSeries.id),
    instanceOverride: integer("instance_override", { mode: "boolean" }).notNull().default(false),
    createdByProfileId: text("created_by_profile_id").notNull(),
    createdByName: text("created_by_name"),
    createdByAvatar: text("created_by_avatar"),
    cancelledAt: integer("cancelled_at"),
    hardDeleteAt: integer("hard_delete_at"),
    cancellationReason: text("cancellation_reason", {
      enum: ["host_left", "organiser", "admin"],
    }),
    createdAt: instant("created_at")
      .notNull()
      .$defaultFn(() => Temporal.Now.instant()),
    updatedAt: instant("updated_at")
      .notNull()
      .$defaultFn(() => Temporal.Now.instant()),
  },
  (t) => [
    index("events_start_time_idx").on(t.startTime),
    index("events_created_by_profile_id_idx").on(t.createdByProfileId),
    index("events_visibility_start_time_idx").on(t.visibility, t.startTime),
    index("events_category_idx").on(t.category),
    index("events_lat_lng_idx").on(t.latitude, t.longitude),
    index("events_series_id_idx").on(t.seriesId, t.startTime),
    index("events_hard_delete_idx").on(t.hardDeleteAt),
    index("events_venue_id_idx").on(t.venueId, t.startTime),
  ],
);

export type Event = typeof events.$inferSelect;
export type NewEvent = typeof events.$inferInsert;
