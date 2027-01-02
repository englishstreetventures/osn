import type { Db } from "@shared/db-utils";
import { epochMilliseconds } from "@shared/temporal/now";
import { sql, type SQL } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { decoding, refused, whileOn, WholeNumber, type Written } from "./answer";
import {
  RAISED_LIMITS,
  type Done,
  type EpochMilliseconds,
  type LimitAnswer,
  type LimitKind,
  type RaiseLimitInput,
  type Refused,
  type UtcDay,
} from "./contract";
import { Day, DAY_MS, dayOf, dayStartOf, isNear } from "./day";
import type { Env } from "./env";
import { batch, query, type StorageFailed } from "./storage";

/** What the owner is told of a limit: what ran out, and what to do. */
export interface LimitWords {
  readonly name: string;
  readonly advice: string;
}

/** The owner's words for each limit, in the inbox and in the email. */
export const LIMIT_WORDS = {
  cire_mail: {
    name: "Cire's emails for the day",
    advice: "Cire's emails for the day are used up. Buy Resend Pro, then raise the cap.",
  },
  cire_free_ai: {
    name: "shared AI for free weddings",
    advice: "Free weddings used today's shared AI. Raise the daily amount if you want more.",
  },
  signed_out_tickets: {
    name: "signed-out tickets for the day",
    advice:
      "200 signed-out tickets arrived today. The form is closed until 00:00 UTC, or until you delete some.",
  },
} as const satisfies Readonly<Record<LimitKind, LimitWords>>;

const SIGNED_OUT_CAP = 200;

/** Whether the UTC day that holds `at` takes another ticket from someone signed out: it takes 200. */
export const underSignedOut = (at: EpochMilliseconds): SQL =>
  sql`(SELECT count(*) FROM tickets WHERE sender IN ('guest', 'signed_out')
    AND created_at >= ${dayStartOf(at)} AND created_at < ${dayStartOf(at) + DAY_MS}) < ${SIGNED_OUT_CAP}`;

/** Reads whether the UTC day that holds `at` takes another ticket from someone signed out. */
export const hasSignedOutRoom = (
  db: Db,
  at: EpochMilliseconds,
): Effect.Effect<boolean, StorageFailed> =>
  query<{ readonly room: number }>(db, sql`SELECT ${underSignedOut(at)} AS room`).pipe(
    Effect.map(([row]) => row?.room === 1),
  );

const MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");

const codeOf = (day: UtcDay): string => {
  const [, month, date] = day.split("-");
  return `MAIL-${date}${MONTHS[Number(month) - 1]}`;
};

const ownerLimitKey = (kind: LimitKind, day: UtcDay): string => `owner_limit:${kind}:${day}:`;

const isKind = (kind: string | undefined): kind is LimitKind =>
  kind !== undefined && Object.hasOwn(LIMIT_WORDS, kind);

/** The limit an `owner_limit` email is about, from the key of its row. */
export const limitOfKey = (
  key: string,
): { readonly kind: LimitKind; readonly day: UtcDay } | null => {
  const [, kind, day] = key.split(":");
  return isKind(kind) && day !== undefined && Schema.is(Day)(day) ? { kind, day } : null;
};

interface Raise {
  readonly kind: LimitKind;
  readonly day: UtcDay;
  readonly cap: number;
  readonly at: EpochMilliseconds;
  readonly again: SQL;
  readonly moves: SQL;
  readonly stillReached: SQL;
}

const raise = (
  db: Db,
  { kind, day, cap, at, again, moves, stillReached }: Raise,
): Effect.Effect<boolean, StorageFailed> =>
  Effect.suspend(() => {
    const held = sql`FROM limits WHERE kind = ${kind} AND day = ${day}`;
    return batch<[{ readonly key: string }, never]>(db, [
      sql`INSERT INTO outbox (key, kind, state, created_at)
        SELECT ${ownerLimitKey(kind, day)} || CAST(max(${at}, COALESCE((SELECT raised_at + 1 ${held}), 0)) AS INTEGER),
          'owner_limit', 'pending', ${at}
        WHERE ${stillReached} AND NOT EXISTS (SELECT 1 ${held} AND NOT (${again}))
        ON CONFLICT (key) DO NOTHING
        RETURNING key`,
      sql`INSERT INTO limits (kind, day, cap, raised_at) SELECT ${kind}, ${day}, ${cap}, ${at} WHERE ${stillReached}
        ON CONFLICT (kind, day) DO UPDATE
          SET cap = excluded.cap, raised_at = max(excluded.raised_at, limits.raised_at + 1), cleared_at = NULL
          WHERE ${moves}`,
    ]).pipe(Effect.map(([emails]) => emails.length > 0));
  });

const RaiseInput = Schema.Struct({
  kind: Schema.Literals(RAISED_LIMITS),
  day: Day,
  cap: WholeNumber,
}) satisfies Schema.Codec<RaiseLimitInput>;

/** Tells the owner a limit was reached, once for each cap that is higher than the last. */
export const raiseLimit = (
  db: Db,
  input: unknown,
): Effect.Effect<Written<Done> | Refused, StorageFailed> =>
  decoding(
    RaiseInput,
    input,
    ({ kind, day, cap }): Effect.Effect<Written<Done> | Refused, StorageFailed> => {
      const at = epochMilliseconds();
      const again = sql`limits.cap < ${cap}`;
      return isNear(day, at)
        ? raise(db, {
            kind,
            day,
            cap,
            at,
            again,
            moves: again,
            stillReached: sql`true`,
          }).pipe(Effect.map((mails) => ({ answer: { ok: true }, mails })))
        : Effect.succeed(refused("bad_request"));
    },
  );

/** What a send from someone signed out came to: a new ticket, a refusal for a full day, or the ticket an earlier send opened. */
export type SignedOutSend = "arrival" | "refusal" | "repeat";

const IS_CLEARED = sql`limits.cleared_at IS NOT NULL`;
const NEVER = sql`false`;

const ON_SEND = {
  arrival: { again: IS_CLEARED, moves: sql`true` },
  refusal: { again: IS_CLEARED, moves: IS_CLEARED },
  repeat: { again: NEVER, moves: NEVER },
} as const satisfies Readonly<Record<SignedOutSend, Pick<Raise, "again" | "moves">>>;

/**
 * Tells the owner that the day which holds `at` takes no more signed-out
 * tickets, and answers whether it left them an email. It does nothing while the
 * day has room. An alert they have cleared is raised again by an arrival or a
 * refusal, never by a repeat. One that is open sends no second email, and an
 * arrival alone moves its time on: the day has filled again since they saw it.
 */
export const raiseSignedOut = (
  db: Db,
  at: EpochMilliseconds,
  send: SignedOutSend,
): Effect.Effect<boolean, StorageFailed> =>
  raise(db, {
    kind: "signed_out_tickets",
    day: dayOf(at),
    cap: SIGNED_OUT_CAP,
    at,
    ...ON_SEND[send],
    stillReached: sql`NOT (${underSignedOut(at)})`,
  });

/** The code a customer can cite on a day Cire's emails ran out. */
export const limit = (
  env: Env,
  db: Db,
  input: unknown,
): Effect.Effect<LimitAnswer, StorageFailed> =>
  whileOn(
    env,
    decoding(Schema.Struct({ day: Day }), input, ({ day }) =>
      query(
        db,
        sql`SELECT 1 AS held FROM limits WHERE kind = 'cire_mail' AND day = ${day} AND cleared_at IS NULL`,
      ).pipe(
        Effect.map((rows) => ({ ok: true, code: rows.length > 0 ? codeOf(day) : null }) as const),
      ),
    ),
  );
