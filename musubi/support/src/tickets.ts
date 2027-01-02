import { jsonEachIn, type Db } from "@shared/db-utils";
import { replyToProblem } from "@shared/email";
import { epochMilliseconds } from "@shared/temporal/now";
import { sql, type SQL } from "drizzle-orm";
import { Effect, Option, Schema } from "effect";

import { decoding, Id, refused, whileOn, WholeNumber, Words, type Written } from "./answer";
import {
  CITED_LIMITS,
  REASONS,
  SENDERS,
  SIGNED_OUT_SENDERS,
  type About,
  type Author,
  type CitedLimit,
  type Done,
  type EpochMilliseconds,
  type ExportedTicket,
  type ExportRowsAnswer,
  type ListAnswer,
  type ListedTicket,
  type Message,
  type OpenAnswer,
  type OpenSignedOutAnswer,
  type Product,
  type ReadAnswer,
  type Reason,
  type Refused,
  type Sender,
  type SignedInSender,
  type SignedOutSender,
  type StatusAnswer,
  type SubjectKind,
  type Ticket,
  type TicketStatus,
  type UnreadAnswer,
} from "./contract";
import { Day, dayStartOf, isNear, isRecent } from "./day";
import type { Env } from "./env";
import { hasSignedOutRoom, raiseSignedOut, underSignedOut } from "./limits";
import { ownerTicketsEmail } from "./outbox";
import { batch, byTicket, change, query, type StorageFailed } from "./storage";

const MESSAGES_A_DAY = 10;
const MESSAGES_A_TICKET = 500;
const LISTED = 50;
const PAGE = 200;
const MOST_IDS = 200;

// WARNING: keep this under half of 32 MiB, the most one call over a binding carries; a string with one wide character takes two bytes for each.
const PAGE_BYTES = 8 * 1024 * 1024;

const OK = { ok: true } as const satisfies Done;

/** The senders each product's class takes, signed in and signed out. */
export const TAKEN = {
  cire: { in: ["host", "vendor"], out: SIGNED_OUT_SENDERS },
  musubi: { in: ["account"], out: ["signed_out"] },
} as const satisfies Readonly<
  Record<
    Product,
    { readonly in: readonly SignedInSender[]; readonly out: readonly SignedOutSender[] }
  >
>;

type SignedInTo<P extends Product> = (typeof TAKEN)[P]["in"][number];

const SUBJECT_OF = {
  host: "wedding",
  guest: "wedding",
  vendor: "listing",
  account: null,
  signed_out: null,
} as const satisfies Readonly<Record<Sender, SubjectKind | null>>;

const ONE_LINE = /^[^\p{Cc}\p{Zl}\p{Zp}]*$/u;

const Name = Schema.NonEmptyString.check(Schema.isMaxLength(256), Schema.isPattern(ONE_LINE));

const Address = Schema.String.check(
  Schema.isMaxLength(320),
  Schema.makeFilter((text: string) => replyToProblem(text) === null),
);

const AboutInput = Schema.Struct({
  page: Schema.String.check(Schema.isPattern(/^[a-z0-9-/]{1,64}$/)),
  subject: Schema.optional(Schema.Struct({ id: Id, name: Name })),
  reason: Schema.optional(Schema.Literals(REASONS)),
  limit: Schema.optional(Schema.Struct({ kind: Schema.Literals(CITED_LIMITS), day: Day })),
});

const OPENING = { sendKey: Id, sender: Schema.Literals(SENDERS), text: Words, about: AboutInput };
const SignedIn = Schema.Struct({ ...OPENING, profile: Id, replyTo: Schema.optional(Address) });
const FromPortal = Schema.Struct({ ...SignedIn.fields, begunAt: WholeNumber });
const SignedOut = Schema.Struct({ ...OPENING, replyTo: Address });

interface OpenedKey {
  readonly sendKey: string;
  readonly profile: string | null;
}

interface Opening extends OpenedKey {
  readonly sender: Sender;
  readonly text: string;
  readonly about: About;
  readonly replyTo: string | null;
  readonly begunAt: EpochMilliseconds | null;
}

const Person = Schema.Struct({ profile: Id });
const InPortal = Schema.Struct({ profile: Id, sender: Schema.Literals(TAKEN.cire.in) });
const Mine = Schema.Struct({ profile: Id, ticket: Id });
const Again = Schema.Struct({ profile: Id, ticket: Id, sendKey: Id, text: Words });
const Ids = Schema.Array(Id).check(Schema.isMaxLength(MOST_IDS));

type AboutRow = {
  readonly page: string;
  readonly subject_id: string | null;
  readonly subject_name: string | null;
  readonly reason: Reason | null;
  readonly limit_kind: CitedLimit | null;
  readonly limit_day: string | null;
};

const subjectOf = ({ subject_id: id, subject_name: name }: AboutRow): Pick<About, "subject"> =>
  id === null || name === null ? {} : { subject: { id, name } };

const reasonOf = ({ reason }: AboutRow): Pick<About, "reason"> =>
  reason === null ? {} : { reason };

const limitOf = ({ limit_kind: kind, limit_day: day }: AboutRow): Pick<About, "limit"> =>
  kind === null || day === null ? {} : { limit: { kind, day } };

const aboutOf = (row: AboutRow): About => ({
  page: row.page,
  ...subjectOf(row),
  ...reasonOf(row),
  ...limitOf(row),
});

type TicketRow<S extends SignedInSender> = AboutRow & {
  readonly id: string;
  readonly reference: string;
  readonly sender: S;
  readonly status: TicketStatus;
  readonly created_at: number;
  readonly last_message_at: number;
};

const ticketOf = <S extends SignedInSender>(row: TicketRow<S>): Ticket<S> => ({
  id: row.id,
  reference: row.reference,
  sender: row.sender,
  status: row.status,
  about: aboutOf(row),
  createdAt: row.created_at,
  lastMessageAt: row.last_message_at,
});

const TICKET_COLUMNS = sql`t.id, t.reference, t.sender, t.status, t.page, t.subject_id, t.subject_name, t.reason, t.limit_kind, t.limit_day, t.created_at, t.last_message_at`;

const IN_EITHER_PRODUCT = sql`product IN ('cire', 'musubi')`;

const IS_UNREAD = sql`(t.read_at IS NULL AND EXISTS (SELECT 1 FROM messages m WHERE m.ticket_id = t.id AND m.author = 'support'))`;

// WARNING: count both products; a profile that writes to one has used up the same day in the other.
const underDailyMessages = (profile: string, at: number): SQL =>
  sql`(SELECT count(*) FROM tickets d JOIN messages w ON w.ticket_id = d.id
    WHERE d.product IN ('cire', 'musubi') AND d.profile_id = ${profile} AND d.last_message_at >= ${dayStartOf(at)}
      AND w.author = 'customer' AND w.created_at >= ${dayStartOf(at)}) < ${MESSAGES_A_DAY}`;

// WARNING: keep a bound on what one ticket holds; a reading and an export page carry all of it in one call.
const HAS_ROOM = sql`(SELECT count(*) FROM (SELECT 1 FROM messages r
  WHERE r.ticket_id = t.id AND r.author = 'customer' LIMIT ${MESSAGES_A_TICKET})) < ${MESSAGES_A_TICKET}`;

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

const drawReference = (): string =>
  `CS-${Array.from(crypto.getRandomValues(new Uint32Array(6)), (number) => ALPHABET[number % ALPHABET.length]).join("")}`;

type Opened = {
  readonly id: string;
  readonly reference: string;
};

type OpenedRow = Opened & { readonly profile_id: string | null };

/** What opening a ticket answers. A repeat got the ticket an earlier send opened, and can still leave an email: the alert that send did not write. */
export interface WrittenTicket<A> extends Written<A> {
  readonly isRepeat: boolean;
}

const openedWith = (product: Product, sendKey: string): SQL =>
  sql`SELECT id, reference, profile_id FROM tickets WHERE product = ${product} AND send_key = ${sendKey}`;

const insertTicket = (
  db: Db,
  product: Product,
  { sendKey, profile, sender, text, about, replyTo, begunAt }: Opening,
  at: EpochMilliseconds,
): Effect.Effect<WrittenTicket<{ readonly ok: true } & OpenedRow> | Refused, StorageFailed> =>
  Effect.suspend(() => {
    const id = crypto.randomUUID();
    const message = crypto.randomUUID();
    const subjectKind = about.subject === undefined ? null : SUBJECT_OF[sender];
    const createdAt = begunAt ?? at;
    return batch<[never, never, never, OpenedRow]>(db, [
      sql`INSERT INTO tickets (id, reference, product, sender, profile_id, reply_to, send_key, page,
          subject_kind, subject_id, subject_name, reason, limit_kind, limit_day, status, created_at, last_message_at, waiting_since)
        SELECT ${id}, ${drawReference()}, ${product}, ${sender}, ${profile}, ${replyTo}, ${sendKey}, ${about.page},
          ${subjectKind}, ${about.subject?.id ?? null}, ${about.subject?.name ?? null}, ${about.reason ?? null},
          ${about.limit?.kind ?? null}, ${about.limit?.day ?? null}, 'new', ${createdAt}, ${at}, ${at}
        WHERE ${profile === null ? underSignedOut(at) : underDailyMessages(profile, at)}
        ON CONFLICT (product, send_key) DO NOTHING`,
      sql`INSERT INTO messages (id, ticket_id, author, body, created_at)
        SELECT ${message}, id, 'customer', ${text}, ${at} FROM tickets WHERE id = ${id}`,
      ownerTicketsEmail(message, at),
      openedWith(product, sendKey),
    ]).pipe(
      Effect.map(([, , , [row]]) => {
        if (row === undefined) return refused("too_many");
        if (row.profile_id !== profile) return refused("bad_request");
        const isRepeat = row.id !== id;
        return { answer: { ok: true, ...row } as const, mails: !isRepeat, isRepeat };
      }),
    );
  });

interface Way {
  readonly senders: (product: Product) => readonly Sender[];
  readonly key: (input: unknown) => Option.Option<OpenedKey>;
  readonly opening: (product: Product, input: unknown) => Option.Option<Opening>;
}

const signedInOpening = (
  product: Product,
  input: unknown,
): Option.Option<typeof SignedIn.Type & Pick<Opening, "begunAt">> =>
  product === "cire"
    ? Schema.decodeUnknownOption(FromPortal)(input)
    : Option.map(Schema.decodeUnknownOption(SignedIn)(input), (opened) => ({
        ...opened,
        begunAt: null,
      }));

const SIGNED_IN: Way = {
  senders: (product) => TAKEN[product].in,
  key: Schema.decodeUnknownOption(Schema.Struct({ sendKey: Id, profile: Id })),
  opening: (product, input) =>
    Option.map(signedInOpening(product, input), (opened) => ({
      ...opened,
      replyTo: opened.replyTo ?? null,
    })),
};

const SIGNED_OUT: Way = {
  senders: (product) => TAKEN[product].out,
  key: (input) =>
    Option.map(
      Schema.decodeUnknownOption(Schema.Struct({ sendKey: Id }))(input),
      ({ sendKey }) => ({ sendKey, profile: null }),
    ),
  opening: (_product, input) =>
    Option.map(Schema.decodeUnknownOption(SignedOut)(input), (opened) => ({
      ...opened,
      profile: null,
      begunAt: null,
    })),
};

type Openings = Effect.Effect<
  WrittenTicket<{ readonly ok: true } & Opened> | Refused,
  StorageFailed
>;

const openedBefore = (db: Db, product: Product, key: Option.Option<OpenedKey>): Openings => {
  if (Option.isNone(key)) return Effect.succeed(refused("bad_request"));
  const { sendKey, profile } = key.value;
  return query<OpenedRow>(db, openedWith(product, sendKey)).pipe(
    Effect.map(([first]) =>
      first !== undefined && first.profile_id === profile
        ? { answer: { ok: true, ...first } as const, mails: false, isRepeat: true }
        : refused("bad_request"),
    ),
  );
};

const mayOpen = (
  product: Product,
  way: Way,
  { sender, about, begunAt }: Opening,
  at: EpochMilliseconds,
): boolean =>
  way.senders(product).includes(sender) &&
  (about.subject === undefined || SUBJECT_OF[sender] !== null) &&
  (about.limit === undefined || isNear(about.limit.day, at)) &&
  (begunAt === null || isRecent(begunAt, at));

// WARNING: look the key up before anything is refused; a caller that sends again after its answer was lost must get the first ticket.
const opening = (
  db: Db,
  product: Product,
  way: Way,
  input: unknown,
  at: EpochMilliseconds,
): Openings => {
  const opened = way.opening(product, input);
  if (Option.isNone(opened) || !mayOpen(product, way, opened.value, at)) {
    return openedBefore(db, product, way.key(input));
  }
  const insert = insertTicket(db, product, opened.value, at);
  return insert.pipe(
    Effect.catchIf(
      ({ isReferenceTaken }) => isReferenceTaken,
      () => insert,
    ),
  );
};

/** Opens a ticket for someone signed in, or answers with the one `sendKey` opened. */
export const open = (
  env: Env,
  db: Db,
  product: Product,
  input: unknown,
): Effect.Effect<WrittenTicket<OpenAnswer> | Refused, StorageFailed> =>
  whileOn(
    env,
    Effect.suspend(() => opening(db, product, SIGNED_IN, input, epochMilliseconds())).pipe(
      Effect.map((written) =>
        "mails" in written
          ? {
              answer: { ok: true, id: written.answer.id, reference: written.answer.reference },
              mails: written.mails,
              isRepeat: written.isRepeat,
            }
          : written,
      ),
    ),
  );

const alertIfFull = (
  db: Db,
  at: EpochMilliseconds,
  send: "arrival" | "repeat",
): Effect.Effect<boolean> =>
  raiseSignedOut(db, at, send).pipe(
    Effect.catchTag("StorageFailed", ({ code }) =>
      Effect.logError("musubi_support: the full day's alert was not written").pipe(
        Effect.annotateLogs({ method: "openSignedOut", code }),
        Effect.as(false),
      ),
    ),
  );

/**
 * Opens a ticket for someone signed out, and tells the owner when the day takes
 * no more. It looks after every ticket it takes, since a page stops offering the
 * form once the day is full, and at a refusal, for an alert that was not written
 * or that they have cleared. A repeat of a send writes the alert only where the
 * day has none. A ticket that was taken stands without its alert.
 */
export const openSignedOut = (
  env: Env,
  db: Db,
  product: Product,
  input: unknown,
): Effect.Effect<WrittenTicket<OpenSignedOutAnswer> | Refused, StorageFailed> =>
  whileOn(
    env,
    Effect.suspend(() => {
      const at = epochMilliseconds();
      return opening(db, product, SIGNED_OUT, input, at).pipe(
        Effect.flatMap(
          (written): Effect.Effect<WrittenTicket<OpenSignedOutAnswer> | Refused, StorageFailed> => {
            if ("mails" in written) {
              const { answer, mails, isRepeat } = written;
              return alertIfFull(db, at, isRepeat ? "repeat" : "arrival").pipe(
                Effect.map((alerts) => ({
                  answer: { ok: true, reference: answer.reference },
                  mails: mails || alerts,
                  isRepeat,
                })),
              );
            }
            return written.error === "too_many"
              ? raiseSignedOut(db, at, "refusal").pipe(
                  Effect.map((mails) => ({ answer: written, mails, isRepeat: false })),
                )
              : Effect.succeed(written);
          },
        ),
      );
    }),
  );

interface Asker {
  readonly profile: string;
  readonly sender: SignedInSender;
}

const askerOf = (product: Product, input: unknown): Option.Option<Asker> =>
  product === "cire"
    ? Schema.decodeUnknownOption(InPortal)(input)
    : Option.map(Schema.decodeUnknownOption(Person)(input), ({ profile }) => ({
        profile,
        sender: "account",
      }));

// WARNING: keep the + on sender; without it SQLite picks the index on the sender and reads every ticket of that sender.
const forAsker = <A extends { readonly ok: true }>(
  env: Env,
  product: Product,
  input: unknown,
  body: (theirs: SQL) => Effect.Effect<A, StorageFailed>,
): Effect.Effect<A | Refused, StorageFailed> =>
  whileOn(
    env,
    Effect.suspend((): Effect.Effect<A | Refused, StorageFailed> => {
      const asker = askerOf(product, input);
      if (Option.isNone(asker)) return Effect.succeed(refused("bad_request"));
      const { profile, sender } = asker.value;
      return body(
        sql`t.product = ${product} AND t.profile_id = ${profile} AND +t.sender = ${sender}`,
      );
    }),
  );

/** The newest 50 tickets a profile sent in one product; in Cire, those it sent as a host or as a vendor. */
export const list = <P extends Product>(
  env: Env,
  db: Db,
  product: P,
  input: unknown,
): Effect.Effect<ListAnswer<SignedInTo<P>>, StorageFailed> =>
  forAsker(env, product, input, (theirs) =>
    query<TicketRow<SignedInTo<P>> & { readonly unread: number }>(
      db,
      sql`SELECT ${TICKET_COLUMNS}, ${IS_UNREAD} AS unread FROM tickets t
        WHERE ${theirs} ORDER BY t.last_message_at DESC, t.id LIMIT ${LISTED}`,
    ).pipe(
      Effect.map((rows) => ({
        ok: true as const,
        tickets: rows.map((row): ListedTicket<SignedInTo<P>> => ({
          ...ticketOf(row),
          unread: row.unread === 1,
        })),
      })),
    ),
  );

type MessageRow = {
  readonly id: string;
  readonly author: Author;
  readonly body: string;
  readonly created_at: number;
};

const messageOf = (row: MessageRow): Message => ({
  id: row.id,
  author: row.author,
  text: row.body,
  createdAt: row.created_at,
});

// WARNING: mark it read in the batch that reads it; an answer that lands between two calls would be marked without being shown.
/** One ticket of a profile with its messages, and marks its answer read. */
export const read = <P extends Product>(
  env: Env,
  db: Db,
  product: P,
  input: unknown,
): Effect.Effect<ReadAnswer<SignedInTo<P>>, StorageFailed> =>
  whileOn(
    env,
    decoding(Mine, input, ({ profile, ticket }) => {
      const mine = sql`t.id = ${ticket} AND t.product = ${product} AND t.profile_id = ${profile}`;
      return batch<[TicketRow<SignedInTo<P>>, MessageRow, never]>(db, [
        sql`SELECT ${TICKET_COLUMNS} FROM tickets t WHERE ${mine}`,
        sql`SELECT m.id, m.author, m.body, m.created_at FROM tickets t JOIN messages m ON m.ticket_id = t.id
          WHERE ${mine} ORDER BY m.seq`,
        sql`UPDATE tickets AS t SET read_at = ${epochMilliseconds()} WHERE ${mine} AND ${IS_UNREAD}`,
      ]).pipe(
        Effect.map(([[row], messages]) =>
          row === undefined
            ? refused("not_found")
            : { ok: true as const, ticket: ticketOf(row), messages: messages.map(messageOf) },
        ),
      );
    }),
  );

const KeyOfAgain = Schema.Struct({ profile: Id, ticket: Id, sendKey: Id });

const wasWritten = (
  db: Db,
  product: Product,
  input: unknown,
): Effect.Effect<boolean, StorageFailed> => {
  const key = Schema.decodeUnknownOption(KeyOfAgain)(input);
  if (Option.isNone(key)) return Effect.succeed(false);
  const { profile, ticket, sendKey } = key.value;
  return query(
    db,
    sql`SELECT 1 AS held FROM tickets t JOIN messages m ON m.ticket_id = t.id
      WHERE t.id = ${ticket} AND t.product = ${product} AND t.profile_id = ${profile} AND m.author = 'customer' AND m.send_key = ${sendKey}`,
  ).pipe(Effect.map((rows) => rows.length > 0));
};

const insertMessage = (
  db: Db,
  product: Product,
  { profile, ticket, sendKey, text }: typeof Again.Type,
): Effect.Effect<Written<Done> | Refused, StorageFailed> =>
  Effect.suspend(() => {
    const at = epochMilliseconds();
    const id = crypto.randomUUID();
    const mine = sql`t.id = ${ticket} AND t.product = ${product} AND t.profile_id = ${profile}`;
    return batch<
      [
        never,
        never,
        never,
        { readonly kept: number; readonly added: number; readonly room: number },
      ]
    >(db, [
      sql`INSERT INTO messages (id, ticket_id, author, send_key, body, created_at)
        SELECT ${id}, t.id, 'customer', ${sendKey}, ${text}, ${at} FROM tickets t
        WHERE ${mine} AND ${HAS_ROOM} AND ${underDailyMessages(profile, at)}
        ON CONFLICT (ticket_id, send_key) DO NOTHING`,
      sql`UPDATE tickets SET status = 'new', last_message_at = max(last_message_at, ${at}),
          waiting_since = CASE status WHEN 'new' THEN waiting_since ELSE ${at} END
        WHERE id = ${ticket} AND EXISTS (SELECT 1 FROM messages WHERE id = ${id})`,
      ownerTicketsEmail(id, at),
      sql`SELECT EXISTS (SELECT 1 FROM messages WHERE ticket_id = t.id AND author = 'customer' AND send_key = ${sendKey}) AS kept,
          EXISTS (SELECT 1 FROM messages WHERE id = ${id}) AS added, ${HAS_ROOM} AS room
        FROM tickets t WHERE ${mine}`,
    ]).pipe(
      Effect.map(([, , , [row]]) => {
        if (row === undefined) return refused("not_found");
        if (row.kept === 1) return { answer: OK, mails: row.added === 1 };
        return refused(row.room === 1 ? "too_many" : "ticket_full");
      }),
    );
  });

// WARNING: look the key up before an input that does not decode is refused; a caller that sends again after its answer was lost must get the first one's.
/** Adds a message to a profile's ticket, and puts it back in the owner's list. */
export const writeAgain = (
  env: Env,
  db: Db,
  product: Product,
  input: unknown,
): Effect.Effect<Written<Done> | Refused, StorageFailed> =>
  whileOn(
    env,
    Effect.suspend(() => {
      const again = Schema.decodeUnknownOption(Again)(input);
      return Option.isSome(again)
        ? insertMessage(db, product, again.value)
        : wasWritten(db, product, input).pipe(
            Effect.map((written) =>
              written ? { answer: OK, mails: false } : refused("bad_request"),
            ),
          );
    }),
  );

/** Closes a profile's ticket. Closing it again changes nothing. */
export const close = (
  env: Env,
  db: Db,
  product: Product,
  input: unknown,
): Effect.Effect<Done, StorageFailed> =>
  whileOn(
    env,
    decoding(Mine, input, ({ profile, ticket }) => {
      const mine = sql`id = ${ticket} AND product = ${product} AND profile_id = ${profile}`;
      return batch<[never, { readonly id: string }]>(db, [
        sql`UPDATE tickets SET status = 'closed' WHERE ${mine} AND status <> 'closed'`,
        sql`SELECT id FROM tickets WHERE ${mine}`,
      ]).pipe(Effect.map(([, [row]]) => (row === undefined ? refused("not_found") : OK)));
    }),
  );

/** How many of the asker's tickets have an answer that is not read, whatever their status, those past {@link list}'s 50 included. */
export const unread = (
  env: Env,
  db: Db,
  product: Product,
  input: unknown,
): Effect.Effect<UnreadAnswer, StorageFailed> =>
  forAsker(env, product, input, (theirs) =>
    query<{ readonly held: number }>(
      db,
      sql`SELECT count(*) AS held FROM tickets t WHERE ${theirs} AND ${IS_UNREAD}`,
    ).pipe(Effect.map(([row]) => ({ ok: true as const, count: row?.held ?? 0 }))),
  );

/** Whether a product may show Help, and whether the day has taken all its signed-out tickets. */
export const status = (env: Env, db: Db): Effect.Effect<StatusAnswer, StorageFailed> =>
  whileOn(
    env,
    hasSignedOutRoom(db, epochMilliseconds()).pipe(
      Effect.map((room) => ({ ok: true, signedOutFull: !room }) as const),
    ),
  );

/** Reads the database once. */
export const health = (db: Db): Effect.Effect<Done, StorageFailed> =>
  query(db, sql`SELECT id FROM tickets LIMIT 1`).pipe(Effect.as(OK));

const People = Schema.Struct({ profiles: Ids });

/** Deletes the profiles' tickets in every product, with their messages and emails. */
export const forget = (db: Db, input: unknown): Effect.Effect<Done, StorageFailed> =>
  decoding(People, input, ({ profiles }) =>
    change(
      db,
      sql`DELETE FROM tickets WHERE ${IN_EITHER_PRODUCT} AND profile_id IN ${jsonEachIn([...profiles])}`,
    ).pipe(Effect.as(OK)),
  );

const Forgotten = Schema.Struct({
  people: Schema.Array(Schema.Struct({ profile: Id, before: WholeNumber })).check(
    Schema.isMaxLength(MOST_IDS),
  ),
});

// WARNING: keep CROSS JOIN; with a plain join SQLite reads every Cire ticket, not the tickets of these people alone.
/** Deletes each person's Cire tickets begun at their own `before` or earlier, with their messages and emails. */
export const forgetPeople = (db: Db, input: unknown): Effect.Effect<Done, StorageFailed> =>
  decoding(Forgotten, input, ({ people }) =>
    change(
      db,
      sql`DELETE FROM tickets WHERE id IN (
        SELECT t.id FROM json_each(${JSON.stringify(people)}) p CROSS JOIN tickets t
        WHERE t.product = 'cire' AND t.profile_id = json_extract(p.value, '$.profile')
          AND t.created_at <= json_extract(p.value, '$.before'))`,
    ).pipe(Effect.as(OK)),
  );

// WARNING: keep the + on product; without it SQLite picks an index on the product and reads every Cire ticket.
/** Takes the weddings or listings off the Cire tickets that name them, and keeps the tickets. */
export const forgetSubjects = (db: Db, input: unknown): Effect.Effect<Done, StorageFailed> =>
  decoding(Schema.Struct({ ids: Ids }), input, ({ ids }) =>
    change(
      db,
      sql`UPDATE tickets SET subject_id = NULL, subject_name = NULL
        WHERE +product = 'cire' AND subject_id IN ${jsonEachIn([...ids])}`,
    ).pipe(Effect.as(OK)),
  );

type ExportedRow = TicketRow<SignedInSender> & {
  readonly product: Product;
  readonly profile_id: string;
  readonly reply_to: string | null;
  readonly read_at: number | null;
  readonly bytes: number;
};

const exportedOf = (row: ExportedRow, messages: readonly MessageRow[]): ExportedTicket => ({
  reference: row.reference,
  product: row.product,
  sender: row.sender,
  profile: row.profile_id,
  replyTo: row.reply_to,
  status: row.status,
  about: aboutOf(row),
  createdAt: row.created_at,
  lastMessageAt: row.last_message_at,
  readAt: row.read_at,
  messages: messages.map(({ author, body, created_at }) => ({
    author,
    text: body,
    createdAt: created_at,
  })),
});

const onePage = (rows: readonly ExportedRow[]): readonly ExportedRow[] => {
  let bytes = 0;
  const past = rows.findIndex((row, place) => {
    bytes += row.bytes;
    return place > 0 && (place === PAGE || bytes > PAGE_BYTES);
  });
  return past === -1 ? rows : rows.slice(0, past);
};

// WARNING: pick the page's ids before anything is measured; beside the byte count they make SQLite measure every ticket the person has.
/**
 * One page of the profiles' tickets in every product, in the order of their
 * ids, so a ticket deleted between two pages moves no other. A page ends before
 * 200 when its messages would come near what one call over a binding carries,
 * and always holds at least one ticket.
 */
export const exportRows = (
  db: Db,
  input: unknown,
): Effect.Effect<ExportRowsAnswer, StorageFailed> =>
  decoding(
    Schema.Struct({ profiles: Ids, after: Schema.optional(Id) }),
    input,
    ({ profiles, after }) =>
      Effect.gen(function* () {
        const rows = yield* query<ExportedRow>(
          db,
          sql`SELECT ${TICKET_COLUMNS}, t.product, t.profile_id, t.reply_to, t.read_at,
              (SELECT COALESCE(sum(length(CAST(m.body AS BLOB))), 0) FROM messages m WHERE m.ticket_id = t.id) AS bytes
            FROM (
              SELECT p.id FROM tickets p
              WHERE p.product IN ('cire', 'musubi') AND p.profile_id IN ${jsonEachIn([...profiles])}
                AND +p.id > ${after ?? ""}
              ORDER BY p.id LIMIT ${PAGE + 1}
            ) picked JOIN tickets t ON t.id = picked.id
            ORDER BY t.id`,
        );
        const page = onePage(rows);
        const messages =
          page.length === 0
            ? []
            : yield* query<MessageRow & { readonly ticket_id: string }>(
                db,
                sql`SELECT ticket_id, id, author, body, created_at FROM messages
                  WHERE ticket_id IN ${jsonEachIn(page.map(({ id }) => id))} ORDER BY ticket_id, seq`,
              );
        const written = byTicket(messages);
        return {
          ok: true as const,
          tickets: page.map((row) => exportedOf(row, written.get(row.id) ?? [])),
          next: page.length < rows.length ? (page.at(-1)?.id ?? null) : null,
        };
      }),
  );

/** The sender an opening names, for a count, when the product's class takes it that way. */
export const senderIn = (senders: readonly Sender[], input: unknown): Sender | "unknown" => {
  const named = Schema.decodeUnknownOption(Schema.Struct({ sender: Schema.Literals(SENDERS) }))(
    input,
  );
  return Option.isSome(named) && senders.includes(named.value.sender)
    ? named.value.sender
    : "unknown";
};
