import { ownerNoticeBudget } from "@cire/db";
import type { Temporal } from "@shared/temporal";
import { and, gt, gte, lt, lte, not, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Db } from "../db";
import { utcDay } from "./calendar-day";

const PROFILE_PREFIXES = {
  actor: "actor:",
  guestMail: "guest-mail:",
  guestMailSaves: "guest-mail-saves:",
} as const;
const GUEST_MAIL_BY_PREFIX = "guest-mail-by:";

/** What the key of every operator alert about guest email starts with. */
export const GUEST_MAIL_ALERT_PREFIX = "guest-mail-alert:";

/** The `owner_notice_budget` keys: what each day's count of emails is kept against. */
export const noticeBudgetKey = {
  /** Notices about one wedding. */
  wedding: (weddingId: string): string => `wedding:${weddingId}`,
  /** Refund notices about one wedding. */
  refund: (weddingId: string): string => `refund:${weddingId}`,
  /** Payout-account notices about one wedding. */
  retire: (weddingId: string): string => `retire:${weddingId}`,
  /** Owner notices one OSN profile caused. */
  actor: (osnProfileId: string): string => `${PROFILE_PREFIXES.actor}${osnProfileId}`,
  /** Guest emails one host profile's sends mailed, requests to confirm included, as in every guest key below. */
  guestMail: (osnProfileId: string): string => `${PROFILE_PREFIXES.guestMail}${osnProfileId}`,
  /** Guest emails to one mailbox, for any wedding, by its `mailboxTag`. */
  guestMailTo: (mailboxTag: string): string => `guest-mail-to:${mailboxTag}`,
  /** Guest emails one host profile's sends mailed one mailbox, by its `mailboxTag`. */
  guestMailBy: (osnProfileId: string, mailboxTag: string): string =>
    `${GUEST_MAIL_BY_PREFIX}${osnProfileId}:${mailboxTag}`,
  /** Guest emails the guests' own saves sent for one wedding. */
  guestMailWedding: (weddingId: string): string => `guest-mail-wedding:${weddingId}`,
  /** Guest emails the guests' own saves sent one mailbox for one wedding, by its `mailboxTag`. */
  guestMailWeddingTo: (weddingId: string, mailboxTag: string): string =>
    `guest-mail-wedding-to:${weddingId}:${mailboxTag}`,
  /** Guest emails the guests' own saves sent for the weddings one OSN profile created and owns. */
  guestMailSaves: (osnProfileId: string): string =>
    `${PROFILE_PREFIXES.guestMailSaves}${osnProfileId}`,
  /** Guest emails the guests' own saves sent one mailbox, for any wedding, by its `mailboxTag`. */
  guestMailSavesTo: (mailboxTag: string): string => `guest-mail-saves-to:${mailboxTag}`,
  /** Addresses one household saved for itself. */
  guestSaves: (familyId: string): string => `guest-saves:${familyId}`,
  /** Times one household saved an address of one mailbox, by its `mailboxTag`. */
  guestSavesOf: (familyId: string, mailboxTag: string): string =>
    `guest-saves:${familyId}:${mailboxTag}`,
  /** The operator's alert that guest email is failing, one for each reason. */
  guestMailAlert: (reason: string): string => `${GUEST_MAIL_ALERT_PREFIX}${reason}`,
} as const;

/** The UTC day `owner_notice_budget` counts `at` in. */
export const noticeBudgetDay = (at: Temporal.Instant): string => utcDay(at);

/**
 * True for an `owner_notice_budget` row that is an operator's alert not delivered
 * yet: `sent` is 0, or below it while a sender has it in hand
 * (`lib/guest-mail-alert.ts`).
 */
export const isUndeliveredAlert: SQL = and(
  gt(ownerNoticeBudget.key, GUEST_MAIL_ALERT_PREFIX),
  lt(ownerNoticeBudget.key, GUEST_MAIL_ALERT_PREFIX.replace(/:$/, ";")),
  lte(ownerNoticeBudget.sent, 0),
)!;

const ALERT_LIFE = { hours: 72 };

/**
 * Delete the counts of days before `now`'s. An operator's alert not delivered yet
 * stays 3 days more, for the hourly run to send.
 */
export const dropPastCountsStatement = (db: Db, now: Temporal.Instant): BatchItem<"sqlite"> =>
  db
    .delete(ownerNoticeBudget)
    .where(
      and(
        lt(ownerNoticeBudget.day, noticeBudgetDay(now)),
        not(
          and(
            isUndeliveredAlert,
            gte(ownerNoticeBudget.day, noticeBudgetDay(now.subtract(ALERT_LIFE))),
          )!,
        ),
      ),
    );

const mailedByHost = (osnProfileId: SQL): SQL =>
  sql`(${ownerNoticeBudget.key} > ${GUEST_MAIL_BY_PREFIX} || ${osnProfileId} || ':' and ${ownerNoticeBudget.key} < ${GUEST_MAIL_BY_PREFIX} || ${osnProfileId} || ';')`;

/**
 * True for an `owner_notice_budget` row that names one of `osnProfileIds`: what an
 * erasure deletes. A profile's emails to one mailbox, whichever, are a range on the
 * key, since `;` is the character after `:` and no profile id holds either.
 */
export const countsOnProfileOf = (osnProfileIds: readonly string[]): SQL => {
  const profiles = sql`json_each(${JSON.stringify(osnProfileIds)}) profile`;
  return sql`(${ownerNoticeBudget.key} in (select prefix.value || profile.value from json_each(${JSON.stringify(Object.values(PROFILE_PREFIXES))}) prefix, ${profiles}) or ${ownerNoticeBudget.key} in (select ${ownerNoticeBudget.key} from ${profiles} inner join ${ownerNoticeBudget} on ${mailedByHost(sql`profile.value`)}))`;
};
