import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

/** The enrolment Pulse wants osn-api to hold for an account. */
export type EnrollmentState = "joined" | "left";

/**
 * What Pulse last asked osn-api to record about an account's Pulse
 * enrolment: one row per account, and the latest ask overwrites the last.
 *
 * Onboarding, a restore, and a profile Pulse maps while the row holds `left`
 * ask `joined`; the leave of the account's last profile that uses Pulse asks
 * `left`, and another profile's leave asks nothing. Every ask sets
 * `requested_at` to a value greater than the row's previous one and clears
 * `sent_at`, so a send can name the ask it delivered by
 * `(account_id, requested_at)`.
 *
 * `sent_at` is set when osn-api answered 2xx to a call that started at least
 * the settling delay after the ask (`ENROLLMENT_NOTICE_SETTLE_SECONDS` in
 * pulse-api), so every older call had been aborted well before it. NULL means
 * not yet settled: the sweep sends the ask again on each pass until it is.
 *
 * `account_id` is server-side only and never appears in a response. A `left`
 * row goes with the account's last leave job, or becomes a `joined` ask then
 * when another profile of the account uses Pulse; a `joined` row stays while
 * the account uses Pulse, like `pulse_account_onboarding`.
 */
export const pulseEnrollmentNotices = sqliteTable(
  "pulse_enrollment_notices",
  {
    /** Cross-DB ref to osn-db accounts.id (no FK). */
    accountId: text("account_id").primaryKey(),
    state: text("state", { enum: ["joined", "left"] }).notNull(),
    /** Unix seconds. Strictly increases with each ask for the account. */
    requestedAt: integer("requested_at").notNull(),
    /** Unix seconds. When osn-api answered a settling call for this ask; NULL until then. */
    sentAt: integer("sent_at"),
  },
  (t) => [index("pulse_enrollment_notices_unsent_idx").on(t.sentAt, t.requestedAt)],
);

export type PulseEnrollmentNotice = typeof pulseEnrollmentNotices.$inferSelect;
export type NewPulseEnrollmentNotice = typeof pulseEnrollmentNotices.$inferInsert;
