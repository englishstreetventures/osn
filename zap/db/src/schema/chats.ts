import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

export const chats = sqliteTable(
  "chats",
  {
    id: text("id").primaryKey(),
    type: text("type", { enum: ["dm", "group", "event"] }).notNull(),
    class: text("class", { enum: ["c2c", "c2b"] })
      .notNull()
      .default("c2c"),
    title: text("title"),
    eventId: text("event_id"),
    createdByProfileId: text("created_by_profile_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("chats_type_idx").on(t.type),
    index("chats_event_id_idx").on(t.eventId),
    index("chats_created_by_profile_id_idx").on(t.createdByProfileId),
  ],
);

export type Chat = typeof chats.$inferSelect;
export type NewChat = typeof chats.$inferInsert;
