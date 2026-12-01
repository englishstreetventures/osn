/**
 * Zap API domain metrics.
 *
 * Single source of truth — every counter/histogram for Zap lives here.
 * Services import the recording helpers (`metric*`) and call them at the
 * relevant points. Raw OTel instruments are never used.
 *
 * See `CLAUDE.md` "Observability" section for the full rules.
 */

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

/** Canonical metric name consts — grep-able, refactor-safe. */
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
} as const;

// ---------------------------------------------------------------------------
// Attribute shapes — bounded string-literal unions ONLY.
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Counters / histograms
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Public recording helpers — the ONLY way Zap code should emit metrics.
// ---------------------------------------------------------------------------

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
