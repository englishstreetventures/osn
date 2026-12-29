import { commitBatchResults, jsonEachIn } from "@shared/db-utils";
import { chatMembers, chats, messages, zapAccountPurges } from "@zap/db/schema";
import { Db } from "@zap/db/service";
import { and, count, eq, inArray, isNotNull, notExists, notInArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { metricAccountErased } from "../metrics";

/** The sender a message keeps once its author's account is erased; never a profile id. */
export const DELETED_SENDER = "deleted";

export class ZapErasureDbError extends Data.TaggedError("ZapErasureDbError")<{
  readonly cause: unknown;
}> {}

/** One thing Zap keeps after the account is gone, in the contract's field names. */
export interface KeptItem {
  readonly what: string;
  readonly erasedOn: number | null;
  readonly requestUrl: string | null;
}

/** What an erasure answers osn-api. */
export interface ZapErasureResult {
  readonly alreadyProcessed: boolean;
  readonly kept: ReadonlyArray<KeptItem>;
}

const keptItems = (keptMessages: number): ReadonlyArray<KeptItem> =>
  keptMessages > 0
    ? [
        {
          what: "Encrypted messages you sent in chats that still have other members, without your name",
          erasedOn: null,
          requestUrl: null,
        },
      ]
    : [];

const otherMember = alias(chatMembers, "other_member");

const ledgerOf = (accountId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const [row] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ keptMessages: zapAccountPurges.keptMessages })
          .from(zapAccountPurges)
          .where(eq(zapAccountPurges.accountId, accountId))
          .limit(1),
      catch: (cause) => new ZapErasureDbError({ cause }),
    });
    return row?.keptMessages ?? null;
  });

/**
 * Erases `profileIds`' Zap data for the account `accountId`. A repeat for the
 * same account, or a second call that overlaps the first, writes nothing more
 * and answers `alreadyProcessed: true` with what the first one kept: the call
 * whose batch wrote the account's ledger row is the one that erased it.
 */
export const purgeAccount = (
  accountId: string,
  profileIds: ReadonlyArray<string>,
): Effect.Effect<ZapErasureResult, ZapErasureDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const profiles = jsonEachIn(profileIds);

    const [state] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            keptMessages: sql<
              number | null
            >`(SELECT ${zapAccountPurges.keptMessages} FROM ${zapAccountPurges} WHERE ${eq(zapAccountPurges.accountId, accountId)})`.mapWith(
              Number,
            ),
            chatIds: sql<string>`(SELECT json_group_array(DISTINCT ${chatMembers.chatId}) FROM ${chatMembers} WHERE ${inArray(chatMembers.profileId, profiles)})`,
          })
          .from(sql`(SELECT 1)`),
      catch: (cause) => new ZapErasureDbError({ cause }),
    });
    if (state?.keptMessages !== null && state?.keptMessages !== undefined) {
      metricAccountErased("repeat");
      return { alreadyProcessed: true, kept: keptItems(state.keptMessages) };
    }
    const chatIds = JSON.parse(state?.chatIds ?? "[]") as string[];

    const noOtherMember = (chatId: typeof messages.chatId | typeof chats.id) =>
      notExists(
        db
          .select({ one: sql`1` })
          .from(otherMember)
          .where(and(eq(otherMember.chatId, chatId), notInArray(otherMember.profileId, profiles))),
      );

    const removals: BatchItem<"sqlite">[] = [
      ...(chatIds.length > 0
        ? [
            db
              .delete(messages)
              .where(
                and(inArray(messages.chatId, jsonEachIn(chatIds)), noOtherMember(messages.chatId)),
              ),
          ]
        : []),
      db.delete(chatMembers).where(inArray(chatMembers.profileId, profiles)),
      ...(chatIds.length > 0
        ? [
            db.delete(chats).where(
              and(
                inArray(chats.id, jsonEachIn(chatIds)),
                notExists(
                  db
                    .select({ one: sql`1` })
                    .from(chatMembers)
                    .where(eq(chatMembers.chatId, chats.id)),
                ),
              ),
            ),
          ]
        : []),
    ];

    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          ...removals,
          db
            .insert(zapAccountPurges)
            .select(
              db
                .select({
                  accountId: sql<string>`${accountId}`.as("account_id"),
                  processedAt: sql<number>`${Math.floor(Date.now() / 1_000)}`
                    .mapWith(Number)
                    .as("processed_at"),
                  keptMessages: count().as("kept_messages"),
                })
                .from(messages)
                .where(
                  and(inArray(messages.senderProfileId, profiles), isNotNull(messages.ciphertext)),
                ),
            )
            .onConflictDoNothing({ target: zapAccountPurges.accountId })
            .returning({ keptMessages: zapAccountPurges.keptMessages }),
          db
            .update(messages)
            .set({ senderProfileId: DELETED_SENDER, body: null, clientKey: null })
            .where(inArray(messages.senderProfileId, profiles)),
          db
            .update(chats)
            .set({ createdByProfileId: DELETED_SENDER })
            .where(inArray(chats.createdByProfileId, profiles)),
        ]),
      catch: (cause) => new ZapErasureDbError({ cause }),
    }).pipe(Effect.tapError(() => Effect.sync(() => metricAccountErased("error"))));

    const [recorded] = results[removals.length] as ReadonlyArray<{ keptMessages: number }>;
    if (!recorded) {
      metricAccountErased("repeat");
      const keptMessages = yield* ledgerOf(accountId);
      return { alreadyProcessed: true, kept: keptItems(keptMessages ?? 0) };
    }
    metricAccountErased("ok");
    return { alreadyProcessed: false, kept: keptItems(recorded.keptMessages) };
  }).pipe(Effect.withSpan("zap.account_erasure.purge"));
