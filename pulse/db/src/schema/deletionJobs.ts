import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

/**
 * Per-profile soft-delete tombstones for "leave Pulse" (Flow B).
 *
 * Independent from osn-api's `deletion_jobs` table (which tracks full-account
 * OSN-level erasure). A user can be in this table without being deleted from
 * OSN — they're just leaving Pulse. Only a leave writes a row here; a full
 * OSN-level delete reaching Pulse deletes the account's rows.
 *
 * Lifecycle:
 *   1. Soft-delete: insert row; hosted events are cancelled with a 14-day
 *      public-cancellation window. RSVPs, close friends, comms and
 *      `pulse_users` stay, so a cancel inside the window loses nothing.
 *   2. Cancel, only before `hard_delete_at`: the row is deleted; hosted
 *      events the leave cancelled are restored.
 *   3. After `hard_delete_at`, the sweeper purges the person's Pulse data
 *      and removes the deletion_jobs row.
 *
 * `enrollment_notify_done_at` records when osn-api confirmed the leave
 * (answered 2xx; it sets `app_enrollments.left_at`). NULL means it has not:
 * the retry sweep calls osn-api again for the row on every pass until it
 * does, or until the row is deleted.
 */
export const pulseDeletionJobs = sqliteTable(
  "pulse_deletion_jobs",
  {
    /** PK = profileId — one in-flight Pulse deletion per profile. */
    profileId: text("profile_id").primaryKey(),
    /** Cross-DB ref to osn-db accounts.id (no FK). Used to call back to osn-api. */
    accountId: text("account_id").notNull(),
    /** Unix seconds. */
    softDeletedAt: integer("soft_deleted_at").notNull(),
    /** Unix seconds. softDeletedAt + 7 days. */
    hardDeleteAt: integer("hard_delete_at").notNull(),
    /** Unix seconds. Set once, when osn-api confirms it set `app_enrollments.left_at`. */
    enrollmentNotifyDoneAt: integer("enrollment_notify_done_at"),
    /** Why the leave was asked for; the leave route writes the default, "user_request". */
    reason: text("reason").notNull().default("user_request"),
  },
  (t) => [
    index("pulse_deletion_jobs_hard_delete_idx").on(t.hardDeleteAt),
    index("pulse_deletion_jobs_account_idx").on(t.accountId),
  ],
);

export type PulseDeletionJob = typeof pulseDeletionJobs.$inferSelect;
export type NewPulseDeletionJob = typeof pulseDeletionJobs.$inferInsert;

/**
 * Replay-protection ledger for the ARC-gated `/internal/account-deleted`
 * endpoint. Without this, a captured `account:erase` ARC token (or
 * a compromised osn-api key) could be replayed against pulse-api with
 * arbitrary `accountId`/`profileIds[]` to nuke any user's Pulse data.
 *
 * The endpoint inserts a row keyed by `accountId` on first call; later calls
 * write nothing and answer what Pulse keeps, read from the kept events. Rows are kept
 * indefinitely — they're 32 bytes each and the row count is bounded by
 * the lifetime number of full-account deletions across the platform.
 */
export const pulseAccountPurges = sqliteTable("pulse_account_purges", {
  accountId: text("account_id").primaryKey(),
  /** Unix seconds. */
  processedAt: integer("processed_at").notNull(),
  /** Number of profile rows purged on this call (logging / audit). */
  profileCount: integer("profile_count").notNull(),
});

export type PulseAccountPurge = typeof pulseAccountPurges.$inferSelect;
export type NewPulseAccountPurge = typeof pulseAccountPurges.$inferInsert;
