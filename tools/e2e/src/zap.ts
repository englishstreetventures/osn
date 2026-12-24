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
 *    with the members and title cire-api asked for;
 *  - `POST /internal/chats/:id/messages` — a message, `msg_e2e_<n>`, at the
 *    suite clock's time;
 *  - `GET /internal/chats/:id/messages` — the chat's messages, oldest first.
 *
 * A chat it does not hold is a 404, as zap-api answers one. It starts holding
 * two chats: {@link SEEDED_CHAT}, the thread of the enquiry cire-api seeds
 * with a quote (`CIRE_ORGANISER.enquiries.quoted`), with the vendor's one
 * message in it, and {@link YEN_CHAT}, the open one's of the wedding in yen.
 *
 * `GET /__e2e/zap/chats` answers every chat it holds, with its members and
 * messages, for a flow to check. Anything else is a 404.
 */

export interface StandInMessage {
  readonly id: string;
  readonly senderProfileId: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface StandInChat {
  readonly id: string;
  readonly memberProfileIds: readonly string[];
  readonly createdByProfileId: string;
  readonly title: string | null;
  readonly messages: StandInMessage[];
}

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
 * couple's first message.
 */
export const YEN_CHAT = {
  id: "chat_e2e_bower",
  vendorProfileId: "usr_dev_bootstrap_owner",
  coupleProfileId: "usr_e2e_yuki",
  message: "Could you put a clear roof over sixty guests?",
} as const;

export interface ZapServer {
  readonly port: number;
  readonly chats: ReadonlyMap<string, StandInChat>;
  stop(): Promise<void>;
}

const notFound = () => Response.json({ error: "chat_not_found" }, { status: 404 });

/** `now` is the suite clock in epoch ms; `seededAt` is when the seeded chats' messages were sent. */
export function startZapServer(port: number, now: () => number, seededAt: number): ZapServer {
  const chats = new Map<string, StandInChat>();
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
        createdAt: new Date(seededAt).toISOString(),
      },
    ],
  });

  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/__e2e/zap/chats") {
        return Response.json([...chats.values()]);
      }
      if (!url.pathname.startsWith("/internal/")) return new Response("not found", { status: 404 });
      if (!request.headers.get("authorization")?.startsWith("ARC ")) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      if (request.method === "POST" && url.pathname === "/internal/chats") {
        const body = (await request.json()) as {
          memberProfileIds?: string[];
          createdByProfileId?: string;
          title?: string;
        };
        if (!Array.isArray(body.memberProfileIds) || typeof body.createdByProfileId !== "string") {
          return Response.json({ error: "invalid_body" }, { status: 400 });
        }
        const id = `chat_e2e_${++chatSeq}`;
        chats.set(id, {
          id,
          memberProfileIds: body.memberProfileIds,
          createdByProfileId: body.createdByProfileId,
          title: body.title ?? null,
          messages: [],
        });
        return Response.json({ chatId: id }, { status: 201 });
      }
      const match = /^\/internal\/chats\/([^/]+)\/messages$/.exec(url.pathname);
      if (!match) return new Response("not found", { status: 404 });
      const chat = chats.get(decodeURIComponent(match[1]!));
      if (!chat) return notFound();
      if (request.method === "GET") {
        const limit = Number(url.searchParams.get("limit") ?? "50");
        return Response.json({ messages: chat.messages.slice(-Math.max(1, limit)) });
      }
      if (request.method === "POST") {
        const body = (await request.json()) as { senderProfileId?: string; body?: string };
        if (typeof body.senderProfileId !== "string" || typeof body.body !== "string") {
          return Response.json({ error: "invalid_body" }, { status: 400 });
        }
        const message: StandInMessage = {
          id: `msg_e2e_${++messageSeq}`,
          senderProfileId: body.senderProfileId,
          body: body.body,
          createdAt: new Date(now()).toISOString(),
        };
        chat.messages.push(message);
        return Response.json(
          { messageId: message.id, createdAt: message.createdAt },
          { status: 201 },
        );
      }
      return new Response("not found", { status: 404 });
    },
  });

  return { port: server.port ?? port, chats, stop: () => server.stop(true) };
}
