import { emailSuppressions, guests } from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import { and, eq, inArray, isNotNull, ne, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Effect } from "effect";

import { bound, type Db, DbService, dbQuery } from "../db";

const SEAT_ONLY_REASON = "guest_removed_own";

/**
 * True for an `email_suppressions` row that suppresses its address for
 * `seat` (a guest id): any wedding-wide row, or a seat-only row `seat` made. A
 * seat-only row whose guest is gone (`guest_id` NULL) binds nobody.
 */
export function bindsSeat(seat: SQL): SQL {
  return sql`(${emailSuppressions.reason} <> ${SEAT_ONLY_REASON} or ${emailSuppressions.guestId} = ${seat})`;
}

const ENCODER = new TextEncoder();

/** The SHA-256 of `text`'s UTF-8 bytes, in lower-case hex. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", ENCODER.encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The SHA-256, in lower-case hex, of `weddingId + ":" + address`, where
 * `address` is the stored (normalised) form. Keyed by the wedding so one
 * person's rows in two weddings do not share a value without a candidate
 * address to test. Not a secret: anyone holding a candidate address can test
 * it, so it is pseudonymous personal data — and a DSAR finds a guest's rows by
 * hashing their address the same way. Written to `guests.email_hash` with the
 * address, so reads never hash.
 */
export function hashGuestEmail(weddingId: string, address: string): Promise<string> {
  return sha256Hex(`${weddingId}:${address}`);
}

function suppressHeldStatement(
  db: Db,
  row: { weddingId: string; guestId: string; now: Date },
  reason: SQL,
  only?: SQL,
): BatchItem<"sqlite"> {
  return db
    .insert(emailSuppressions)
    .select(
      db
        .select({
          id: bound(crypto.randomUUID(), emailSuppressions.id),
          weddingId: bound(row.weddingId, emailSuppressions.weddingId),
          emailHash: sql`${guests.emailHash}`.as("email_hash"),
          guestId: sql`${guests.id}`.as("guest_id"),
          reason: reason.as("reason"),
          createdAt: bound(row.now, emailSuppressions.createdAt),
        })
        .from(guests)
        .where(and(eq(guests.id, row.guestId), isNotNull(guests.emailHash), only)),
    )
    .onConflictDoUpdate({
      target: [emailSuppressions.weddingId, emailSuppressions.emailHash, emailSuppressions.guestId],
      set: { reason: sql`excluded.reason`, createdAt: sql`excluded.created_at` },
      setWhere: sql`${emailSuppressions.reason} = ${SEAT_ONLY_REASON} and excluded.reason <> ${SEAT_ONLY_REASON}`,
    });
}

/**
 * Record that `guestId` withdrew the address its row holds now, in the batch
 * that clears it. An address the hosts added becomes the wedding's opt-out
 * (`reason = 'guest_removed'`): the guest's word against the hosts'
 * attestation. An address the guest gave themselves binds this seat alone
 * ({@link SEAT_ONLY_REASON}). Who added it is read from the row's source when
 * the batch runs, which stays `organiser_attested` when the attesting
 * organiser's id has gone. `only`, when given, narrows it to a row that also
 * matches it, as the clearing statement's own guard does.
 */
export function suppressCurrentStatement(
  db: Db,
  row: { weddingId: string; guestId: string; now: Date },
  only?: SQL,
): BatchItem<"sqlite"> {
  return suppressHeldStatement(
    db,
    row,
    sql`case when ${guests.emailSource} = ${"organiser_attested"} then ${"guest_removed"} else ${SEAT_ONLY_REASON} end`,
    only,
  );
}

/**
 * Record that `guestId` corrected away the address its row holds now, in the
 * batch that replaces it, when the hosts added that address and it is not the
 * one replacing it (`reason = 'guest_corrected'`): the guest has said it is
 * wrong, so a later sheet or revert that puts it back is warned about or
 * skipped like a removal. A guest replacing their own address records nothing.
 */
export function suppressReplacedStatement(
  db: Db,
  row: { weddingId: string; guestId: string; replacementHash: string; now: Date },
): BatchItem<"sqlite"> {
  return suppressHeldStatement(
    db,
    row,
    sql`${"guest_corrected"}`,
    and(eq(guests.emailSource, "organiser_attested"), ne(guests.emailHash, row.replacementHash)),
  );
}

/** Clear the opt-out `guestId` itself made for this address, and no other. */
export function unsuppressOwnStatement(
  db: Db,
  row: { weddingId: string; emailHash: string; guestId: string },
): BatchItem<"sqlite"> {
  return db
    .delete(emailSuppressions)
    .where(
      and(
        eq(emailSuppressions.weddingId, row.weddingId),
        eq(emailSuppressions.emailHash, row.emailHash),
        eq(emailSuppressions.guestId, row.guestId),
      ),
    );
}

/**
 * Whether `guestId` itself holds an opt-out for this address. One read of at
 * most one row.
 */
export function holdsOwnOptOut(row: {
  weddingId: string;
  emailHash: string;
  guestId: string;
}): Effect.Effect<boolean, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({ one: sql<number>`1`.mapWith(Number) })
        .from(emailSuppressions)
        .where(
          and(
            eq(emailSuppressions.weddingId, row.weddingId),
            eq(emailSuppressions.emailHash, row.emailHash),
            eq(emailSuppressions.guestId, row.guestId),
          ),
        )
        .limit(1)
        .all(),
    );
    return rows.length > 0;
  }).pipe(Effect.withSpan("cire.suppression.read"));
}

/** The suppression list's answer for some addresses, seat by seat. */
interface Suppressions {
  /**
   * Whether the address hashed `hash` is suppressed for `guestId`'s seat: a
   * wedding-wide row for it, or that seat's own seat-only row.
   */
  readonly has: (hash: string, guestId: string) => boolean;
}

const NOTHING_SUPPRESSED: Suppressions = { has: () => false };

/**
 * The suppression list for `hashes`. One read, bounded by the hashes asked
 * about (they ride as one bound parameter) and the seats that withdrew each,
 * none for an empty list.
 */
export function suppressedAmong(
  weddingId: string,
  hashes: readonly string[],
): Effect.Effect<Suppressions, never, DbService> {
  return Effect.gen(function* () {
    if (hashes.length === 0) return NOTHING_SUPPRESSED;
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({
          hash: emailSuppressions.emailHash,
          guestId: emailSuppressions.guestId,
          reason: emailSuppressions.reason,
        })
        .from(emailSuppressions)
        .where(
          and(
            eq(emailSuppressions.weddingId, weddingId),
            inArray(emailSuppressions.emailHash, jsonEachIn([...new Set(hashes)])),
          ),
        )
        .all(),
    );
    const wedding = new Set<string>();
    const seats = new Map<string, Set<string | null>>();
    for (const r of rows) {
      if (r.reason !== SEAT_ONLY_REASON) {
        wedding.add(r.hash);
      } else {
        seats.set(r.hash, (seats.get(r.hash) ?? new Set()).add(r.guestId));
      }
    }
    const answer: Suppressions = {
      has: (hash, guestId) => wedding.has(hash) || (seats.get(hash)?.has(guestId) ?? false),
    };
    return answer;
  }).pipe(Effect.withSpan("cire.suppression.read"));
}
