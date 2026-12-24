import { ownerNoticeBudget } from "@cire/db";
import type { Temporal } from "@shared/temporal";
import { type SQL, sql } from "drizzle-orm";

import { utcDay } from "./calendar-day";

const PROFILE_PREFIXES = { actor: "actor:", asks: "asks:" } as const;
const ASKS_BY_PREFIX = "asks-by:";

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
  /** Confirmation emails one host profile's sends asked for. */
  asks: (osnProfileId: string): string => `${PROFILE_PREFIXES.asks}${osnProfileId}`,
  /** Confirmation emails sent to one mailbox, for any wedding, by its `mailboxTag`. */
  asksTo: (mailboxTag: string): string => `asks-to:${mailboxTag}`,
  /** Confirmation emails one host profile's sends asked for at one mailbox, by its `mailboxTag`. */
  asksBy: (osnProfileId: string, mailboxTag: string): string =>
    `${ASKS_BY_PREFIX}${osnProfileId}:${mailboxTag}`,
} as const;

/** The UTC day `owner_notice_budget` counts `at` in. */
export const noticeBudgetDay = (at: Temporal.Instant): string => utcDay(at);

const asksByHost = (osnProfileId: SQL): SQL =>
  sql`(${ownerNoticeBudget.key} > ${ASKS_BY_PREFIX} || ${osnProfileId} || ':' and ${ownerNoticeBudget.key} < ${ASKS_BY_PREFIX} || ${osnProfileId} || ';')`;

/**
 * True for an `owner_notice_budget` row that names one of `osnProfileIds`: what an
 * erasure deletes. A profile's asks at one mailbox, whichever, are a range on the
 * key, since `;` is the character after `:` and no profile id holds either.
 */
export const countsOnProfileOf = (osnProfileIds: readonly string[]): SQL => {
  const profiles = sql`json_each(${JSON.stringify(osnProfileIds)}) profile`;
  return sql`(${ownerNoticeBudget.key} in (select prefix.value || profile.value from json_each(${JSON.stringify(Object.values(PROFILE_PREFIXES))}) prefix, ${profiles}) or ${ownerNoticeBudget.key} in (select ${ownerNoticeBudget.key} from ${profiles} inner join ${ownerNoticeBudget} on ${asksByHost(sql`profile.value`)}))`;
};
