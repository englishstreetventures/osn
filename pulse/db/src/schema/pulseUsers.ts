import { instant } from "@shared/db-utils/instant";
import { Temporal } from "@shared/temporal";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Pulse-specific user configuration, keyed by the OSN profile id.
 *
 * Kept in `pulse/db` (not `osn/db`) so that identity data (name, etc.)
 * stays owned by OSN and app-specific preferences live alongside the app's
 * own data. No foreign key — the `profileId` references `osn_db.users.id`
 * across a cross-DB boundary.
 *
 * Rows are created lazily on first Pulse write (RSVP, event creation, or
 * explicit settings update). Readers fall back to defaults when no row exists.
 */
export const pulseUsers = sqliteTable("pulse_users", {
  profileId: text("profile_id").primaryKey(),
  attendanceVisibility: text("attendance_visibility", {
    enum: ["connections", "no_one"],
  })
    .notNull()
    .default("connections"),
  createdAt: instant("created_at")
    .notNull()
    .$defaultFn(() => Temporal.Now.instant()),
  updatedAt: instant("updated_at")
    .notNull()
    .$defaultFn(() => Temporal.Now.instant()),
});

export type PulseProfile = typeof pulseUsers.$inferSelect;
export type NewPulseProfile = typeof pulseUsers.$inferInsert;
