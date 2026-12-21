import type {
  DeletionRecordKind,
  DeletionRecordWriteResult,
} from "@shared/db-utils/deletion-records";
import type { ReplayOutcome } from "@shared/db-utils/deletion-replay";
import {
  BYTE_BUCKETS,
  createCounter,
  createHistogram,
  createUpDownCounter,
} from "@shared/observability/metrics";
import type { Result } from "@shared/observability/metrics";

const ZAP_METRICS = {
  chatsCreated: "zap.chats.created",
  chatsMembersAdded: "zap.chats.members.added",
  chatsMembersRemoved: "zap.chats.members.removed",
  messagesSent: "zap.messages.sent",
  messagesSentSize: "zap.messages.sent.size",
  messagesListed: "zap.messages.listed",
  wsConnections: "zap.ws.connections",
  wsMessagesDelivered: "zap.ws.messages.delivered",
  accessDenied: "zap.access.denied",
  accountErased: "zap.account.erased",
  deletionRecordWrites: "zap.deletion.record.writes",
  deletionReplayRecords: "zap.deletion.replay.records",
  internalRateLimited: "zap.internal.rate_limited",
  chatsRateLimited: "zap.chats.rate_limited",
} as const;

type ChatType = "dm" | "group" | "event";

type ChatsCreatedAttrs = {
  type: ChatType;
  result: Result;
};

type MemberAttrs = {
  result: Result;
};

type MessagesSentAttrs = {
  chat_type: ChatType;
  result: Result;
};

type MessagesSentSizeAttrs = {
  chat_type: ChatType;
};

type MessagesListedAttrs = {
  result_empty: "true" | "false";
};

type WsConnectionAttrs = {
  event: "open" | "close";
};

type WsDeliveredAttrs = {
  result: Result;
};

type AccessDeniedSurface = "chat" | "messages" | "members";
type AccessDeniedReason = "not_member" | "blocked" | "not_found" | "wrong_class";

type AccessDeniedAttrs = {
  surface: AccessDeniedSurface;
  reason: AccessDeniedReason;
};

/** An account erasure osn-api sent: done now, a repeat of one done, or failed. */
type AccountErasedAttrs = {
  result: "ok" | "repeat" | "error";
};

const chatsCreated = createCounter<ChatsCreatedAttrs>({
  name: ZAP_METRICS.chatsCreated,
  description: "Chats created by type and outcome",
  unit: "{chat}",
});

const chatsMembersAdded = createCounter<MemberAttrs>({
  name: ZAP_METRICS.chatsMembersAdded,
  description: "Members added to chats",
  unit: "{member}",
});

const chatsMembersRemoved = createCounter<MemberAttrs>({
  name: ZAP_METRICS.chatsMembersRemoved,
  description: "Members removed from chats",
  unit: "{member}",
});

const messagesSent = createCounter<MessagesSentAttrs>({
  name: ZAP_METRICS.messagesSent,
  description: "Messages sent by chat type and outcome",
  unit: "{message}",
});

const messagesSentSize = createHistogram<MessagesSentSizeAttrs>({
  name: ZAP_METRICS.messagesSentSize,
  description: "Ciphertext size distribution in bytes",
  unit: "By",
  boundaries: BYTE_BUCKETS,
});

const messagesListed = createCounter<MessagesListedAttrs>({
  name: ZAP_METRICS.messagesListed,
  description: "Message list queries",
  unit: "{query}",
});

const wsConnections = createUpDownCounter<WsConnectionAttrs>({
  name: ZAP_METRICS.wsConnections,
  description: "Active WebSocket connections gauge",
  unit: "{connection}",
});

const wsMessagesDelivered = createCounter<WsDeliveredAttrs>({
  name: ZAP_METRICS.wsMessagesDelivered,
  description: "WebSocket push deliveries",
  unit: "{delivery}",
});

const accessDenied = createCounter<AccessDeniedAttrs>({
  name: ZAP_METRICS.accessDenied,
  description: "Chat access denials — a spike signals probing",
  unit: "{denial}",
});

export const metricChatCreated = (type: ChatType, result: Result): void =>
  chatsCreated.inc({ type, result });

export const metricMemberAdded = (result: Result): void => chatsMembersAdded.inc({ result });

export const metricMemberRemoved = (result: Result): void => chatsMembersRemoved.inc({ result });

export const metricMessageSent = (
  chatType: ChatType,
  ciphertextBytes: number,
  result: Result,
): void => {
  messagesSent.inc({ chat_type: chatType, result });
  if (result === "ok") messagesSentSize.record(ciphertextBytes, { chat_type: chatType });
};

export const metricMessagesListed = (resultCount: number): void =>
  messagesListed.inc({ result_empty: resultCount === 0 ? "true" : "false" });

export const metricWsConnection = (event: "open" | "close"): void => wsConnections.inc({ event });

export const metricWsMessageDelivered = (result: Result): void =>
  wsMessagesDelivered.inc({ result });

export const metricAccessDenied = (
  surface: AccessDeniedSurface,
  reason: AccessDeniedReason,
): void => accessDenied.inc({ surface, reason });

const accountErased = createCounter<AccountErasedAttrs>({
  name: ZAP_METRICS.accountErased,
  description: "Account erasures osn-api's deletion fan-out sent to Zap",
  unit: "{account}",
});

export const metricAccountErased = (result: AccountErasedAttrs["result"]): void =>
  accountErased.inc({ result });

const deletionRecordWrites = createCounter<{
  kind: DeletionRecordKind;
  result: DeletionRecordWriteResult;
}>({
  name: ZAP_METRICS.deletionRecordWrites,
  description: "Records of account erasures written to the deletion-record bucket",
  unit: "{record}",
});

export const metricDeletionRecordWrite = (
  kind: DeletionRecordKind,
  result: DeletionRecordWriteResult,
): void => deletionRecordWrites.inc({ kind, result });

const deletionReplayRecords = createCounter<{
  kind: "account_erased";
  outcome: ReplayOutcome | "unreadable";
  dry_run: boolean;
}>({
  name: ZAP_METRICS.deletionReplayRecords,
  description: "Deletion records a replay after a database restore read, by what it did with each",
  unit: "{record}",
});

export const metricDeletionReplayRecord = (
  outcome: ReplayOutcome | "unreadable",
  dryRun: boolean,
): void => deletionReplayRecords.inc({ kind: "account_erased", outcome, dry_run: dryRun });

/** Bounded endpoint names for internal service-key rate limiting. */
export type ZapInternalRateLimitedEndpoint =
  | "register_service"
  | "revoke_service_key"
  | "arc_key_miss";

const internalRateLimited = createCounter<{ endpoint: ZapInternalRateLimitedEndpoint }>({
  name: ZAP_METRICS.internalRateLimited,
  description: "Internal service-key requests rejected by per-IP rate limiting",
  unit: "{rejection}",
});

/** Records a per-IP rate-limit refusal on an internal service-key route. */
export const metricInternalRateLimited = (endpoint: ZapInternalRateLimitedEndpoint): void =>
  internalRateLimited.inc({ endpoint });

/** Bounded endpoint names for chat route rate limiting. */
export type ZapChatRateLimitedEndpoint =
  | "list_chats"
  | "get_chat"
  | "create_chat"
  | "update_chat"
  | "get_members"
  | "add_member"
  | "remove_member"
  | "send_message"
  | "list_messages";

/** Bounded scope for chat route rate limiting. */
export type ZapRateLimitScope = "ip" | "user";

const chatsRateLimited = createCounter<{
  endpoint: ZapChatRateLimitedEndpoint;
  scope: ZapRateLimitScope;
}>({
  name: ZAP_METRICS.chatsRateLimited,
  description: "Chat requests rejected by per-IP or per-user rate limiting",
  unit: "{rejection}",
});

/** Records a per-IP or per-user rate-limit refusal on a chat route. */
export const metricChatRateLimited = (
  endpoint: ZapChatRateLimitedEndpoint,
  scope: ZapRateLimitScope,
): void => chatsRateLimited.inc({ endpoint, scope });
