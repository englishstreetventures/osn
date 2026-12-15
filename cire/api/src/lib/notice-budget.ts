import { ownerNoticeBudget } from "@cire/db";
import { type SQL, sql } from "drizzle-orm";

const PROFILE_PREFIXES = { actor: "actor:", asks: "asks:" } as const;

/** The `owner_notice_budget` keys: what each day's count of emails is kept against. */
export const noticeBudgetKey = {
  /** Notices about one wedding. */
  wedding: (weddingId: string): string => `wedding:${weddingId}`,
  /** Refund notices about one wedding. */
  refund: (weddingId: string): string => `refund:${weddingId}`,
  /** Payout-account notices about one wedding. */
  retire: (weddingId: string): string => `retire:${weddingId}`,
  /** Owner notices one host caused. */
  actor: (osnProfileId: string): string => `${PROFILE_PREFIXES.actor}${osnProfileId}`,
  /** Confirmation emails one host's sends asked for. */
  asks: (osnProfileId: string): string => `${PROFILE_PREFIXES.asks}${osnProfileId}`,
} as const;

/** The UTC day `owner_notice_budget` counts `at` in. */
export const noticeBudgetDay = (at: Date): string => at.toISOString().slice(0, 10);

/** True for an `owner_notice_budget` row that names one of `osnProfileIds`: what an erasure deletes. */
export const countsOnProfileOf = (osnProfileIds: readonly string[]): SQL =>
  sql`${ownerNoticeBudget.key} in (select prefix.value || profile.value from json_each(${JSON.stringify(Object.values(PROFILE_PREFIXES))}) prefix, json_each(${JSON.stringify(osnProfileIds)}) profile)`;
