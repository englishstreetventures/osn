import type { Temporal } from "@shared/temporal";

/**
 * cire-api's cron triggers. `wrangler.toml` and the cire stack declare
 * {@link DAILY_CRON} and {@link HOURLY_CRON}: `tests/wrangler-config.test.ts`
 * holds both of `wrangler.toml`'s lists equal to those two, and
 * `cire/infra/tests/parity.test.ts` (K3, PA3) holds the stack's lists equal to
 * `wrangler.toml`'s production one. Cloudflare hands `scheduled` the expression
 * exactly as configured, character for character, so `event.cron` tells them
 * apart. An expression `scheduled` does not know runs nothing: the daily run
 * mails hosts and counts days, so it must not run on a trigger a later or an
 * earlier version declared.
 *
 * - {@link DAILY_CRON}: 04:00 UTC, every maintenance job but one, in one
 *   invocation (`src/index.ts` `scheduled`).
 * - {@link HAND_BACK_CRON}: 04:30 UTC, the retired Standard account hand-back
 *   (`maintenanceSweeps.handBackRetiredAccounts`) and, where the Musubi AI
 *   Worker is expected, the endings queued for it (`services/ai-endings.ts`),
 *   and, where the Musubi support Worker is, the people and weddings queued for
 *   it to forget (`services/support-forgets.ts`), so their calls and queries
 *   stay out of the daily invocation. Not declared:
 *   an earlier version declared it, and the code knows it while that trigger may
 *   still fire.
 * - {@link HOURLY_CRON}: those jobs at 04:30 UTC, and at any other hour the
 *   guest emails that wait (`services/saved-address-mail.ts`).
 */
export const DAILY_CRON = "0 4 * * *";
export const HAND_BACK_CRON = "30 4 * * *";
export const HOURLY_CRON = "30 * * * *";

/** What one cron invocation runs. */
export type CronRun = "daily" | "hand_back" | "hourly" | "unknown";

const HAND_BACK_HOUR = 4;

/** What the trigger `cron`, scheduled for `at`, runs. */
export const cronRunOf = (cron: string, at: Temporal.Instant): CronRun => {
  switch (cron) {
    case DAILY_CRON:
      return "daily";
    case HAND_BACK_CRON:
      return "hand_back";
    case HOURLY_CRON:
      return at.toZonedDateTimeISO("UTC").hour === HAND_BACK_HOUR ? "hand_back" : "hourly";
    default:
      return "unknown";
  }
};
