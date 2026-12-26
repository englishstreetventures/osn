import { importKeyFromJwk, signArcToken } from "@shared/crypto/jwk";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";

const ARC_ISSUER = "cire-api";
const ARC_AUDIENCE = "zap-api";
const ARC_SCOPE = "chat:c2b";

const ZAP_CALL_TIMEOUT_MS = 5_000;

/** The most characters zap-api takes in one message (`MAX_BODY_LENGTH`, `zap/api/src/lib/limits.ts`). */
export const MAX_MESSAGE_LENGTH = 8_000;

function toEpochMs(value: unknown): number {
  if (typeof value === "number") return value;
  const parsed = isoToEpochMilliseconds(String(value));
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** A chat zap-api has just provisioned for a vendor enquiry. */
export interface ProvisionedChat {
  chatId: string;
}

/** The receipt for one message this bridge posted, with `createdAt` in epoch ms. */
export interface SentMessage {
  messageId: string;
  createdAt: number;
  /** The words the chat holds: for a repeat, those of the first send under its key. Absent when zap did not say. */
  body?: string;
}

/** The side of a c2b chat a message was written from: zap's `consumer` is the couple, `business` the vendor. */
export type ZapMessageSide = "consumer" | "business";

/** One message in a c2b chat, with `createdAt` already normalised to epoch ms. */
interface ChatMessage {
  id: string;
  senderProfileId: string;
  body: string;
  createdAt: number;
  /** Null when zap sent no side, or one this bridge does not know. */
  side: ZapMessageSide | null;
}

/** One page of c2b chat history. */
export interface ChatMessagePage {
  messages: ChatMessage[];
}

interface ProvisionC2bChatRequest {
  class: "c2b";
  memberProfileIds: string[];
  createdByProfileId: string;
  title?: string;
}

export interface ZapChatClient {
  provisionC2bChat(input: {
    memberProfileIds: string[];
    createdByProfileId: string;
    title?: string;
  }): Promise<ProvisionedChat>;
  /** Adds one member to a chat. Someone already in it is left as they are. */
  addC2bMember(chatId: string, profileId: string): Promise<void>;
  /**
   * Posts one message. A `key` names it for its sender in this chat: sent again
   * under the same one, it is stored once, and the answer is the stored message.
   */
  sendC2bMessage(
    chatId: string,
    input: {
      senderProfileId: string;
      body: string;
      side: ZapMessageSide;
      key?: string | undefined;
    },
  ): Promise<SentMessage>;
  listC2bMessages(
    chatId: string,
    opts?: { limit?: number; before?: number },
  ): Promise<ChatMessagePage>;
}

/** zap-api answered a call with an error `status`. A call that got no answer fails with whatever `fetch` threw. */
export class ZapCallFailed extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ZapCallFailed";
  }
}

/**
 * zap-api refused a call on one chat for good: the chat is gone (404, 410), is
 * not a c2b chat (409), or the sender is not a member (403). Retrying the same
 * call on the same chat cannot succeed. A sender who is not a member can be
 * added and then send. A 404 is one of these only when zap-api says the chat is
 * what it could not find: a zap-api with no such route answers 404 too, and so
 * does a `ZAP_API_URL` that is not zap-api's.
 */
export class ZapChatRejected extends ZapCallFailed {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "ZapChatRejected";
  }
}

const CHAT_REJECTED_STATUSES = new Set([403, 404, 409, 410]);

const CHAT_NOT_FOUND = "Chat not found";

type RefusesChat = (res: Response) => boolean | Promise<boolean>;

const neverRefusesChat: RefusesChat = () => false;

const refusesChat: RefusesChat = async (res) => {
  if (res.status !== 404) return CHAT_REJECTED_STATUSES.has(res.status);
  const body: unknown = await res.json().catch(() => null);
  return isObject(body) && "error" in body && body.error === CHAT_NOT_FOUND;
};

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function malformed(endpoint: string, what: string): Error {
  return new Error(`zap-api ${endpoint} response is malformed: ${what}`);
}

function parseProvisionedChat(raw: unknown): ProvisionedChat {
  if (isObject(raw) && "chatId" in raw && typeof raw.chatId === "string") {
    return { chatId: raw.chatId };
  }
  throw malformed("POST /internal/chats", "no string `chatId`");
}

function parseSentMessage(raw: unknown): SentMessage {
  if (isObject(raw) && "messageId" in raw && typeof raw.messageId === "string") {
    const sent: SentMessage = {
      messageId: raw.messageId,
      createdAt: toEpochMs("createdAt" in raw ? raw.createdAt : undefined),
    };
    if ("body" in raw && typeof raw.body === "string") sent.body = raw.body;
    return sent;
  }
  throw malformed("POST /internal/chats/:id/messages", "no string `messageId`");
}

const parseSide = (side: unknown): ZapMessageSide | null =>
  side === "consumer" || side === "business" ? side : null;

function parseChatMessage(raw: unknown, endpoint: string): ChatMessage {
  if (
    isObject(raw) &&
    "id" in raw &&
    typeof raw.id === "string" &&
    "senderProfileId" in raw &&
    typeof raw.senderProfileId === "string" &&
    "body" in raw &&
    typeof raw.body === "string"
  ) {
    return {
      id: raw.id,
      senderProfileId: raw.senderProfileId,
      body: raw.body,
      createdAt: toEpochMs("createdAt" in raw ? raw.createdAt : undefined),
      side: parseSide("side" in raw ? raw.side : undefined),
    };
  }
  throw malformed(endpoint, "a message is missing `id`, `senderProfileId` or `body`");
}

function parseChatMessagePage(raw: unknown): ChatMessagePage {
  const endpoint = "GET /internal/chats/:id/messages";
  if (isObject(raw) && "messages" in raw && Array.isArray(raw.messages)) {
    const wire: unknown[] = raw.messages;
    return { messages: wire.map((entry) => parseChatMessage(entry, endpoint)) };
  }
  throw malformed(endpoint, "no `messages` array");
}

interface ZapChatClientConfig {
  /** Base URL of zap-api (trailing slash is trimmed automatically). */
  zapApiUrl: string;
  /** cire-api's ARC signing key, already imported from its JWK. */
  arcPrivateKey: CryptoKey;
  /** The `kid` matching the public key registered with zap-api. */
  arcKeyId: string;
  /**
   * Injectable fetch implementation — exists ONLY for tests. Production code
   * passes nothing and the client calls the global `fetch`, read on each call;
   * the module comment in `osn-bridge.ts` says what that call carries.
   */
  fetchImpl?: typeof fetch;
}

export function createZapChatClient(config: ZapChatClientConfig): ZapChatClient {
  const base = config.zapApiUrl.replace(/\/+$/, "");
  const doFetch: (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => Promise<Response> = config.fetchImpl ?? ((input, init) => fetch(input, init));

  async function mint(): Promise<string> {
    return signArcToken(config.arcPrivateKey, {
      iss: ARC_ISSUER,
      aud: ARC_AUDIENCE,
      scope: ARC_SCOPE,
      kid: config.arcKeyId,
    });
  }

  async function send<T>(
    method: "GET" | "POST",
    path: string,
    parse: (raw: unknown) => T,
    body?: unknown,
    refusedForGood: RefusesChat = neverRefusesChat,
  ): Promise<T> {
    const token = await mint();
    const headers = new Headers({ authorization: `ARC ${token}` });
    if (body !== undefined) headers.set("content-type", "application/json");
    const res = await doFetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(ZAP_CALL_TIMEOUT_MS),
    });
    if (!res.ok) {
      const message = `zap-api ${method} ${path} returned ${res.status}`;
      if (await refusedForGood(res)) throw new ZapChatRejected(res.status, message);
      throw new ZapCallFailed(res.status, message);
    }
    const payload: unknown = await res.json();
    return parse(payload);
  }

  return {
    async provisionC2bChat(input) {
      const body: ProvisionC2bChatRequest = {
        class: "c2b",
        memberProfileIds: input.memberProfileIds,
        createdByProfileId: input.createdByProfileId,
      };
      if (input.title !== undefined) body.title = input.title;
      return send("POST", "/internal/chats", parseProvisionedChat, body);
    },

    async addC2bMember(chatId, profileId) {
      await send(
        "POST",
        `/internal/chats/${encodeURIComponent(chatId)}/members`,
        () => undefined,
        { profileId },
        refusesChat,
      );
    },

    async sendC2bMessage(chatId, input) {
      return send(
        "POST",
        `/internal/chats/${encodeURIComponent(chatId)}/messages`,
        parseSentMessage,
        {
          senderProfileId: input.senderProfileId,
          body: input.body,
          side: input.side,
          key: input.key,
        },
        refusesChat,
      );
    },

    async listC2bMessages(chatId, opts) {
      const params = new URLSearchParams();
      if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
      if (opts?.before !== undefined) params.set("before", String(opts.before));
      const qs = params.toString();
      const path = `/internal/chats/${encodeURIComponent(chatId)}/messages${qs ? `?${qs}` : ""}`;
      return send("GET", path, parseChatMessagePage, undefined, refusesChat);
    },
  };
}

/**
 * Builds a {@link ZapChatClient} from raw env material (JWK string + kid +
 * base URL), importing the ES256 private key. Returns `null` when:
 * - any of `zapApiUrl` / `arcPrivateKeyJwk` / `arcKeyId` is absent, or
 * - the JWK string is present but corrupt / invalid.
 *
 * A `null` return disables vendor chat (a new enquiry waits for the daily run,
 * and a thread's routes answer 503) instead of crashing boot, as
 * `createAccountResolverFromEnv` and `createHandleResolverFromEnv` do in
 * `osn-bridge.ts`. A malformed secret once took down the whole organiser
 * dashboard; this guard prevents that recurrence.
 *
 * Reuses cire-api's existing ARC key env vars (`CIRE_API_ARC_PRIVATE_KEY` /
 * `CIRE_API_ARC_KEY_ID`) — no new key env vars are introduced.
 */
export async function createZapChatClientFromEnv(env: {
  zapApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<ZapChatClient | null> {
  if (!env.zapApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) {
    return null;
  }
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return null;
  return createZapChatClient({
    zapApiUrl: env.zapApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}
