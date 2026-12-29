import { commitBatch, rowsChanged } from "@shared/db-utils";
import { chats, chatMembers } from "@zap/db/schema";
import type { Chat, ChatMember } from "@zap/db/schema";
import { Db, type DbService } from "@zap/db/service";
import { and, asc, count, desc, eq, exists, gt, lt, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect, Schema } from "effect";

import { bound } from "../lib/bound";
import {
  DEFAULT_CHAT_LIMIT,
  DEFAULT_MEMBER_LIMIT,
  MAX_CHAT_LIMIT,
  MAX_CHAT_MEMBERS,
  MAX_CHAT_TITLE_LENGTH,
  MAX_MEMBER_LIMIT,
  MAX_MEMBER_ROWS_PER_INSERT,
} from "../lib/limits";
import { storedNow } from "../lib/storedNow";
import { metricChatCreated, metricMemberAdded, metricMemberRemoved } from "../metrics";
import { checkConsent, ConsentDenied } from "./consent";

class ChatNotFound extends Data.TaggedError("ChatNotFound")<{
  readonly id: string;
}> {}

class NotChatMember extends Data.TaggedError("NotChatMember")<{
  readonly chatId: string;
}> {}

class NotChatAdmin extends Data.TaggedError("NotChatAdmin")<{
  readonly chatId: string;
}> {}

class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {}

class ValidationError extends Data.TaggedError("ValidationError")<{
  readonly cause: unknown;
}> {}

class MemberLimitReached extends Data.TaggedError("MemberLimitReached")<{
  readonly chatId: string | null;
}> {}

class AlreadyMember extends Data.TaggedError("AlreadyMember")<{
  readonly chatId: string;
  readonly profileId: string;
}> {}

class InvalidDmMembership extends Data.TaggedError("InvalidDmMembership")<{
  readonly memberCount: number;
}> {}

class LastAdmin extends Data.TaggedError("LastAdmin")<{
  readonly chatId: string;
}> {}

/** Emitted when a c2b-only operation is attempted on a c2c chat. */
export class NotC2bChat extends Data.TaggedError("NotC2bChat")<{
  readonly chatId: string;
}> {}

/**
 * The mirror: a c2c-only operation attempted on a c2b chat.
 *
 * `class` is the encryption and visibility contract — a c2b chat is
 * server-visible, moderatable and DSAR-exportable by definition. An encrypted
 * message written into one is none of those: the export filters on a non-null
 * `body` so the row is dropped silently, and the internal reader renders it as
 * an empty string with no signal that content was withheld. Both write paths
 * have to enforce the column or it stops describing the rows underneath it.
 */
export class NotC2cChat extends Data.TaggedError("NotC2cChat")<{
  readonly chatId: string;
}> {}

const ChatTypeEnum = Schema.Literals(["dm", "group", "event"]);
const TitleString = Schema.String.check(Schema.isMaxLength(MAX_CHAT_TITLE_LENGTH));

const ProvisionC2bChatSchema = Schema.Struct({
  memberProfileIds: Schema.Array(Schema.String).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_CHAT_MEMBERS),
  ),
  createdByProfileId: Schema.String,
  title: Schema.optional(TitleString),
});

const CreateChatSchema = Schema.Struct({
  type: ChatTypeEnum,
  title: Schema.optional(TitleString),
  eventId: Schema.optional(Schema.String),
  memberProfileIds: Schema.optional(
    Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_CHAT_MEMBERS)),
  ),
});

const UpdateChatSchema = Schema.Struct({
  title: Schema.optional(TitleString),
});

const chunkRows = <T>(rows: readonly T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) {
    chunks.push(rows.slice(i, i + size));
  }
  return chunks;
};

/**
 * Detects a SQLite unique-constraint failure by walking a bounded number of
 * `.cause` levels (5) and testing each level's `message`.
 *
 * D1's session wraps every failure in `DrizzleQueryError`
 * (`drizzle-orm/d1/session.js`): the top-level `.message` is `"Failed
 * query: …"` and the driver error carrying `UNIQUE constraint failed:
 * chat_members.chat_id, chat_members.profile_id` sits one level down in
 * `.cause`. bun:sqlite's session wraps the same way, so the walk is needed on
 * both drivers.
 * Matches on the message substring only, never on the constraint name
 * (`chat_members_pair_idx`), which never appears in the error text.
 */
export const isUniqueConstraintFailure = (error: unknown): boolean => {
  let current: unknown = error;
  for (let depth = 0; depth < 5; depth++) {
    if (!(current instanceof Error)) {
      return false;
    }
    if (current.message.includes("UNIQUE constraint failed")) {
      return true;
    }
    current = current.cause;
  }
  return false;
};

export const getChat = (id: string): Effect.Effect<Chat, ChatNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const result = yield* Effect.tryPromise({
      try: (): Promise<Chat[]> =>
        db.select().from(chats).where(eq(chats.id, id)).limit(1) as Promise<Chat[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (result.length === 0) {
      return yield* Effect.fail(new ChatNotFound({ id }));
    }
    return result[0]!;
  }).pipe(Effect.withSpan("zap.chats.get"));

/** The caller's c2c chats, newest first. A c2b chat is cire's, read through the internal routes. */
export const listChats = (
  profileId: string,
  opts: { limit?: number; cursor?: string } = {},
): Effect.Effect<
  { chats: Chat[]; nextCursor: string | null; hasMore: boolean },
  ValidationError | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const requested = Number.isFinite(opts.limit) ? (opts.limit as number) : DEFAULT_CHAT_LIMIT;
    const limit = Math.min(Math.max(1, requested), MAX_CHAT_LIMIT);

    const conditions = [eq(chatMembers.profileId, profileId), eq(chats.class, "c2c")];
    if (opts.cursor) {
      const cursorRows = yield* Effect.tryPromise({
        try: (): Promise<{ createdAt: Date; id: string }[]> =>
          db
            .select({ createdAt: chats.createdAt, id: chats.id })
            .from(chats)
            .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
            .where(
              and(
                eq(chats.id, opts.cursor!),
                eq(chatMembers.profileId, profileId),
                eq(chats.class, "c2c"),
              ),
            )
            .limit(1) as Promise<{ createdAt: Date; id: string }[]>,
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (cursorRows.length === 0) {
        return yield* Effect.fail(new ValidationError({ cause: "Unknown cursor for this user" }));
      }
      const cur = cursorRows[0]!;
      conditions.push(
        or(
          lt(chats.createdAt, cur.createdAt),
          and(eq(chats.createdAt, cur.createdAt), lt(chats.id, cur.id)),
        )!,
      );
    }

    const rows = yield* Effect.tryPromise({
      try: (): Promise<{ chat: Chat }[]> =>
        db
          .select({ chat: chats })
          .from(chats)
          .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
          .where(and(...conditions))
          .orderBy(desc(chats.createdAt), desc(chats.id))
          .limit(limit + 1) as Promise<{ chat: Chat }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    const hasMore = rows.length > limit;
    const page = (hasMore ? rows.slice(0, limit) : rows).map((r) => r.chat);
    return {
      chats: page,
      hasMore,
      nextCursor: hasMore && page.length > 0 ? page[page.length - 1]!.id : null,
    };
  }).pipe(Effect.withSpan("zap.chats.list"));

export const createChat = (
  data: unknown,
  creatorProfileId: string,
): Effect.Effect<
  Chat,
  ValidationError | ConsentDenied | InvalidDmMembership | MemberLimitReached | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const validated = yield* Schema.decodeUnknownEffect(CreateChatSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const initialMembers = Array.from(
      new Set((validated.memberProfileIds ?? []).filter((uid) => uid !== creatorProfileId)),
    );

    if (validated.type === "dm" && initialMembers.length !== 1) {
      return yield* Effect.fail(
        new InvalidDmMembership({ memberCount: initialMembers.length + 1 }),
      );
    }

    if (initialMembers.length + 1 > MAX_CHAT_MEMBERS) {
      return yield* Effect.fail(new MemberLimitReached({ chatId: null }));
    }

    yield* Effect.forEach(initialMembers, (targetId) => checkConsent(creatorProfileId, targetId), {
      concurrency: 10,
      discard: true,
    });

    const id = "chat_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const now = storedNow();

    const row: Chat = {
      id,
      type: validated.type,
      class: "c2c",
      title: validated.title ?? null,
      eventId: validated.eventId ?? null,
      createdByProfileId: creatorProfileId,
      createdAt: now,
      updatedAt: now,
    };

    const creatorMemberRow = {
      id: "cmem_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12),
      chatId: id,
      profileId: creatorProfileId,
      role: "admin" as const,
      joinedAt: now,
    };
    const otherMemberRows = initialMembers.map((uid) => ({
      id: "cmem_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12),
      chatId: id,
      profileId: uid,
      role: "member" as const,
      joinedAt: now,
    }));
    const allMemberRows = [creatorMemberRow, ...otherMemberRows];

    yield* Effect.tryPromise({
      try: () =>
        commitBatch(db, [
          db.insert(chats).values(row),
          ...chunkRows(allMemberRows, MAX_MEMBER_ROWS_PER_INSERT).map((chunk) =>
            db.insert(chatMembers).values(chunk),
          ),
        ]),
      catch: (cause) => new DatabaseError({ cause }),
    });

    metricChatCreated(validated.type, "ok");
    return row;
  }).pipe(Effect.withSpan("zap.chats.create"));

const assertC2c = (chat: Chat): Effect.Effect<void, NotC2cChat> =>
  chat.class === "c2c" ? Effect.void : Effect.fail(new NotC2cChat({ chatId: chat.id }));

export const updateChat = (
  id: string,
  data: unknown,
  requestingProfileId: string,
): Effect.Effect<
  Chat,
  ChatNotFound | NotChatAdmin | NotC2cChat | ValidationError | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: (): Promise<{ chat: Chat; role: ChatMember["role"] | null }[]> =>
        db
          .select({ chat: chats, role: chatMembers.role })
          .from(chats)
          .leftJoin(
            chatMembers,
            and(eq(chatMembers.chatId, chats.id), eq(chatMembers.profileId, requestingProfileId)),
          )
          .where(eq(chats.id, id))
          .limit(1) as Promise<{ chat: Chat; role: ChatMember["role"] | null }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rows.length === 0) {
      return yield* Effect.fail(new ChatNotFound({ id }));
    }
    const { chat, role } = rows[0]!;

    if (role !== "admin") {
      return yield* Effect.fail(new NotChatAdmin({ chatId: id }));
    }

    yield* assertC2c(chat);

    const validated = yield* Schema.decodeUnknownEffect(UpdateChatSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const now = storedNow();
    const updated = yield* Effect.tryPromise({
      try: () =>
        db
          .update(chats)
          .set({ title: validated.title, updatedAt: now })
          .where(and(eq(chats.id, id), requesterIsAdmin(db, id, requestingProfileId))),
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rowsChanged(updated) === 0) {
      yield* getChat(id);
      return yield* Effect.fail(new NotChatAdmin({ chatId: id }));
    }

    return {
      ...chat,
      title: validated.title === undefined ? chat.title : validated.title,
      updatedAt: now,
    };
  }).pipe(Effect.withSpan("zap.chats.update"));

export const addMember = (
  chatId: string,
  profileId: string,
  requestingProfileId: string,
): Effect.Effect<
  ChatMember,
  | ChatNotFound
  | NotChatAdmin
  | NotC2cChat
  | MemberLimitReached
  | AlreadyMember
  | ConsentDenied
  | InvalidDmMembership
  | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const chatRows = yield* Effect.tryPromise({
      try: (): Promise<{ chat: Chat; role: ChatMember["role"] | null }[]> =>
        db
          .select({ chat: chats, role: chatMembers.role })
          .from(chats)
          .leftJoin(
            chatMembers,
            and(eq(chatMembers.chatId, chats.id), eq(chatMembers.profileId, requestingProfileId)),
          )
          .where(eq(chats.id, chatId))
          .limit(1) as Promise<{ chat: Chat; role: ChatMember["role"] | null }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (chatRows.length === 0) {
      return yield* Effect.fail(new ChatNotFound({ id: chatId }));
    }
    const { chat, role } = chatRows[0]!;
    if (role !== "admin") {
      return yield* Effect.fail(new NotChatAdmin({ chatId }));
    }

    yield* assertC2c(chat);

    if (chat.type === "dm") {
      return yield* Effect.fail(new InvalidDmMembership({ memberCount: 3 }));
    }

    yield* checkConsent(requestingProfileId, profileId);

    const capRows = yield* Effect.tryPromise({
      try: (): Promise<{ total: number; dup: number | null }[]> =>
        db
          .select({
            total: count(),
            dup: sql<number>`sum(${chatMembers.profileId} = ${profileId})`.mapWith(Number),
          })
          .from(chatMembers)
          .where(eq(chatMembers.chatId, chatId)) as Promise<
          { total: number; dup: number | null }[]
        >,
      catch: (cause) => new DatabaseError({ cause }),
    });
    const { total, dup } = capRows[0]!;
    if (total >= MAX_CHAT_MEMBERS) {
      return yield* Effect.fail(new MemberLimitReached({ chatId }));
    }
    if ((dup ?? 0) > 0) {
      return yield* Effect.fail(new AlreadyMember({ chatId, profileId }));
    }

    const id = "cmem_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const now = storedNow();
    const row: ChatMember = {
      id,
      chatId,
      profileId,
      role: "member",
      joinedAt: now,
    };
    const inserted = yield* Effect.tryPromise({
      try: () =>
        db.insert(chatMembers).select(
          db
            .select({
              id: bound(row.id, chatMembers.id),
              chatId: bound(row.chatId, chatMembers.chatId),
              profileId: bound(row.profileId, chatMembers.profileId),
              role: bound(row.role, chatMembers.role),
              joinedAt: bound(row.joinedAt, chatMembers.joinedAt),
            })
            .from(requesterMembership)
            .where(and(requesterAdminRow(chatId, requestingProfileId), chatHasRoom(db, chatId))),
        ),
      catch: (cause) =>
        isUniqueConstraintFailure(cause)
          ? new AlreadyMember({ chatId, profileId })
          : new DatabaseError({ cause }),
    });
    if (rowsChanged(inserted) === 0) {
      yield* getChat(chatId);
      yield* assertAdmin(chatId, requestingProfileId);
      return yield* Effect.fail(new MemberLimitReached({ chatId }));
    }
    metricMemberAdded("ok");

    return row;
  }).pipe(Effect.withSpan("zap.chats.add_member"));

const assertAdmin = (
  chatId: string,
  profileId: string,
): Effect.Effect<void, NotChatAdmin | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: (): Promise<ChatMember[]> =>
        db
          .select()
          .from(chatMembers)
          .where(
            and(
              eq(chatMembers.chatId, chatId),
              eq(chatMembers.profileId, profileId),
              eq(chatMembers.role, "admin"),
            ),
          ) as Promise<ChatMember[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rows.length === 0) {
      return yield* Effect.fail(new NotChatAdmin({ chatId }));
    }
  });

const requesterMembership = alias(chatMembers, "requester_membership");
const adminMemberships = alias(chatMembers, "admin_memberships");
const counted = alias(chatMembers, "counted_memberships");

const chatHasRoom = (db: DbService["db"], chatId: string) =>
  lt(db.select({ n: count() }).from(counted).where(eq(counted.chatId, chatId)), MAX_CHAT_MEMBERS);

const requesterAdminRow = (chatId: string, requestingProfileId: string) =>
  and(
    eq(requesterMembership.chatId, chatId),
    eq(requesterMembership.profileId, requestingProfileId),
    eq(requesterMembership.role, "admin"),
  );

const requesterIsAdmin = (db: DbService["db"], chatId: string, requestingProfileId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(requesterMembership)
      .where(requesterAdminRow(chatId, requestingProfileId)),
  );

export const removeMember = (
  chatId: string,
  profileId: string,
  requestingProfileId: string,
): Effect.Effect<
  void,
  | ChatNotFound
  | NotChatAdmin
  | NotChatMember
  | NotC2cChat
  | InvalidDmMembership
  | LastAdmin
  | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const chat = yield* getChat(chatId);

    if (profileId !== requestingProfileId) {
      yield* assertAdmin(chatId, requestingProfileId);
    }

    const memberRows = yield* Effect.tryPromise({
      try: (): Promise<ChatMember[]> =>
        db
          .select()
          .from(chatMembers)
          .where(
            and(eq(chatMembers.chatId, chatId), eq(chatMembers.profileId, profileId)),
          ) as Promise<ChatMember[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (memberRows.length === 0) {
      return yield* Effect.fail(new NotChatMember({ chatId }));
    }

    yield* assertC2c(chat);

    const chatIsNotADm = exists(
      db
        .select({ one: sql`1` })
        .from(chats)
        .where(and(eq(chats.id, chatId), ne(chats.type, "dm"))),
    );
    const anotherAdminStands = or(
      ne(chatMembers.role, "admin"),
      gt(
        db
          .select({ n: count() })
          .from(adminMemberships)
          .where(and(eq(adminMemberships.chatId, chatId), eq(adminMemberships.role, "admin"))),
        1,
      ),
    );
    const removed = yield* Effect.tryPromise({
      try: () =>
        db
          .delete(chatMembers)
          .where(
            and(
              eq(chatMembers.chatId, chatId),
              eq(chatMembers.profileId, profileId),
              profileId !== requestingProfileId
                ? requesterIsAdmin(db, chatId, requestingProfileId)
                : undefined,
              chatIsNotADm,
              anotherAdminStands,
            ),
          ),
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rowsChanged(removed) === 0) {
      if (profileId !== requestingProfileId) yield* assertAdmin(chatId, requestingProfileId);
      const stillMember = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ one: sql`1` })
            .from(chatMembers)
            .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.profileId, profileId)))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (stillMember.length === 0) return yield* Effect.fail(new NotChatMember({ chatId }));
      if (chat.type === "dm")
        return yield* Effect.fail(new InvalidDmMembership({ memberCount: 1 }));
      return yield* Effect.fail(new LastAdmin({ chatId }));
    }
    metricMemberRemoved("ok");
  }).pipe(Effect.withSpan("zap.chats.remove_member"));

export const getChatMembers = (
  chatId: string,
  opts: { limit?: number; offset?: number; assertedExists?: boolean } = {},
): Effect.Effect<{ members: ChatMember[]; hasMore: boolean }, ChatNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    if (!opts.assertedExists) {
      yield* getChat(chatId);
    }

    const requested = Number.isFinite(opts.limit) ? (opts.limit as number) : DEFAULT_MEMBER_LIMIT;
    const limit = Math.min(Math.max(1, requested), MAX_MEMBER_LIMIT);
    const offset = Number.isFinite(opts.offset) ? Math.max(0, opts.offset as number) : 0;

    const rows = yield* Effect.tryPromise({
      try: (): Promise<ChatMember[]> =>
        db
          .select()
          .from(chatMembers)
          .where(eq(chatMembers.chatId, chatId))
          .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.id))
          .limit(limit + 1)
          .offset(offset) as Promise<ChatMember[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    const hasMore = rows.length > limit;
    return { members: hasMore ? rows.slice(0, limit) : rows, hasMore };
  }).pipe(Effect.withSpan("zap.chats.get_members"));

export const provisionC2bChat = (input: {
  memberProfileIds: readonly string[];
  createdByProfileId: string;
  title?: string;
}): Effect.Effect<Chat, ValidationError | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const validated = yield* Schema.decodeUnknownEffect(ProvisionC2bChatSchema)(input).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const memberSet = Array.from(new Set(validated.memberProfileIds));

    const id = "chat_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const now = storedNow();

    const row: Chat = {
      id,
      type: "group",
      class: "c2b",
      title: validated.title ?? null,
      eventId: null,
      createdByProfileId: validated.createdByProfileId,
      createdAt: now,
      updatedAt: now,
    };

    const memberRows = memberSet.map((profileId) => ({
      id: "cmem_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12),
      chatId: id,
      profileId,
      role: "member" as const,
      joinedAt: now,
    }));

    yield* Effect.tryPromise({
      try: () =>
        commitBatch(db, [
          db.insert(chats).values(row),
          ...chunkRows(memberRows, MAX_MEMBER_ROWS_PER_INSERT).map((chunk) =>
            db.insert(chatMembers).values(chunk),
          ),
        ]),
      catch: (cause) => new DatabaseError({ cause }),
    });

    return row;
  }).pipe(Effect.withSpan("zap.chats.provision_c2b"));

/**
 * Adds `profileId` to a c2b chat, for a service that has already decided they
 * may write in it. Someone already in the chat is left as they are, and the
 * call succeeds, even when the chat is full.
 *
 * `joinedAt` is never earlier than one second after the chat opened, so a
 * member added here can be told from one the chat opened with.
 */
export const addC2bMember = (
  chatId: string,
  profileId: string,
): Effect.Effect<void, ChatNotFound | NotC2bChat | MemberLimitReached | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const id = "cmem_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

    const inserted = yield* Effect.tryPromise({
      try: () =>
        db
          .insert(chatMembers)
          .select(
            db
              .select({
                id: bound(id, chatMembers.id),
                chatId: sql<string>`${chats.id}`.as(chatMembers.chatId.name),
                profileId: bound(profileId, chatMembers.profileId),
                role: bound<ChatMember["role"]>("member", chatMembers.role),
                joinedAt:
                  sql<Date>`max(${sql.param(storedNow(), chatMembers.joinedAt)}, ${chats.createdAt} + 1)`.as(
                    chatMembers.joinedAt.name,
                  ),
              })
              .from(chats)
              .where(and(eq(chats.id, chatId), eq(chats.class, "c2b"), chatHasRoom(db, chatId))),
          )
          .onConflictDoNothing({ target: [chatMembers.chatId, chatMembers.profileId] }),
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rowsChanged(inserted) > 0) {
      metricMemberAdded("ok");
      return;
    }

    const rows = yield* Effect.tryPromise({
      try: (): Promise<{ class: Chat["class"]; memberId: string | null }[]> =>
        db
          .select({ class: chats.class, memberId: chatMembers.id })
          .from(chats)
          .leftJoin(
            chatMembers,
            and(eq(chatMembers.chatId, chats.id), eq(chatMembers.profileId, profileId)),
          )
          .where(eq(chats.id, chatId))
          .limit(1) as Promise<{ class: Chat["class"]; memberId: string | null }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    const row = rows[0];
    if (!row) return yield* Effect.fail(new ChatNotFound({ id: chatId }));
    if (row.class !== "c2b") return yield* Effect.fail(new NotC2bChat({ chatId }));
    if (row.memberId === null) return yield* Effect.fail(new MemberLimitReached({ chatId }));
  }).pipe(Effect.withSpan("zap.chats.add_c2b_member"));

/**
 * The public API's gate on a chat: the caller is a member of it, and it is a
 * c2c chat (see `assertC2c`). Membership is decided first, so a caller with no
 * standing in the chat is refused `NotChatMember` whatever its class.
 */
export const assertC2cMember = (
  chatId: string,
  profileId: string,
): Effect.Effect<void, NotChatMember | NotC2cChat | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: (): Promise<{ class: Chat["class"] }[]> =>
        db
          .select({ class: chats.class })
          .from(chatMembers)
          .innerJoin(chats, eq(chats.id, chatMembers.chatId))
          .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.profileId, profileId)))
          .limit(1) as Promise<{ class: Chat["class"] }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    const row = rows[0];
    if (!row) return yield* Effect.fail(new NotChatMember({ chatId }));
    if (row.class !== "c2c") return yield* Effect.fail(new NotC2cChat({ chatId }));
  });
