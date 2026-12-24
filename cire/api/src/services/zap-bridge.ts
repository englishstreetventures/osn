import { importKeyFromJwk, signArcToken } from "@shared/crypto/jwk";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";

const ARC_ISSUER = "cire-api";
const ARC_AUDIENCE = "zap-api";
const ARC_SCOPE = "chat:c2b";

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
}

/** One message in a c2b chat, with `createdAt` already normalised to epoch ms. */
interface ChatMessage {
  id: string;
  senderProfileId: string;
  body: string;
  createdAt: number;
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
  sendC2bMessage(
    chatId: string,
    input: { senderProfileId: string; body: string },
  ): Promise<SentMessage>;
  listC2bMessages(
    chatId: string,
    opts?: { limit?: number; before?: number },
  ): Promise<ChatMessagePage>;
}

/**
 * zap-api refused a call on one chat for good: the chat is gone (404, 410), is
 * not a c2b chat (409), or the caller is not a member (403). Retrying the same
 * chat cannot succeed. Every other failure is a plain `Error`.
 */
export class ZapChatRejected extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ZapChatRejected";
  }
}

const CHAT_REJECTED_STATUSES = new Set([403, 404, 409, 410]);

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
    return {
      messageId: raw.messageId,
      createdAt: toEpochMs("createdAt" in raw ? raw.createdAt : undefined),
    };
  }
  throw malformed("POST /internal/chats/:id/messages", "no string `messageId`");
}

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
    chatScoped = false,
  ): Promise<T> {
    const token = await mint();
    const headers = new Headers({ authorization: `ARC ${token}` });
    if (body !== undefined) headers.set("content-type", "application/json");
    const res = await doFetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const message = `zap-api ${method} ${path} returned ${res.status}`;
      if (chatScoped && CHAT_REJECTED_STATUSES.has(res.status)) {
        throw new ZapChatRejected(res.status, message);
      }
      throw new Error(message);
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

    async sendC2bMessage(chatId, input) {
      return send(
        "POST",
        `/internal/chats/${encodeURIComponent(chatId)}/messages`,
        parseSentMessage,
        { senderProfileId: input.senderProfileId, body: input.body },
        true,
      );
    },

    async listC2bMessages(chatId, opts) {
      const params = new URLSearchParams();
      if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
      if (opts?.before !== undefined) params.set("before", String(opts.before));
      const qs = params.toString();
      const path = `/internal/chats/${encodeURIComponent(chatId)}/messages${qs ? `?${qs}` : ""}`;
      return send("GET", path, parseChatMessagePage, undefined, true);
    },
  };
}

/**
 * Builds a {@link ZapChatClient} from raw env material (JWK string + kid +
 * base URL), importing the ES256 private key. Returns `null` when:
 * - any of `zapApiUrl` / `arcPrivateKeyJwk` / `arcKeyId` is absent, or
 * - the JWK string is present but corrupt / invalid.
 *
 * A `null` return disables the vendor-enquiry chat feature (the route answers
 * 503) instead of crashing boot — mirrors `createAccountResolverFromEnv` and
 * `createHandleResolverFromEnv` in `osn-bridge.ts`. A malformed secret once
 * took down the whole organiser dashboard; this guard prevents that recurrence.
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
