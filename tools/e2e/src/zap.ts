/**
 * A stand-in for zap-api's internal chat routes, so cire-api's vendor chat
 * runs end to end: an enquiry to a claimed vendor who subscribes opens a
 * thread, and a thread's messages read back.
 *
 * cire-api sends its chat calls here when the stack sets
 * `CIRE_LOCAL_VENDOR_CHAT=true` and `ZAP_API_URL` to this server (read only by
 * `cire/api/src/local.ts`), through the same client the Worker uses
 * (`cire/api/src/services/zap-bridge.ts`). Each call carries an ARC token,
 * which this server asks for but does not verify: zap-api's own tests check
 * the signature. It answers:
 *
 *  - `POST /internal/chats` — a new chat, `chat_e2e_<n>` in the order made,
 *    with the title and the one or more members cire-api asked for;
 *  - `POST /internal/chats/:id/members` — one more member; someone already in
 *    the chat is left as they are;
 *  - `POST /internal/chats/:id/messages` — a message, `msg_e2e_<n>`, at the
 *    suite clock's time, on the side cire-api names. With no side named, the
 *    chat's creator writes for the consumer and anyone else for the business.
 *    A sender who is not a member is a 403, and a body past zap-api's limit a
 *    400. A `key` the sender has used in the chat answers the message stored
 *    under it, and stores nothing;
 *  - `GET /internal/chats/:id/messages` — the chat's messages, newest first.
 *
 * A chat it does not hold is a 404, as zap-api answers one, and
 * `tests/zap-contract.test.ts` holds the two to the same answers. It starts
 * holding two chats: {@link SEEDED_CHAT}, the thread of the enquiry cire-api
 * seeds with a quote (`CIRE_ORGANISER.enquiries.quoted`), with the vendor's one
 * message in it, and {@link YEN_CHAT}, the open one's of the wedding in yen.
 *
 * `GET /__e2e/zap/chats` answers every chat it holds, with its members and
 * messages, for a flow to check. Anything else is a 404.
 */

export interface StandInMessage {
  readonly id: string;
  readonly senderProfileId: string;
  readonly body: string;
  readonly side: StandInSide;
  readonly createdAt: string;
}

/** The side of a chat a message was written from, as zap-api names them. */
export type StandInSide = "consumer" | "business";

export interface StandInChat {
  readonly id: string;
  readonly memberProfileIds: readonly string[];
  readonly createdByProfileId: string;
  readonly title: string | null;
  readonly messages: StandInMessage[];
}

const MAX_BODY_LENGTH = 8_000;
const MESSAGE_KEY = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The chat behind the seeded quoted enquiry (`zap_chat_id` on
 * `enq_e2e_strings` in `cire/api/src/db/setup.ts`): the vendor's reply, sent
 * the day before the suite clock starts.
 */
export const SEEDED_CHAT = {
  id: "chat_e2e_harbour_strings",
  vendorProfileId: "usr_e2e_harbour",
  coupleProfileId: "usr_dev_bootstrap_owner",
  message: "Thanks for getting in touch. We would love to play your ceremony; our quote follows.",
} as const;

/**
 * The chat behind the seeded open enquiry of the wedding that keeps its money
 * in yen (`zap_chat_id` on `enq_e2e_bower` in `cire/api/src/db/setup.ts`): the
 * couple's first message. The vendor in it is the listing's claimant, whose
 * organisation the dev profile is in too, so the dev profile joins the chat
 * with the first message it sends for the vendor.
 */
export const YEN_CHAT = {
  id: "chat_e2e_bower",
  vendorProfileId: "usr_e2e_bower",
  coupleProfileId: "usr_e2e_yuki",
  message: "Could you put a clear roof over sixty guests?",
} as const;

export interface ZapServer {
  readonly port: number;
  readonly chats: ReadonlyMap<string, StandInChat>;
  stop(): Promise<void>;
}

const refused = (status: number, error: string) => Response.json({ error }, { status });

const isId = (value: unknown): value is string => typeof value === "string" && value !== "";

const isSide = (value: unknown): value is StandInSide =>
  value === "consumer" || value === "business";

/** `now` is the suite clock in epoch ms; `seededAt` is when the seeded chats' messages were sent. */
export function startZapServer(port: number, now: () => number, seededAt: number): ZapServer {
  const chats = new Map<string, StandInChat>();
  const byKey = new Map<string, StandInMessage>();
  let chatSeq = 0;
  let messageSeq = 0;
  chats.set(SEEDED_CHAT.id, {
    id: SEEDED_CHAT.id,
    memberProfileIds: [SEEDED_CHAT.coupleProfileId, SEEDED_CHAT.vendorProfileId],
    createdByProfileId: SEEDED_CHAT.coupleProfileId,
    title: null,
    messages: [
      {
        id: "msg_e2e_seeded",
        senderProfileId: SEEDED_CHAT.vendorProfileId,
        body: SEEDED_CHAT.message,
        side: "business",
        createdAt: new Date(seededAt).toISOString(),
      },
    ],
  });
  chats.set(YEN_CHAT.id, {
    id: YEN_CHAT.id,
    memberProfileIds: [YEN_CHAT.coupleProfileId, YEN_CHAT.vendorProfileId],
    createdByProfileId: YEN_CHAT.coupleProfileId,
    title: null,
    messages: [
      {
        id: "msg_e2e_seeded_yen",
        senderProfileId: YEN_CHAT.coupleProfileId,
        body: YEN_CHAT.message,
        side: "consumer",
        createdAt: new Date(seededAt).toISOString(),
      },
    ],
  });

  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    idleTimeout: 255,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/__e2e/zap/chats") {
        return Response.json([...chats.values()]);
      }
      if (!url.pathname.startsWith("/internal/")) return new Response("not found", { status: 404 });
      if (!request.headers.get("authorization")?.startsWith("ARC ")) {
        return refused(401, "Unauthorized");
      }
      if (request.method === "POST" && url.pathname === "/internal/chats") {
        const body = (await request.json()) as {
          memberProfileIds?: unknown;
          createdByProfileId?: unknown;
          title?: string;
        };
        const members: unknown = body.memberProfileIds;
        if (
          !Array.isArray(members) ||
          members.length === 0 ||
          !members.every(isId) ||
          !isId(body.createdByProfileId)
        ) {
          return refused(422, "invalid_body");
        }
        const id = `chat_e2e_${++chatSeq}`;
        chats.set(id, {
          id,
          memberProfileIds: [...new Set(members)],
          createdByProfileId: body.createdByProfileId,
          title: body.title ?? null,
          messages: [],
        });
        return Response.json({ chatId: id }, { status: 201 });
      }
      const match = /^\/internal\/chats\/([^/]+)\/(members|messages)$/.exec(url.pathname);
      if (!match) return new Response("not found", { status: 404 });
      const chat = chats.get(decodeURIComponent(match[1]!));
      if (request.method === "GET" && match[2] === "messages") {
        if (!chat) return refused(404, "Chat not found");
        const limit = Math.max(1, Number(url.searchParams.get("limit") ?? "50"));
        return Response.json({ messages: chat.messages.toReversed().slice(0, limit) });
      }
      if (request.method === "POST" && match[2] === "members") {
        const body = (await request.json()) as { profileId?: unknown };
        if (!isId(body.profileId)) return refused(422, "invalid_body");
        if (!chat) return refused(404, "Chat not found");
        if (!chat.memberProfileIds.includes(body.profileId)) {
          chats.set(chat.id, {
            ...chat,
            memberProfileIds: [...chat.memberProfileIds, body.profileId],
          });
        }
        return Response.json({ member: true });
      }
      if (request.method === "POST") {
        const body = (await request.json()) as {
          senderProfileId?: unknown;
          body?: unknown;
          side?: unknown;
          key?: unknown;
        };
        if (
          !isId(body.senderProfileId) ||
          !isId(body.body) ||
          (body.side !== undefined && !isSide(body.side)) ||
          (body.key !== undefined && !(isId(body.key) && MESSAGE_KEY.test(body.key)))
        ) {
          return refused(422, "invalid_body");
        }
        if (!chat) return refused(404, "Chat not found");
        if (!chat.memberProfileIds.includes(body.senderProfileId)) {
          return refused(403, "Sender is not a chat member");
        }
        if (body.body.length > MAX_BODY_LENGTH) return refused(400, "Invalid request");
        const answer = (message: StandInMessage) =>
          Response.json(
            { messageId: message.id, createdAt: message.createdAt, body: message.body },
            { status: 201 },
          );
        const named = body.key && JSON.stringify([chat.id, body.senderProfileId, body.key]);
        const stored = named ? byKey.get(named) : undefined;
        if (stored) return answer(stored);
        const message: StandInMessage = {
          id: `msg_e2e_${++messageSeq}`,
          senderProfileId: body.senderProfileId,
          body: body.body,
          side:
            body.side ??
            (body.senderProfileId === chat.createdByProfileId ? "consumer" : "business"),
          createdAt: new Date(now()).toISOString(),
        };
        chat.messages.push(message);
        if (named) byKey.set(named, message);
        return answer(message);
      }
      return new Response("not found", { status: 404 });
    },
  });

  return { port: server.port ?? port, chats, stop: () => server.stop(true) };
}
