import {
  MAX_MESSAGE_LENGTH,
  ZapCallFailed,
  type ZapChatClient,
  ZapChatRejected,
} from "../../src/services/zap-bridge";

/** Which side a message was sent from, as zap-api stores it. */
export type FakeZapSide = "consumer" | "business";

/** A message in a {@link fakeZapChats} chat, as zap-api lists it. */
export interface FakeZapMessage {
  id: string;
  senderProfileId: string;
  body: string;
  createdAt: number;
  side: FakeZapSide;
}

/** What the reply and quote routes refuse as a message's `key`. */
export const BAD_KEYS: readonly unknown[] = ["", "a".repeat(65), "a b", "a.b", "é", "a\n", 7, null];

interface PostedMessage {
  chatId: string;
  senderProfileId: string;
  body: string;
  side: FakeZapSide;
}

/**
 * zap-api's business chats in memory, behind the client cire-api calls. A chat
 * it does not hold answers 404, a sender outside the chat 403 and a message past
 * the limit 400, as zap-api answers them, and a key a sender has used in the chat
 * answers the message stored under it. Lists are newest first.
 */
export function fakeZapChats() {
  const membersByChat = new Map<string, Set<string>>();
  const messagesByChat = new Map<string, FakeZapMessage[]>();
  const calls: Array<"provision" | "join" | "send" | "list"> = [];
  const provisions: Array<{
    memberProfileIds: string[];
    createdByProfileId: string;
    title?: string;
  }> = [];
  const posted: PostedMessage[] = [];
  const listed: Array<{ chatId: string; limit: number | undefined }> = [];
  const byKey = new Map<string, FakeZapMessage>();
  const keys: Array<string | undefined> = [];
  let chatSeq = 0;
  let messageSeq = 0;

  const hold = (chatId: string, memberProfileIds: readonly string[]): void => {
    membersByChat.set(chatId, new Set(memberProfileIds));
    messagesByChat.set(chatId, []);
  };
  const forget = (chatId: string): void => {
    membersByChat.delete(chatId);
    messagesByChat.delete(chatId);
  };
  const membersOf = (chatId: string): Set<string> => {
    const members = membersByChat.get(chatId);
    if (!members) throw new ZapChatRejected(404, "the fake zap-api returned 404");
    return members;
  };

  const client: ZapChatClient = {
    async provisionC2bChat(input) {
      calls.push("provision");
      provisions.push(input);
      const chatId = `chat_${++chatSeq}`;
      hold(chatId, input.memberProfileIds);
      return { chatId };
    },
    async addC2bMember(chatId, profileId) {
      calls.push("join");
      membersOf(chatId).add(profileId);
    },
    async sendC2bMessage(chatId, input) {
      calls.push("send");
      if (!membersOf(chatId).has(input.senderProfileId)) {
        throw new ZapChatRejected(403, "the fake zap-api returned 403");
      }
      if (input.body.length > MAX_MESSAGE_LENGTH) {
        throw new ZapCallFailed(400, "the fake zap-api returned 400");
      }
      const { key, ...sent } = input;
      keys.push(key);
      const named = key && JSON.stringify([chatId, input.senderProfileId, key]);
      const stored = named ? byKey.get(named) : undefined;
      if (stored) {
        return { messageId: stored.id, createdAt: stored.createdAt, body: stored.body };
      }
      posted.push({ chatId, ...sent });
      messageSeq += 1;
      const message = {
        id: `msg_${messageSeq}`,
        createdAt: 1_700_000_000_000 + messageSeq * 1000,
        ...sent,
      };
      if (named) byKey.set(named, message);
      messagesByChat.get(chatId)!.push(message);
      return { messageId: message.id, createdAt: message.createdAt, body: message.body };
    },
    async listC2bMessages(chatId, opts) {
      calls.push("list");
      listed.push({ chatId, limit: opts?.limit });
      membersOf(chatId);
      return { messages: messagesByChat.get(chatId)!.toReversed().slice(0, opts?.limit) };
    },
  };

  return {
    client,
    calls,
    provisions,
    posted,
    keys,
    listed,
    membersByChat,
    messagesByChat,
    hold,
    forget,
  };
}
