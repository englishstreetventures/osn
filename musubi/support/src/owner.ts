import { jsonEachIn, type Db } from "@shared/db-utils";
import { epochMilliseconds } from "@shared/temporal/now";
import { sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

import type {
  Author,
  CitedLimit,
  EmailState,
  EpochMilliseconds,
  LimitKind,
  Product,
  Reason,
  Sender,
  SubjectKind,
  TicketStatus,
  UtcDay,
} from "./contract";
import { answerEmails, MAY_HAVE_ARRIVED } from "./outbox";
import { batch, byTicket, query, type StorageFailed } from "./storage";

const WAITING_A_PAGE = 50;
const FOUND = 50;
/** How many code points of a ticket's newest message the list draws. */
export const PREVIEW = 200;

/** How many of a limit's tickets one answer reaches. */
export const GROUP = 40;

/** What an owner's write came to. `stale` changed nothing: something the form does not name has happened since. */
export type Wrote = "ok" | "not_found" | "stale";

/** What an answer to one ticket came to. `mails` is whether the answer is there, added by this call or by an earlier one with the same key: its email may still wait. */
export interface Answered {
  readonly wrote: Wrote;
  readonly mails: boolean;
}

/** Where a page of the waiting list starts: after the row that has waited since `since`. */
export interface After {
  readonly since: EpochMilliseconds;
  readonly row: string;
}

/** An alert the owner has not cleared. */
export type Alert = {
  readonly kind: LimitKind;
  readonly day: UtcDay;
  /** How many tickets cite it, whatever their status. */
  readonly cited: number;
  /** How many of them wait for an answer. */
  readonly held: number;
};

/** One ticket that waits. */
export type WaitingTicket = {
  readonly id: string;
  readonly reference: string;
  readonly product: Product;
  readonly sender: Sender;
  readonly page: string;
  readonly subject_name: string | null;
  readonly since: EpochMilliseconds;
  /** The start of its newest message, one code point longer than is drawn when there is more. */
  readonly preview: string;
};

/** The tickets that wait and cite one limit, as one row. */
export interface WaitingGroup {
  readonly kind: CitedLimit;
  readonly day: UtcDay;
  readonly held: number;
  readonly since: EpochMilliseconds;
}

export type WaitingRow = { readonly ticket: WaitingTicket } | { readonly group: WaitingGroup };

/** One page of what waits for the owner. The alerts are on the first alone. */
export interface Waiting {
  readonly alerts: readonly Alert[];
  readonly rows: readonly WaitingRow[];
  readonly next: After | null;
}

type ListRow = {
  readonly row: string;
  readonly since: number;
  readonly held: number;
  readonly limit_kind: CitedLimit | null;
  readonly limit_day: string | null;
  readonly id: string | null;
  readonly reference: string;
  readonly product: Product;
  readonly sender: Sender;
  readonly page: string;
  readonly subject_name: string | null;
  readonly preview: string | null;
};

const NEWEST = sql`(SELECT m.id FROM messages m WHERE m.ticket_id = t.id ORDER BY m.seq DESC LIMIT 1)`;

const waitingRow = (row: ListRow): WaitingRow => {
  const { limit_kind: kind, limit_day: day, held, since } = row;
  if (kind !== null && day !== null) return { group: { kind, day, held, since } };
  const { reference, product, sender, page, subject_name } = row;
  return {
    ticket: {
      id: row.id ?? row.row,
      reference,
      product,
      sender,
      page,
      subject_name,
      since,
      preview: row.preview ?? "",
    },
  };
};

// WARNING: keep the first half's own limit and the second's index; without either a page reads every ticket that waits.
/**
 * What waits for the owner, the longest first, 50 a page. The tickets that cite
 * one limit are one row, and none at all while its alert is on the first page.
 */
export const waiting = (
  db: Db,
  { after }: { readonly after?: After } = {},
): Effect.Effect<Waiting, StorageFailed> => {
  const { since, row } = after ?? { since: 0, row: "" };
  return batch<[Alert, ListRow]>(db, [
    sql`SELECT l.kind, l.day, count(t.id) AS cited, COALESCE(sum(t.status = 'new'), 0) AS held
      FROM limits l LEFT JOIN tickets t ON t.limit_kind = l.kind AND t.limit_day = l.day
      WHERE l.cleared_at IS NULL AND ${after === undefined ? 1 : 0} = 1
      GROUP BY l.kind, l.day ORDER BY l.day DESC, l.kind`,
    sql`SELECT w.*, t.id, t.reference, t.product, t.sender, t.page, t.subject_name,
        (SELECT substr(m.body, 1, ${PREVIEW + 1}) FROM messages m WHERE m.ticket_id = t.id ORDER BY m.seq DESC LIMIT 1) AS preview
      FROM (
        SELECT * FROM (
          SELECT id AS row, waiting_since AS since, 1 AS held, NULL AS limit_kind, NULL AS limit_day
            FROM tickets WHERE status = 'new' AND limit_kind IS NULL AND (waiting_since, id) > (${since}, ${row})
            ORDER BY waiting_since, id LIMIT ${WAITING_A_PAGE + 1})
        UNION ALL
        SELECT limit_kind || ':' || limit_day, min(waiting_since), count(*), limit_kind, limit_day
          FROM tickets c INDEXED BY tickets_waiting_limit_idx WHERE status = 'new' AND limit_kind IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM limits l WHERE l.kind = c.limit_kind AND l.day = c.limit_day AND l.cleared_at IS NULL)
          GROUP BY limit_kind, limit_day
      ) w LEFT JOIN tickets t ON t.id = w.row
      WHERE (w.since, w.row) > (${since}, ${row})
      ORDER BY w.since, w.row LIMIT ${WAITING_A_PAGE + 1}`,
  ]).pipe(
    Effect.map(([alerts, found]) => {
      const rows = found.slice(0, WAITING_A_PAGE);
      const last = rows.at(-1);
      return {
        alerts,
        rows: rows.map(waitingRow),
        next:
          found.length > rows.length && last !== undefined
            ? { since: last.since, row: last.row }
            : null,
      };
    }),
  );
};

/** All of one ticket that its page shows. */
export type OwnTicket = {
  readonly id: string;
  readonly reference: string;
  readonly product: Product;
  readonly sender: Sender;
  readonly reply_to: string | null;
  readonly page: string;
  readonly subject_kind: SubjectKind | null;
  readonly subject_name: string | null;
  readonly reason: Reason | null;
  readonly limit_kind: CitedLimit | null;
  readonly limit_day: string | null;
  readonly status: TicketStatus;
  readonly read_at: number | null;
  readonly created_at: number;
  readonly newest: string;
};

/** One message, with where its email got to when it is an answer that was sent as one. */
export type OwnMessage = {
  readonly id: string;
  readonly author: Author;
  readonly body: string;
  readonly created_at: number;
  readonly email: EmailState | null;
  /** The email was given up after a send whose end nobody saw, so it may be there. */
  readonly may_have_arrived: number;
};

/** One ticket with its messages, oldest first. */
export interface OwnTicketPage {
  readonly ticket: OwnTicket;
  readonly messages: readonly OwnMessage[];
}

/** One ticket and its messages, or null when there is none. */
export const ticketById = (
  db: Db,
  id: string,
): Effect.Effect<OwnTicketPage | null, StorageFailed> =>
  batch<[OwnTicket, OwnMessage]>(db, [
    sql`SELECT t.id, t.reference, t.product, t.sender, t.reply_to, t.page, t.subject_kind, t.subject_name, t.reason,
        t.limit_kind, t.limit_day, t.status, t.read_at, t.created_at, ${NEWEST} AS newest
      FROM tickets t WHERE t.id = ${id}`,
    sql`SELECT m.id, m.author, m.body, m.created_at, o.state AS email, ${MAY_HAVE_ARRIVED} AS may_have_arrived
      FROM messages m LEFT JOIN outbox o ON o.message_id = m.id
      WHERE m.ticket_id = ${id} ORDER BY m.seq`,
  ]).pipe(
    Effect.map(([[ticket], messages]) => (ticket === undefined ? null : { ticket, messages })),
  );

/** An alert, as its page shows it. */
export type AlertRow = {
  readonly cap: number;
  readonly raised_at: number;
  readonly cleared_at: number | null;
  readonly last_answer: string | null;
};

/** One ticket of a group, with what its person has written since support's last answer. */
export interface GroupTicket {
  readonly id: string;
  readonly reference: string;
  readonly sender: Sender;
  readonly subject_name: string | null;
  readonly newest: string;
  readonly messages: readonly { readonly body: string; readonly created_at: number }[];
}

/** A limit and the tickets that cite it and wait, 40 at most of `held`. */
export interface Group {
  readonly alert: AlertRow | null;
  /** How many tickets cite it, whatever their status. */
  readonly cited: number;
  readonly held: number;
  readonly tickets: readonly GroupTicket[];
}

const citing = (kind: LimitKind, day: UtcDay): SQL =>
  sql`t.limit_kind = ${kind} AND t.limit_day = ${day}`;

/** A limit with its tickets that wait, or null when it was never reached and no ticket cites it. */
export const group = (
  db: Db,
  kind: LimitKind,
  day: UtcDay,
): Effect.Effect<Group | null, StorageFailed> => {
  const shown = sql`SELECT t.id FROM tickets t WHERE ${citing(kind, day)} AND t.status = 'new'
    ORDER BY t.waiting_since, t.id LIMIT ${GROUP}`;
  return batch<
    [
      AlertRow,
      { readonly cited: number; readonly held: number },
      Omit<GroupTicket, "messages"> & { readonly waiting_since: number },
      { readonly ticket_id: string; readonly body: string; readonly created_at: number },
    ]
  >(db, [
    sql`SELECT cap, raised_at, cleared_at, last_answer FROM limits WHERE kind = ${kind} AND day = ${day}`,
    sql`SELECT count(*) AS cited, COALESCE(sum(t.status = 'new'), 0) AS held FROM tickets t WHERE ${citing(kind, day)}`,
    sql`SELECT t.id, t.reference, t.sender, t.subject_name, t.waiting_since, ${NEWEST} AS newest
      FROM tickets t WHERE t.id IN (${shown}) ORDER BY t.waiting_since, t.id`,
    sql`SELECT m.ticket_id, m.body, m.created_at FROM messages m
      WHERE m.ticket_id IN (${shown})
        AND m.seq > COALESCE((SELECT max(s.seq) FROM messages s WHERE s.ticket_id = m.ticket_id AND s.author = 'support'), 0)
      ORDER BY m.seq`,
  ]).pipe(
    Effect.map(([[alert], [counted], tickets, messages]) => {
      if (alert === undefined && (counted?.cited ?? 0) === 0) return null;
      const written = byTicket(messages);
      return {
        alert: alert ?? null,
        cited: counted?.cited ?? 0,
        held: counted?.held ?? 0,
        tickets: tickets.map((ticket) => ({ ...ticket, messages: written.get(ticket.id) ?? [] })),
      };
    }),
  );
};

/** One ticket's form: the newest message its page showed. */
export interface Seen {
  readonly ticket: string;
  readonly seenMessage: string;
}

/** An answer to one ticket. A second with the same `sendKey` adds nothing. */
export interface AnswerInput extends Seen {
  readonly sendKey: string;
  readonly text: string;
}

const showed = (seenMessage: string): SQL => sql`${NEWEST} = ${seenMessage}`;

const answeredBy = (ids: readonly string[]): SQL =>
  sql`(SELECT ticket_id FROM messages WHERE id IN ${jsonEachIn([...ids])})`;

const answeredNow = (ids: readonly string[], at: number): SQL =>
  sql`UPDATE tickets SET status = 'answered', read_at = NULL, last_message_at = max(last_message_at, ${at})
    WHERE id IN ${answeredBy(ids)}`;

// WARNING: guard on the newest message by its place in the table, never by its time; one can be stamped before another that was committed first.
/** Answers a ticket, whatever its status, while its newest message is the one the page showed. */
export const answerTicket = (
  db: Db,
  { ticket, seenMessage, sendKey, text }: AnswerInput,
): Effect.Effect<Answered, StorageFailed> =>
  Effect.suspend(() => {
    const at = epochMilliseconds();
    const id = crypto.randomUUID();
    return batch<[never, never, never, { readonly kept: number }]>(db, [
      sql`INSERT INTO messages (id, ticket_id, author, send_key, body, created_at)
        SELECT ${id}, t.id, 'support', ${sendKey}, ${text}, ${at} FROM tickets t
        WHERE t.id = ${ticket} AND ${showed(seenMessage)}
        ON CONFLICT (ticket_id, send_key) DO NOTHING`,
      answeredNow([id], at),
      answerEmails([id], at),
      sql`SELECT EXISTS (SELECT 1 FROM messages WHERE ticket_id = t.id AND author = 'support' AND send_key = ${sendKey}) AS kept
        FROM tickets t WHERE t.id = ${ticket}`,
    ]).pipe(
      Effect.map(([, , , [row]]): Answered => {
        if (row === undefined) return { wrote: "not_found", mails: false };
        return row.kept === 1 ? { wrote: "ok", mails: true } : { wrote: "stale", mails: false };
      }),
    );
  });

/** One answer to a limit's tickets, and which of them the page showed. */
export interface AnswerGroupInput {
  readonly kind: LimitKind;
  readonly day: UtcDay;
  readonly seen: readonly { readonly ticket: string; readonly message: string }[];
  readonly sendKey: string;
  readonly text: string;
}

/**
 * What an answer to a limit's tickets came to. `part` reached some of those it
 * names, and no limit row holds its words. `answered` counts those it reached,
 * now or by an earlier send with the same key, and `mails` is whether there are
 * any: their emails may still wait.
 */
export interface AnsweredGroup {
  readonly wrote: Wrote | "part";
  readonly answered: number;
  readonly mails: boolean;
}

const groupWrote = (
  row: { readonly answered: number; readonly kept: number; readonly cited: number } | undefined,
  named: number,
): AnsweredGroup["wrote"] => {
  if (row === undefined || (row.kept === 0 && row.cited === 0)) return "not_found";
  if (row.answered === 0) return "stale";
  return row.kept === 1 || row.answered === named ? "ok" : "part";
};

// WARNING: keep the CROSS JOIN; with a plain one SQLite reads the whole form again for each ticket that cites the limit.
/**
 * Answers each ticket of `seen` that still waits, still cites the limit and has
 * no message the page did not show. Any other is left as it is, and stays in
 * the list. It is `stale` when that leaves none.
 */
export const answerGroup = (
  db: Db,
  { kind, day, seen, sendKey, text }: AnswerGroupInput,
): Effect.Effect<AnsweredGroup, StorageFailed> =>
  Effect.suspend(() => {
    const at = epochMilliseconds();
    const drawn = seen.map((each) => ({ ...each, id: crypto.randomUUID() }));
    const ids = drawn.map(({ id }) => id);
    const named = [...new Set(seen.map(({ ticket }) => ticket))];
    const added = sql`EXISTS (SELECT 1 FROM messages WHERE id IN ${jsonEachIn(ids)})`;
    return batch<
      [
        never,
        never,
        never,
        never,
        {
          readonly answered: number;
          readonly kept: number;
          readonly cited: number;
        },
      ]
    >(db, [
      sql`INSERT INTO messages (id, ticket_id, author, send_key, body, created_at)
          SELECT json_extract(j.value, '$.id'), t.id, 'support', ${sendKey}, ${text}, ${at}
          FROM json_each(${JSON.stringify(drawn)}) j CROSS JOIN tickets t ON t.id = json_extract(j.value, '$.ticket')
          WHERE t.status = 'new' AND ${citing(kind, day)} AND ${NEWEST} = json_extract(j.value, '$.message')
          ORDER BY j.key
          ON CONFLICT (ticket_id, send_key) DO NOTHING`,
      answeredNow(ids, at),
      answerEmails(ids, at),
      sql`UPDATE limits SET last_answer = ${text} WHERE kind = ${kind} AND day = ${day} AND ${added}`,
      sql`SELECT (SELECT count(*) FROM messages WHERE ticket_id IN ${jsonEachIn(named)}
            AND author = 'support' AND send_key = ${sendKey}) AS answered,
          EXISTS (SELECT 1 FROM limits WHERE kind = ${kind} AND day = ${day}) AS kept,
          EXISTS (SELECT 1 FROM tickets t WHERE ${citing(kind, day)}) AS cited`,
    ]).pipe(
      Effect.map(([, , , , [row]]): AnsweredGroup => {
        const answered = row?.answered ?? 0;
        return { wrote: groupWrote(row, named.length), answered, mails: answered > 0 };
      }),
    );
  });

/** Closes a ticket while its newest message is the one the page showed. Closing it again changes nothing. */
export const closeTicket = (
  db: Db,
  { ticket, seenMessage }: Seen,
): Effect.Effect<Wrote, StorageFailed> =>
  batch<[never, { readonly current: number }]>(db, [
    sql`UPDATE tickets AS t SET status = 'closed' WHERE t.id = ${ticket} AND t.status <> 'closed' AND ${showed(seenMessage)}`,
    sql`SELECT ${showed(seenMessage)} AS current FROM tickets t WHERE t.id = ${ticket}`,
  ]).pipe(
    Effect.map(([, [row]]) => {
      if (row === undefined) return "not_found";
      return row.current === 1 ? "ok" : "stale";
    }),
  );

/** Deletes a ticket with its messages and emails, while its newest message is the one the page showed. One that is gone already is `ok`. */
export const deleteTicket = (
  db: Db,
  { ticket, seenMessage }: Seen,
): Effect.Effect<Wrote, StorageFailed> =>
  batch<[never, { readonly id: string }]>(db, [
    sql`DELETE FROM tickets AS t WHERE t.id = ${ticket} AND ${showed(seenMessage)}`,
    sql`SELECT id FROM tickets WHERE id = ${ticket}`,
  ]).pipe(Effect.map(([, left]) => (left.length === 0 ? "ok" : "stale")));

/** Clears an alert, unless it was raised again after `raisedAt`. Its tickets stay. */
export const clearLimit = (
  db: Db,
  {
    kind,
    day,
    raisedAt,
  }: { readonly kind: LimitKind; readonly day: UtcDay; readonly raisedAt: number },
): Effect.Effect<Wrote, StorageFailed> =>
  batch<[never, { readonly raised_at: number }]>(db, [
    sql`UPDATE limits SET cleared_at = ${epochMilliseconds()}
      WHERE kind = ${kind} AND day = ${day} AND raised_at = ${raisedAt} AND cleared_at IS NULL`,
    sql`SELECT raised_at FROM limits WHERE kind = ${kind} AND day = ${day}`,
  ]).pipe(
    Effect.map(([, [row]]) => {
      if (row === undefined) return "not_found";
      return row.raised_at === raisedAt ? "ok" : "stale";
    }),
  );

/** A ticket a search found. */
export type FoundTicket = {
  readonly id: string;
  readonly reference: string;
  readonly product: Product;
  readonly sender: Sender;
  readonly status: TicketStatus;
  readonly subject_name: string | null;
  readonly last_message_at: number;
};

/** The newest 50 tickets with that reference, or that address whatever its case. `more` says whether some were left out. */
export const search = (
  db: Db,
  term: string,
): Effect.Effect<
  { readonly tickets: readonly FoundTicket[]; readonly more: boolean },
  StorageFailed
> =>
  query<FoundTicket>(
    db,
    sql`SELECT id, reference, product, sender, status, subject_name, last_message_at FROM tickets
      WHERE reference = ${term} OR lower(reply_to) = lower(${term})
      ORDER BY last_message_at DESC, id LIMIT ${FOUND + 1}`,
  ).pipe(Effect.map((found) => ({ tickets: found.slice(0, FOUND), more: found.length > FOUND })));
