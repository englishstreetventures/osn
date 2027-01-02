import type { SendEmail } from "@cloudflare/workers-types";
import { jsonEachIn, type Db } from "@shared/db-utils";
import { renderTemplate, type RenderedEmail } from "@shared/email";
import { epochMilliseconds } from "@shared/temporal/now";
import { sql, type SQL } from "drizzle-orm";
import { Effect, Option } from "effect";

import type { EmailKind, EmailState, Product, Sender } from "./contract";
import { HOUR_MS, hourStartOf, MINUTE_MS, noonOf } from "./day";
import type { Env } from "./env";
import { LIMIT_WORDS, limitOfKey } from "./limits";
import { metricEmail, type EmailOutcome } from "./metrics";
import { batch, query, type StorageFailed } from "./storage";

const ROUND = 5;
const MOST_ROUNDS = 8;
const LAST_START_MS = 20_000;
const SEND_MS = 5_000;
const LOST_MS = 5 * MINUTE_MS;
const GIVE_UP_MS = 72 * HOUR_MS;
const MOST_UNSURE = 2;
const MOST_WAIT_HOURS = 4;

const isDue = (at: number): SQL => sql`COALESCE(send_after, 0) <= ${at}`;

const isLost = (at: number): SQL => sql`(state = 'sending' AND claimed_at < ${at - LOST_MS})`;

const canClaim = (at: number): SQL =>
  sql`((state = 'pending' AND ${isDue(at)}) OR (${isLost(at)} AND unsure < ${MOST_UNSURE - 1}))`;

// WARNING: find the owner's rows by key, a week of them at most; by state it reads every answer that was sent.
const OWNER_TICKETS = sql`key GLOB 'owner_tickets:*'`;

const claimedThisHour = (at: number): SQL =>
  sql`(state <> 'pending' AND claimed_at >= ${hourStartOf(at)})`;

const AN_HOUR = sql.raw(String(HOUR_MS));

// WARNING: take the hour from the newest claim, never from `at` alone; an email of a later hour may have gone since `at` was read.
/** The email that tells the owner tickets wait: this hour's, or that of the hour after the newest one that has begun to go. It is written only when `message` was. */
export const ownerTicketsEmail = (message: string, at: number): SQL => {
  const thisHour = hourStartOf(at);
  const newest = sql`(SELECT max(claimed_at) FROM outbox WHERE ${OWNER_TICKETS} AND state <> 'pending')`;
  return sql`INSERT INTO outbox (key, kind, state, send_after, created_at)
    SELECT 'owner_tickets:' || strftime('%Y-%m-%dT%H', h.start / 1000, 'unixepoch'), 'owner_tickets', 'pending',
      CASE WHEN h.start > ${thisHour} THEN h.start END, ${at}
    FROM (SELECT max(CAST(${thisHour} AS INTEGER), COALESCE((${newest} / ${AN_HOUR} + 1) * ${AN_HOUR}, 0)) AS start) h
    WHERE EXISTS (SELECT 1 FROM messages WHERE id = ${message})
    ON CONFLICT (key) DO NOTHING`;
};

/** The emails for those of `messages`, support's answers, that were written to a ticket with an address. */
export const answerEmails = (messages: readonly string[], at: number): SQL =>
  sql`INSERT INTO outbox (key, kind, message_id, state, created_at)
    SELECT 'answer:' || m.id, 'answer', m.id, 'pending', ${at}
    FROM messages m JOIN tickets t ON t.id = m.ticket_id
    WHERE m.id IN ${jsonEachIn([...messages])} AND t.reply_to IS NOT NULL`;

/** Whether an email `o` that was given up may have arrived all the same: one of its sends ended unseen. */
export const MAY_HAVE_ARRIVED = sql`COALESCE(o.state = 'failed' AND (o.unsure > 0 OR o.last_code = 'LOST'), 0)`;

/** Gives up what was made 72 hours ago and waits, or whose claim was lost, and names the kind of each. */
export const giveUpWaiting = (at: number): SQL =>
  sql`UPDATE outbox SET state = 'failed', last_code = CASE state WHEN 'sending' THEN 'LOST' ELSE last_code END
    WHERE created_at <= ${at - GIVE_UP_MS} AND (state = 'pending' OR ${isLost(at)}) RETURNING kind`;

/** Deletes the owner's emails 7 days after they were made. An answer's goes with its ticket. */
export const dropOwnerEmails = (at: number): SQL =>
  sql`DELETE FROM outbox WHERE key GLOB 'owner_*' AND kind IN ('owner_tickets', 'owner_limit')
    AND created_at < ${at - 7 * 24 * HOUR_MS}`;

/** Logs and counts emails that no one will send again. Call it with the rows a statement has marked so, and no others. */
export const reportGivenUp = (
  kinds: readonly { readonly kind: EmailKind }[],
  code: string,
): Effect.Effect<void> =>
  Effect.forEach(
    kinds,
    ({ kind }) =>
      Effect.logError("musubi_support: an email was given up").pipe(
        Effect.annotateLogs({ kind, code }),
        Effect.tap(() => Effect.sync(() => metricEmail(kind, "given_up"))),
      ),
    { discard: true },
  );

interface Mail {
  readonly binding: SendEmail;
  readonly env: string;
  readonly inbox: string;
  readonly from: Readonly<Record<Product, string>>;
  readonly links: Readonly<Record<Sender, string | null>>;
  readonly operator: string | null;
}

const mailOf = ({
  EMAIL,
  OSN_ENV,
  SUPPORT_INBOX_ORIGIN,
  SUPPORT_FROM_CIRE,
  SUPPORT_FROM_MUSUBI,
  SUPPORT_HOST_HELP_URL,
  SUPPORT_VENDOR_HELP_URL,
  SUPPORT_ACCOUNT_HELP_URL,
  SUPPORT_OPERATOR_EMAIL,
}: Env): Mail | null =>
  EMAIL &&
  OSN_ENV &&
  SUPPORT_INBOX_ORIGIN &&
  SUPPORT_FROM_CIRE &&
  SUPPORT_FROM_MUSUBI &&
  SUPPORT_HOST_HELP_URL &&
  SUPPORT_VENDOR_HELP_URL &&
  SUPPORT_ACCOUNT_HELP_URL
    ? {
        binding: EMAIL,
        env: OSN_ENV,
        inbox: SUPPORT_INBOX_ORIGIN,
        from: { cire: SUPPORT_FROM_CIRE, musubi: SUPPORT_FROM_MUSUBI },
        links: {
          host: SUPPORT_HOST_HELP_URL,
          vendor: SUPPORT_VENDOR_HELP_URL,
          account: SUPPORT_ACCOUNT_HELP_URL,
          guest: null,
          signed_out: null,
        },
        operator: SUPPORT_OPERATOR_EMAIL?.trim() || null,
      }
    : null;

const PRODUCT_NAMES = { cire: "Cire", musubi: "Musubi" } as const satisfies Readonly<
  Record<Product, string>
>;

type Claimed = {
  readonly key: string;
  readonly kind: EmailKind;
  readonly tries: number;
  readonly unsure: number;
  readonly claimed_at: number;
  readonly created_at: number;
};

type AnswerRow = {
  readonly key: string;
  readonly body: string;
  readonly reference: string;
  readonly product: Product;
  readonly sender: Sender;
  readonly reply_to: string;
  readonly created_at: number;
};

// WARNING: keep a lost claim made in this hour while a ticket waits; its email may have gone, and the row is what holds the hour.
const putInOrder = (db: Db, { operator }: Mail): Effect.Effect<void, StorageFailed> =>
  Effect.gen(function* () {
    const at = epochMilliseconds();
    const lost = sql`UPDATE outbox SET state = 'failed', last_code = 'LOST'
      WHERE ${isLost(at)} AND unsure >= ${MOST_UNSURE - 1} RETURNING kind`;
    const waiting = sql`${OWNER_TICKETS} AND ${canClaim(at)}`;
    const backlog = sql`DELETE FROM outbox WHERE ${waiting}
      AND ((key <> (SELECT key FROM outbox WHERE ${waiting} ORDER BY created_at DESC, key DESC LIMIT 1)
          AND NOT ${claimedThisHour(at)})
        OR NOT EXISTS (SELECT 1 FROM tickets WHERE status = 'new'))`;
    const [given] = yield* batch<[{ readonly kind: EmailKind }, never]>(
      db,
      operator === null ? [lost] : [lost, backlog],
    );
    yield* reportGivenUp(given, "LOST");
  });

// WARNING: keep this in the claim itself; two runs at once would each find the hour free.
const hasTheHour = (at: number): SQL =>
  sql`(e.kind <> 'owner_tickets' OR NOT EXISTS (SELECT 1 FROM outbox WHERE ${OWNER_TICKETS} AND key <> e.key
    AND (${claimedThisHour(at)} OR (${canClaim(at)} AND (created_at, key) > (e.created_at, e.key)))))`;

// WARNING: stamp a claim no earlier than its row was made; the row's name is an hour, and its claim must use up that one.
const claim = (
  db: Db,
  { operator }: Mail,
  at: number,
): Effect.Effect<readonly Claimed[], StorageFailed> =>
  query<Claimed>(
    db,
    sql`UPDATE outbox SET state = 'sending', tries = tries + 1, unsure = unsure + (state = 'sending'), claimed_at = max(${at}, created_at)
      WHERE key IN (
        SELECT key FROM outbox e
        WHERE ${canClaim(at)} AND (kind = 'answer' OR ${operator === null ? 0 : 1} = 1) AND ${hasTheHour(at)}
        ORDER BY kind <> 'answer', COALESCE(send_after, created_at), key LIMIT ${ROUND})
      RETURNING key, kind, tries, unsure, claimed_at, created_at`,
  );

const answersOf = (
  db: Db,
  claimed: readonly Claimed[],
): Effect.Effect<readonly AnswerRow[], StorageFailed> => {
  const keys = claimed.filter(({ kind }) => kind === "answer").map(({ key }) => key);
  return keys.length === 0
    ? Effect.succeed([])
    : query<AnswerRow>(
        db,
        sql`SELECT o.key, m.body, t.reference, t.product, t.sender, t.reply_to, t.created_at
          FROM outbox o JOIN messages m ON m.id = o.message_id JOIN tickets t ON t.id = m.ticket_id
          WHERE o.key IN ${jsonEachIn(keys)}`,
      );
};

interface Letter {
  readonly product: Product;
  readonly to: string;
  readonly content: RenderedEmail;
}

const answerLetter = ({ links }: Mail, row: AnswerRow): Letter => {
  const productName = PRODUCT_NAMES[row.product];
  const url = links[row.sender];
  return {
    product: row.product,
    to: row.reply_to,
    content:
      url === null
        ? renderTemplate("support-answer", {
            productName,
            reference: row.reference,
            askedAt: Math.floor(row.created_at / 1000),
            answer: row.body,
          })
        : renderTemplate("support-answer-waiting", { productName, url }),
  };
};

const ownerLetter = ({ env, inbox, operator }: Mail, key: string): Letter | null => {
  if (operator === null) return null;
  const limit = limitOfKey(key);
  if (limit === null) {
    const content = renderTemplate("support-owner-tickets", { env, inboxUrl: inbox });
    return { product: "musubi", to: operator, content };
  }
  const { kind, day } = limit;
  const { name, advice } = LIMIT_WORDS[kind];
  const content = renderTemplate("support-owner-limit", {
    env,
    limitName: name,
    day: noonOf(day),
    advice,
    inboxUrl: `${inbox}/limits/${kind}/${day}`,
  });
  return { product: "musubi", to: operator, content };
};

const KEPT_CODE = /^[A-Z_]{1,64}$/;

// WARNING: keep the code alone, and only in this shape; the mail service's message can quote the address.
const codeOf = (error: unknown): string => {
  const code =
    typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  return typeof code === "string" && KEPT_CODE.test(code) ? code : "UNKNOWN";
};

type End = "sent" | "timed_out" | { readonly code: string };

const deliver = ({ binding, from }: Mail, { product, to, content }: Letter): Effect.Effect<End> => {
  const email = from[product];
  return Effect.tryPromise({
    try: async () => {
      await binding.send({
        from: { name: `${PRODUCT_NAMES[product]} support`, email },
        to,
        replyTo: email,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });
    },
    catch: (error) => ({ code: codeOf(error) }),
  }).pipe(
    Effect.as("sent" as const),
    Effect.timeoutOption(SEND_MS),
    Effect.map((ended): End => Option.getOrElse(ended, () => "timed_out" as const)),
    Effect.catch((failed) => Effect.succeed(failed)),
  );
};

interface Settled {
  readonly key: string;
  readonly claimedAt: number;
  readonly state: EmailState;
  readonly unsure: number;
  readonly sendAfter: number | null;
  readonly code: string | null;
}

const settledAs = (claimed: Claimed, end: End, at: number): Settled => {
  const { key, claimed_at: claimedAt } = claimed;
  if (end === "sent") {
    return { key, claimedAt, state: "sent", unsure: claimed.unsure, sendAfter: null, code: null };
  }
  const unsure = claimed.unsure + (end === "timed_out" ? 1 : 0);
  const isOver = unsure >= MOST_UNSURE || at >= claimed.created_at + GIVE_UP_MS;
  return {
    key,
    claimedAt,
    state: isOver ? "failed" : "pending",
    unsure,
    sendAfter: at + Math.min(2 ** (claimed.tries - 1), MOST_WAIT_HOURS) * HOUR_MS,
    code: end === "timed_out" ? "TIMEOUT" : end.code,
  };
};

const outcomeOf = (end: End): EmailOutcome => (typeof end === "string" ? end : "failed");

const sendOne = (mail: Mail, claimed: Claimed, letter: Letter): Effect.Effect<Settled> =>
  Effect.gen(function* () {
    const end = yield* deliver(mail, letter);
    const settled = settledAs(claimed, end, epochMilliseconds());
    metricEmail(claimed.kind, outcomeOf(end));
    if (end !== "sent") {
      yield* Effect.logError("musubi_support: a send failed").pipe(
        Effect.annotateLogs({ kind: claimed.kind, code: settled.code }),
      );
    }
    return settled;
  });

type SettledRow = {
  readonly kind: EmailKind;
  readonly state: EmailState;
  readonly last_code: string | null;
};

// WARNING: match this claim's claimed_at; a send that ends after its claim was lost must not settle the one that took over.
const settle = (db: Db, settled: readonly Settled[]): Effect.Effect<void, StorageFailed> =>
  query<SettledRow>(
    db,
    sql`UPDATE outbox SET state = s.state, unsure = s.unsure, send_after = s.send_after, last_code = s.code
      FROM (SELECT json_extract(value, '$.key') AS key, json_extract(value, '$.claimedAt') AS claimed_at,
          json_extract(value, '$.state') AS state, json_extract(value, '$.unsure') AS unsure,
          json_extract(value, '$.sendAfter') AS send_after, json_extract(value, '$.code') AS code
        FROM json_each(${JSON.stringify(settled)})) s
      WHERE outbox.key = s.key AND outbox.state = 'sending' AND outbox.claimed_at = s.claimed_at
      RETURNING kind, state, last_code`,
  ).pipe(
    Effect.flatMap((rows) =>
      Effect.forEach(
        rows.filter(({ state }) => state === "failed"),
        (row) => reportGivenUp([row], row.last_code ?? "UNKNOWN"),
        { discard: true },
      ),
    ),
  );

const sendRound = (db: Db, mail: Mail): Effect.Effect<number, StorageFailed> =>
  Effect.gen(function* () {
    const claimed = yield* claim(db, mail, epochMilliseconds());
    if (claimed.length === 0) return 0;
    const answers = new Map((yield* answersOf(db, claimed)).map((row) => [row.key, row]));
    const letters = claimed.flatMap((row) => {
      const answer = answers.get(row.key);
      const letter =
        answer === undefined
          ? row.kind === "answer"
            ? null
            : ownerLetter(mail, row.key)
          : answerLetter(mail, answer);
      return letter === null ? [] : [{ row, letter }];
    });
    const settled = yield* Effect.forEach(
      letters,
      ({ row, letter }) => sendOne(mail, row, letter),
      { concurrency: ROUND },
    );
    if (settled.length > 0) yield* settle(db, settled);
    return claimed.length;
  });

/**
 * Sends what waits in the outbox: rounds of 5 side by side, 8 at most and none
 * begun after 20 seconds, so 40 emails and 26 statements. Every failure puts
 * its row off for an hour or more, so no run takes one twice. With a setting or
 * the mail binding missing, it claims nothing.
 */
export const sendWaiting = (env: Env, db: Db): Effect.Effect<void, StorageFailed> =>
  Effect.gen(function* () {
    const mail = mailOf(env);
    if (mail === null) {
      return yield* Effect.logError("musubi_support: the settings for sending email are missing");
    }
    yield* putInOrder(db, mail);
    const began = epochMilliseconds();
    for (let round = 0; round < MOST_ROUNDS; round += 1) {
      if (epochMilliseconds() - began >= LAST_START_MS) return;
      if ((yield* sendRound(db, mail)) < ROUND) return;
    }
  });
