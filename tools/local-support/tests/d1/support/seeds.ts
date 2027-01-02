import type { D1Handle } from "../../../src/runner";
import { HOUR, now } from "./time";

export type Row = Readonly<Record<string, string | number | null>>;

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A reference as the service draws them, the same for the same number. */
export const referenceOf = (number: number): string =>
  `CS-${Array.from({ length: 6 }, (_, place) => ALPHABET[Math.floor(number / ALPHABET.length ** (5 - place)) % ALPHABET.length]).join("")}`;

/** One message of a seeded ticket. */
export interface SeededMessage {
  readonly id?: string;
  readonly author?: "customer" | "support";
  readonly body?: string;
  readonly createdAt?: number;
}

/** A ticket written straight to the database. Everything left out takes a plain host's. */
export interface SeededTicket {
  readonly id: string;
  readonly product?: "cire" | "musubi";
  readonly sender?: "host" | "vendor" | "account" | "guest" | "signed_out";
  /** `null` for the senders who are signed out, which is what they get unless told otherwise. */
  readonly profile?: string | null;
  readonly replyTo?: string | null;
  readonly page?: string;
  readonly subject?: {
    readonly kind: "wedding" | "listing";
    readonly id: string;
    readonly name: string;
  };
  readonly limitDay?: string;
  readonly status?: "new" | "answered" | "closed";
  readonly readAt?: number;
  readonly createdAt?: number;
  readonly lastMessageAt?: number;
  readonly waitingSince?: number;
  /** In the order they were committed. One from the customer unless told otherwise. */
  readonly messages?: readonly SeededMessage[];
}

/** One email in the outbox, written straight to the database. */
export interface SeededEmail {
  readonly key: string;
  readonly kind: "answer" | "owner_tickets" | "owner_limit";
  readonly messageId?: string;
  readonly state?: "pending" | "sending" | "sent" | "failed";
  readonly tries?: number;
  readonly unsure?: number;
  readonly sendAfter?: number;
  readonly claimedAt?: number;
  readonly createdAt?: number;
}

/** What a seeded customer wrote, unless a case says otherwise. */
export const QUESTION = "Where did my guest list go?";

const SIGNED_OUT: ReadonlySet<string> = new Set(["guest", "signed_out"]);

const insert = async (db: D1Handle, table: string, rows: readonly Row[]): Promise<void> => {
  const columns = Object.keys(rows[0] ?? {});
  if (columns.length === 0) return;
  await db
    .prepare(
      `INSERT INTO ${table} (${columns.join(", ")})
        SELECT ${columns.map((column) => `json_extract(value, '$.${column}')`).join(", ")} FROM json_each(?) ORDER BY key`,
    )
    .bind(JSON.stringify(rows))
    .run();
};

/** The id of a seeded ticket's message, by its place from 1, unless the case gave it one. */
export const messageOf = (ticket: string, place = 1): string => `${ticket}_message_${place}`;

// WARNING: read the clock once for all the rows of a seed; a millisecond that turns between two changes which is the oldest, and so the results file.
const messagesOf = (
  { id, createdAt, messages = [{}] }: SeededTicket,
  anHourAgo: number = now() - HOUR,
) =>
  messages.map((message, place) => ({
    id: message.id ?? messageOf(id, place + 1),
    ticket_id: id,
    author: message.author ?? "customer",
    send_key: null,
    body: message.body ?? QUESTION,
    created_at: message.createdAt ?? createdAt ?? anHourAgo,
  }));

/** Writes tickets and their messages straight to the tables, in the order given. */
export async function seedTickets(db: D1Handle, tickets: readonly SeededTicket[]): Promise<void> {
  const [known] = (await db.prepare("SELECT count(*) AS held FROM tickets").all<{ held: number }>())
    .results;
  const from = known?.held ?? 0;
  const anHourAgo = now() - HOUR;
  await insert(
    db,
    "tickets",
    tickets.map((ticket, place) => {
      const sender = ticket.sender ?? "host";
      const out = SIGNED_OUT.has(sender);
      const createdAt = ticket.createdAt ?? anHourAgo;
      return {
        id: ticket.id,
        reference: referenceOf(from + place + 1),
        product: ticket.product ?? (sender === "account" ? "musubi" : "cire"),
        sender,
        profile_id: ticket.profile === undefined ? (out ? null : "usr_host") : ticket.profile,
        reply_to:
          ticket.replyTo === undefined ? (out ? "guest@example.test" : null) : ticket.replyTo,
        send_key: `key_${ticket.id}`,
        page: ticket.page ?? "guests",
        subject_kind: ticket.subject?.kind ?? null,
        subject_id: ticket.subject?.id ?? null,
        subject_name: ticket.subject?.name ?? null,
        reason: null,
        limit_kind: ticket.limitDay === undefined ? null : "cire_mail",
        limit_day: ticket.limitDay ?? null,
        status: ticket.status ?? "new",
        read_at: ticket.readAt ?? null,
        created_at: createdAt,
        last_message_at: ticket.lastMessageAt ?? createdAt,
        waiting_since: ticket.waitingSince ?? createdAt,
      };
    }),
  );
  await insert(
    db,
    "messages",
    tickets.flatMap((ticket) => messagesOf(ticket, anHourAgo)),
  );
}

/** Commits one more message to a ticket and makes it `new`. The ticket's times stay as they were. */
export async function seedMessage(
  db: D1Handle,
  ticket: string,
  message: SeededMessage & { readonly id: string; readonly createdAt: number },
): Promise<void> {
  await insert(db, "messages", messagesOf({ id: ticket, messages: [message] }));
  await db.prepare("UPDATE tickets SET status = 'new' WHERE id = ?").bind(ticket).run();
}

/** Writes emails straight to the outbox, in the order given. */
export const seedEmails = (db: D1Handle, emails: readonly SeededEmail[]): Promise<void> => {
  const anHourAgo = now() - HOUR;
  return insert(
    db,
    "outbox",
    emails.map((email) => ({
      key: email.key,
      kind: email.kind,
      message_id: email.messageId ?? null,
      state: email.state ?? "pending",
      tries: email.tries ?? 0,
      unsure: email.unsure ?? 0,
      send_after: email.sendAfter ?? null,
      claimed_at: email.claimedAt ?? null,
      last_code: null,
      created_at: email.createdAt ?? anHourAgo,
    })),
  );
};

/** One limit that was reached, written straight to the database. */
export interface SeededLimit {
  readonly kind: "cire_mail" | "cire_free_ai" | "signed_out_tickets";
  readonly day: string;
  readonly cap?: number;
  readonly raisedAt?: number;
  readonly clearedAt?: number;
  readonly lastAnswer?: string;
}

/** Writes limits straight to the table. */
export const seedLimits = (db: D1Handle, limits: readonly SeededLimit[]): Promise<void> =>
  insert(
    db,
    "limits",
    limits.map((limit) => ({
      kind: limit.kind,
      day: limit.day,
      cap: limit.cap ?? 100,
      raised_at: limit.raisedAt ?? now() - HOUR,
      cleared_at: limit.clearedAt ?? null,
      last_answer: limit.lastAnswer ?? null,
    })),
  );

/** Tickets that were answered, each with its answer still in the outbox. */
export async function seedWaitingAnswers(
  db: D1Handle,
  answers: readonly (SeededTicket & {
    readonly replyTo: string;
    readonly email?: Partial<SeededEmail>;
  })[],
): Promise<void> {
  await seedTickets(
    db,
    answers.map((answer) => ({
      status: "answered",
      messages: [{}, { author: "support", body: "We put it back." }],
      ...answer,
    })),
  );
  await seedEmails(
    db,
    answers.map(({ id, email }) => ({
      key: `answer:${messageOf(id, 2)}`,
      kind: "answer",
      messageId: messageOf(id, 2),
      ...email,
    })),
  );
}

/** Closed tickets from people with no session, all begun at `createdAt`: guests and signed-out people by turns, of both products. */
export const signedOutAt = (count: number, createdAt: number): readonly SeededTicket[] =>
  Array.from({ length: count }, (_, place) => ({
    id: `ticket_${createdAt}_${place}`,
    sender: place % 2 === 0 ? ("guest" as const) : ("signed_out" as const),
    product: place % 4 === 1 ? ("musubi" as const) : ("cire" as const),
    status: "closed" as const,
    createdAt,
  }));
