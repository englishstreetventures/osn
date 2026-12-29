import { sql } from "drizzle-orm";
import { sqliteTable, text, integer, check, index, uniqueIndex } from "drizzle-orm/sqlite-core";

import { chats } from "./chats";

/**
 * Messages support two content paths, determined by the parent chat's `class`:
 *
 * - c2c (consumer-to-consumer, E2E): `ciphertext` + `nonce` are populated;
 *   `body` is null. The server never sees plaintext.
 *   `ciphertext` holds the encrypted message body as base64 text;
 *   `nonce` holds the IV/nonce used for encryption.
 *
 * - c2b (consumer-to-business, server-visible): `body` is populated;
 *   `ciphertext` + `nonce` are null. The server can read, moderate, and
 *   include these messages in DSAR exports.
 *
 * Exactly one path is populated per message — enforced in the service layer
 * by chat class. All three columns are nullable at the DB level.
 *
 * `senderSide` is the side of a c2b chat the message was written from: one
 * person can write from both. It is null on a c2c message, and on a c2b message
 * stored before the column existed.
 *
 * `clientKey` names a c2b message for whoever sent it, so that a send tried
 * again finds the message the first try stored: one per chat, sender and key.
 * It is null on a c2c message, and on a c2b message sent without one.
 *
 * The encryption protocol for c2c (Signal sender-keys vs MLS) is a deferred
 * decision — this schema accepts opaque blobs regardless of protocol.
 */
export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chats.id),
    senderProfileId: text("sender_profile_id").notNull(),
    ciphertext: text("ciphertext"),
    nonce: text("nonce"),
    body: text("body"),
    senderSide: text("sender_side", { enum: ["consumer", "business"] }),
    clientKey: text("client_key"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
    expiresAt: integer("expires_at", { mode: "timestamp" }),
  },
  (t) => [
    index("messages_chat_created_idx").on(t.chatId, t.createdAt, t.id),
    index("messages_sender_idx").on(t.senderProfileId),
    uniqueIndex("messages_client_key_idx")
      .on(t.chatId, t.senderProfileId, t.clientKey)
      .where(sql`client_key IS NOT NULL`),
    check("messages_sender_side_ck", sql`sender_side IN ('consumer', 'business')`),
  ],
);

export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
