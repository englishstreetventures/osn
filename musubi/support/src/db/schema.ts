import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

import {
  AUTHORS,
  CITED_LIMITS,
  EMAIL_KINDS,
  EMAIL_STATES,
  LIMIT_KINDS,
  PRODUCTS,
  REASONS,
  SENDERS,
  SIGNED_IN_SENDERS,
  SUBJECT_KINDS,
  TICKET_STATUSES,
} from "../contract";

const oneOf = (column: AnySQLiteColumn, values: readonly string[]) =>
  sql`${column} IN (${sql.raw(values.map((value) => `'${value}'`).join(", "))})`;

const setTogether = (one: AnySQLiteColumn, other: AnySQLiteColumn) =>
  sql`(${one} IS NULL) = (${other} IS NULL)`;

/**
 * One request for help. `subject_kind` outlives the subject's id and name,
 * which are cleared when the wedding or listing is deleted. `read_at` is when
 * the person saw the newest answer. `waiting_since` is when the ticket last
 * became `new`; a message written while it waits does not move it.
 */
export const tickets = sqliteTable(
  "tickets",
  {
    id: text("id").primaryKey(),
    reference: text("reference").notNull(),
    product: text("product", { enum: PRODUCTS }).notNull(),
    sender: text("sender", { enum: SENDERS }).notNull(),
    profileId: text("profile_id"),
    replyTo: text("reply_to"),
    sendKey: text("send_key").notNull(),
    page: text("page").notNull(),
    subjectKind: text("subject_kind", { enum: SUBJECT_KINDS }),
    subjectId: text("subject_id"),
    subjectName: text("subject_name"),
    reason: text("reason", { enum: REASONS }),
    limitKind: text("limit_kind", { enum: CITED_LIMITS }),
    limitDay: text("limit_day"),
    status: text("status", { enum: TICKET_STATUSES }).notNull(),
    readAt: integer("read_at"),
    createdAt: integer("created_at").notNull(),
    lastMessageAt: integer("last_message_at").notNull(),
    waitingSince: integer("waiting_since").notNull(),
  },
  (t) => [
    check("tickets_product_check", oneOf(t.product, PRODUCTS)),
    check("tickets_sender_check", oneOf(t.sender, SENDERS)),
    check("tickets_subject_kind_check", oneOf(t.subjectKind, SUBJECT_KINDS)),
    check("tickets_reason_check", oneOf(t.reason, REASONS)),
    check("tickets_limit_kind_check", oneOf(t.limitKind, CITED_LIMITS)),
    check("tickets_status_check", oneOf(t.status, TICKET_STATUSES)),
    check(
      "tickets_profile_check",
      sql`(${oneOf(t.sender, SIGNED_IN_SENDERS)}) = (${t.profileId} IS NOT NULL)`,
    ),
    check(
      "tickets_reply_to_check",
      sql`${oneOf(t.sender, SIGNED_IN_SENDERS)} OR ${t.replyTo} IS NOT NULL`,
    ),
    check("tickets_limit_check", setTogether(t.limitKind, t.limitDay)),
    check("tickets_subject_check", setTogether(t.subjectId, t.subjectName)),
    check(
      "tickets_subject_named_check",
      sql`${t.subjectId} IS NULL OR ${t.subjectKind} IS NOT NULL`,
    ),
    uniqueIndex("tickets_reference_idx").on(t.reference),
    uniqueIndex("tickets_send_key_idx").on(t.product, t.sendKey),
    index("tickets_person_idx").on(t.product, t.profileId, t.lastMessageAt),
    index("tickets_status_idx").on(t.status, t.lastMessageAt),
    index("tickets_waiting_idx").on(t.status, t.waitingSince, t.id),
    index("tickets_limit_idx")
      .on(t.limitKind, t.limitDay, t.status, t.waitingSince, t.id)
      .where(sql`${t.limitKind} IS NOT NULL`),
    index("tickets_waiting_limit_idx")
      .on(t.limitKind, t.limitDay, t.waitingSince)
      .where(sql`${t.status} = 'new' AND ${t.limitKind} IS NOT NULL`),
    index("tickets_sender_idx").on(t.sender, t.createdAt),
    index("tickets_reply_to_idx").on(sql`lower(${t.replyTo})`),
    index("tickets_subject_idx")
      .on(t.subjectId)
      .where(sql`${t.subjectId} IS NOT NULL`),
  ],
);

/**
 * What the person wrote and what support answered. `seq` is the order they
 * were committed in, and the newest is the highest: `created_at` can be older
 * than a message committed before it. As the table's rowid it orders the rows
 * under each key of every index here, so none names it.
 */
export const messages = sqliteTable(
  "messages",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    id: text("id").notNull(),
    ticketId: text("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    author: text("author", { enum: AUTHORS }).notNull(),
    sendKey: text("send_key"),
    body: text("body").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    check("messages_author_check", oneOf(t.author, AUTHORS)),
    uniqueIndex("messages_id_idx").on(t.id),
    uniqueIndex("messages_send_key_idx").on(t.ticketId, t.sendKey),
    index("messages_ticket_idx").on(t.ticketId),
  ],
);

/** A limit reached on one UTC day. `last_answer` is what its group was last told. */
export const limits = sqliteTable(
  "limits",
  {
    kind: text("kind", { enum: LIMIT_KINDS }).notNull(),
    day: text("day").notNull(),
    cap: integer("cap").notNull(),
    raisedAt: integer("raised_at").notNull(),
    clearedAt: integer("cleared_at"),
    lastAnswer: text("last_answer"),
  },
  (t) => [
    primaryKey({ name: "limits_pk", columns: [t.kind, t.day] }),
    check("limits_kind_check", oneOf(t.kind, LIMIT_KINDS)),
  ],
);

/**
 * Each email to send, or that was sent. `unsure` counts the sends whose end
 * was never seen: any of them may have gone out.
 */
export const outbox = sqliteTable(
  "outbox",
  {
    key: text("key").primaryKey(),
    kind: text("kind", { enum: EMAIL_KINDS }).notNull(),
    messageId: text("message_id").references(() => messages.id, { onDelete: "cascade" }),
    state: text("state", { enum: EMAIL_STATES }).notNull(),
    tries: integer("tries").notNull().default(0),
    unsure: integer("unsure").notNull().default(0),
    sendAfter: integer("send_after"),
    claimedAt: integer("claimed_at"),
    lastCode: text("last_code"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    check("outbox_kind_check", oneOf(t.kind, EMAIL_KINDS)),
    check("outbox_state_check", oneOf(t.state, EMAIL_STATES)),
    check("outbox_message_check", sql`(${t.kind} = 'answer') = (${t.messageId} IS NOT NULL)`),
    index("outbox_state_idx").on(t.state, t.createdAt),
    index("outbox_message_idx").on(t.messageId),
  ],
);
