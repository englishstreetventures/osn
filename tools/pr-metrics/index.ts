#!/usr/bin/env bun

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { posix } from "node:path";

import { compactTokens, humanDuration } from "./format.ts";

/** 4: `interaction.corrective_turns` counts only the prompts a person sent while
 * the agent was still working; before 4 it counted every human turn after the
 * session's first tool call, and readers treat an older card's count as
 * unknown. Also from 4, a pull request that links no issue in this repository
 * sums the ratings of the tracker issues it closes into `complexity.declared`;
 * before 4 it recorded `not-fetched`. 3: `complexity.declared` is the sum of the
 * ratings of every issue in this repository the pull request closes, and
 * `complexity.issues` counts them. A card before version 3 has one issue's
 * rating in `declared`. */
export const SCHEMA_VERSION = 4;

/**
 * Gaps longer than this are somebody making lunch, not an agent working.
 * `span_seconds` keeps the raw first-to-last figure; `active_seconds` sums
 * per-message gaps with each one capped here, which is the closest this data
 * gets to Claude Code's own `claude_code.active_time.total` OTel metric.
 */
export const IDLE_CAP_SECONDS = 300;

/**
 * USD per million tokens, `[input, output]`. Cache writes bill at 1.25x input
 * (2x for the 1h TTL) and cache reads at 0.1x input.
 *
 * These are list API rates and this repository's work runs on a subscription,
 * so the figure they produce is not a bill. It is a comparable unit of effort
 * across models — which is the only thing a card needs it for. The field is
 * named `usd_equivalent` everywhere for that reason.
 */
export const MODEL_RATES = {
  "claude-opus-5-6": [4, 20],
  "claude-opus-5-5": [4, 20],
  "claude-opus-5": [5, 25],
  "claude-opus-4-8": [5, 25],
  "claude-opus-4-7": [5, 25],
  "claude-opus-4-6": [5, 25],
  "claude-sonnet-5-6": [2, 10],
  "claude-sonnet-5-5": [2, 10],
  "claude-sonnet-5": [2, 10],
  "claude-sonnet-4-6": [3, 15],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-haiku-4-5": [1, 5],
  "claude-fable-5": [10, 50],
  "claude-fable-5-1": [10, 50],
} as const satisfies Record<string, readonly [number, number]>;

export type PricedModel = keyof typeof MODEL_RATES;

const MODEL_SNAPSHOT_SUFFIX = /-\d{8}$/;

/**
 * The rate-table key for a model name, or `null` when the table has no entry.
 *
 * `Object.hasOwn`, never `key in MODEL_RATES` — the house rule in CLAUDE.md,
 * and here it guards a real defect rather than a hypothetical one. Model names
 * arrive from a transcript this script did not write, and `in` walks the
 * prototype chain: `MODEL_RATES["constructor"]` returns `Object`'s constructor,
 * which then destructures to `[undefined, undefined]` and prices the whole card
 * as `NaN`. `hasOwn` sees only the table's own entries.
 */
export function rateKeyFor(model: string): PricedModel | null {
  const bare = model.replace(MODEL_SNAPSHOT_SUFFIX, "");

  return Object.hasOwn(MODEL_RATES, bare) ? (bare as PricedModel) : null;
}

export function isPricedModel(model: string): boolean {
  return rateKeyFor(model) !== null;
}

const CACHE_WRITE_5M_MULTIPLIER = 1.25;
const CACHE_WRITE_1H_MULTIPLIER = 2;
const CACHE_READ_MULTIPLIER = 0.1;

function cacheReadMultiplierFor(key: PricedModel): number {
  return key === "claude-opus-5-6" || key === "claude-sonnet-5-6" ? 0.05 : CACHE_READ_MULTIPLIER;
}

export interface TokenTotals {
  input: number;
  output: number;
  thinking: number;
  cache_write_5m: number;
  cache_write_1h: number;
  cache_read: number;
}

export interface Bucket {
  tokens: TokenTotals;
  usd_equivalent: number;
  messages: number;
}

/**
 * The subset of a transcript record this script reads.
 *
 * Every field is optional because these records are external payloads written
 * by a different program at a version this script does not control. A missing
 * field has to mean "absent" rather than throwing, so that one malformed line
 * in a megabyte of transcript costs one message rather than the whole card.
 */
export interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation?: {
    ephemeral_1h_input_tokens?: number;
    ephemeral_5m_input_tokens?: number;
  };
  output_tokens_details?: { thinking_tokens?: number };
}

/** The tool-call arguments this script looks at; a tool_use carries many more. */
export interface ToolUseInput {
  skill?: string;
  subagent_type?: string;
  file_path?: string;
  command?: string;
  /** The dispatch prompt. Carries the `TASK-BRANCH:` marker that
   * `resolveDispatchBranch` reads. */
  prompt?: string;
}

export interface ContentBlock {
  type?: string;
  name?: string;
  /** Present on `tool_use` blocks; pairs with a subagent's `meta.toolUseId`. */
  id?: string;
  input?: ToolUseInput;
}

export interface SessionRecord {
  type?: string;
  sessionId?: string;
  gitBranch?: string;
  cwd?: string;
  /** Stable per API call. The dedupe key: one conversation is sometimes
   * written into two session files, and both copies carry this. */
  requestId?: string;
  uuid?: string;
  timestamp?: string;
  isSidechain?: boolean;
  /** Set on records the harness injects into the conversation, never on a typed prompt. */
  isMeta?: boolean;
  isCompactSummary?: boolean;
  effort?: string;
  /** How this session was started. `cli` is a person at a terminal; an `sdk-*`
   * value is a session some program drove, and the prompts in one were written
   * by that program rather than typed. Absent on transcripts written before the
   * field existed. */
  entrypoint?: string;
  message?: {
    role?: string;
    model?: string;
    content?: string | ContentBlock[];
    usage?: RawUsage;
  };
  attachment?: {
    type?: string;
    prompt?: string;
    /** On a `queued_command`: `prompt` for typed text, `task-notification`
     * for a background task's report. Absent on older transcripts. */
    commandMode?: string;
    /** On a `queued_command`: who sent it. `human` is a person;
     * `task-notification`, `peer` and `coordinator` are the harness or another
     * agent. Absent on older transcripts. */
    origin?: { kind?: string };
    /** Set by the harness on a queued prompt a person typed. */
    humanTurn?: boolean;
  };
}

export function emptyTokens(): TokenTotals {
  return {
    input: 0,
    output: 0,
    thinking: 0,
    cache_write_5m: 0,
    cache_write_1h: 0,
    cache_read: 0,
  };
}

function emptyBucket(): Bucket {
  return { tokens: emptyTokens(), usd_equivalent: 0, messages: 0 };
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Pull the six token counts out of one `usage` object.
 *
 * `cache_creation_input_tokens` is the total and `cache_creation` splits it by
 * TTL. The two bill at different multipliers, so the split is what gets
 * stored; when the breakdown is absent (older transcripts) the whole amount is
 * treated as 5m, which is the cheaper of the two and so under-reports rather
 * than inflates.
 */
export function readUsage(usage: RawUsage | undefined): TokenTotals {
  if (!usage) return emptyTokens();

  const totalCacheWrite = num(usage.cache_creation_input_tokens);
  const oneHour = num(usage.cache_creation?.ephemeral_1h_input_tokens);

  return {
    input: num(usage.input_tokens),
    output: num(usage.output_tokens),
    thinking: num(usage.output_tokens_details?.thinking_tokens),
    cache_write_5m: Math.max(0, totalCacheWrite - oneHour),
    cache_write_1h: oneHour,
    cache_read: num(usage.cache_read_input_tokens),
  };
}

export function addTokens(into: TokenTotals, from: TokenTotals): void {
  into.input += from.input;
  into.output += from.output;
  into.thinking += from.thinking;
  into.cache_write_5m += from.cache_write_5m;
  into.cache_write_1h += from.cache_write_1h;
  into.cache_read += from.cache_read;
}

/**
 * Cost of one message's tokens at its model's rates.
 *
 * An unknown model — one released after this table was written — rates at zero
 * rather than guessing. A card that under-reports a new model is recoverable
 * from the raw token counts, which are always stored; one that invents a rate
 * is not, because nothing downstream can tell the invented figure from a real
 * one. `unpricedModels` on the card names them so the gap is visible.
 */
export function costOf(tokens: TokenTotals, model: string): number {
  const key = rateKeyFor(model);

  if (key === null) return 0;

  const [inputRate, outputRate] = MODEL_RATES[key];
  const cacheReadMultiplier = cacheReadMultiplierFor(key);

  return (
    (tokens.input * inputRate +
      tokens.output * outputRate +
      tokens.cache_write_5m * inputRate * CACHE_WRITE_5M_MULTIPLIER +
      tokens.cache_write_1h * inputRate * CACHE_WRITE_1H_MULTIPLIER +
      tokens.cache_read * inputRate * cacheReadMultiplier) /
    1_000_000
  );
}

const EDIT_TOOLS = new Set(["Edit", "Write", "NotebookEdit", "MultiEdit"]);

/**
 * A shell command that writes to a file in the working tree.
 *
 * Counting only `Edit` and `Write` was a real defect, not a gap: this
 * repository's own agent instructions tell agents to make file changes "with
 * sed, heredocs, or short scripts, rather than using the dedicated Read, Edit,
 * or Write tools". In the first 34 cards, 15 pull requests changed real source
 * with **zero** `Edit` calls — so the first-edit boundary never moved and every
 * one of them reported that 100% of its tokens went on exploration. The
 * per-package exploration ranking was then sorted by which branches happened to
 * avoid the Edit tool, which is not a fact about anything.
 *
 * Deliberately conservative — a false positive here moves the boundary too
 * early and under-reports exploration, which is the more misleading direction.
 * `>` and `>>` must name a real path, so `2>&1` and `>/dev/null` do not count.
 * A heredoc feeding an interpreter that writes files from inside the script
 * (`python3 - <<'PY' … open(p,"w") … PY`) is still missed; there is no honest
 * way to see that from the command line alone, and `null` handles it.
 */
export function isFileWritingCommand(command: string): boolean {
  if (/\bsed\s+(-[a-zA-Z]*i|--in-place)\b/.test(command)) return true;
  if (/\btee\s+(?!\/dev\/null)[^\s|;&]+/.test(command)) return true;
  if (/\b(?:mv|cp|install)\s+[^\s|;&]+\s+[^\s|;&]+/.test(command)) return true;

  return /(?<![0-9&])>>?\s*(?!\/dev\/null\b)(?!&)[\w./~$-]*[\w.-]/.test(command);
}

function isEditingUse(use: ToolUse): boolean {
  if (EDIT_TOOLS.has(use.name)) return true;

  return use.name === "Bash" && typeof use.input.command === "string"
    ? isFileWritingCommand(use.input.command)
    : false;
}

interface ToolUse {
  name: string;
  input: ToolUseInput;
}

function toolUses(record: SessionRecord): ToolUse[] {
  const content = record.message?.content;
  if (!Array.isArray(content)) return [];

  const uses: ToolUse[] = [];
  for (const block of content) {
    if (block !== null && typeof block === "object" && block.type === "tool_use") {
      uses.push({ name: block.name ?? "", input: block.input ?? {} });
    }
  }

  return uses;
}

/**
 * A user record that is a real instruction from the person, not machinery.
 *
 * Transcripts carry a lot of synthetic user turns: tool results, hook output,
 * system reminders, slash-command envelopes. All of those arrive as
 * `role: "user"`. Counting them would make every session look like a
 * conversation and destroy `user_turns` as a measure of how much steering the
 * work needed — which is the one number in the card that measures the prompt
 * rather than the agent. Plain strings that do not open with a tag are the
 * conservative test: it misses a genuine turn that happens to start with `<`
 * and admits none of the machinery.
 */
export function isHumanTurn(record: SessionRecord): boolean {
  return humanTurnText(record) !== null;
}

/**
 * The text of a human instruction, or `null` if this record is not one.
 *
 * Two shapes carry a real prompt:
 *
 *   - `type: "user"` with string content — a prompt typed at an idle session.
 *   - `type: "attachment"` with `attachment.type === "queued_command"` — a
 *     prompt typed *while the agent was working*.
 *
 * The second shape never appears as a `user` record, and it is the whole of
 * what `corrective_turns` counts. Background task reports, subagent hand-backs
 * and harness notices arrive in it too, so a queued record is a person's only
 * when {@link queuedByPerson} says the harness labelled it so.
 *
 * Both shapes are then filtered the same way, by {@link humanText} for a
 * machine record wearing a prompt's clothes and by {@link isMachineDriven} for
 * a whole session a program started. A turn survives only if a person could
 * have typed it.
 */
export function humanTurnText(record: SessionRecord): string | null {
  if (record.isSidechain) return null;
  if (isMachineDriven(record)) return null;

  if (record.type === "attachment" && record.attachment?.type === "queued_command") {
    return queuedByPerson(record.attachment) ? humanText(record.attachment.prompt) : null;
  }

  if (record.type !== "user") return null;
  if (record.isMeta) return null;

  const content = record.message?.content;

  return typeof content === "string" ? humanText(content) : null;
}

function humanText(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("<")) return null;

  if (MACHINE_PREFIX.test(trimmed)) return null;

  return trimmed;
}

const MACHINE_PREFIX =
  /^(?:Another Claude session sent a message:\s*)?<(?:agent-message|task-notification)\b/;

const KNOWN_QUEUE_ORIGINS = new Set(["human", "task-notification", "peer", "coordinator"]);

function queuedByPerson(attachment: NonNullable<SessionRecord["attachment"]>): boolean {
  if (attachment.humanTurn === true) return true;
  if (attachment.origin) return attachment.origin.kind === "human";

  return attachment.commandMode === undefined || attachment.commandMode === "prompt";
}

/**
 * The senders of main-thread queued records that {@link queuedByPerson}
 * dropped only because it did not know them, each named once.
 *
 * Those records count nowhere, so a harness that starts labelling a person's
 * prompt with a new kind would make every card read no interruptions. A
 * non-empty answer is the CLI's cue to warn.
 */
export function unknownQueuedOrigins(records: SessionRecord[]): string[] {
  const kinds = new Set<string>();

  for (const record of records) {
    const attachment = record.attachment;
    if (record.isSidechain || attachment?.type !== "queued_command") continue;
    if (attachment.humanTurn === true || !attachment.origin) continue;

    const kind = attachment.origin.kind ?? "(none)";
    if (!KNOWN_QUEUE_ORIGINS.has(kind)) kinds.add(kind);
  }

  return [...kinds].toSorted();
}

function isMachineDriven(record: SessionRecord): boolean {
  return record.entrypoint?.startsWith("sdk") ?? false;
}

export function isCompactionCommand(record: SessionRecord): boolean {
  if (record.isCompactSummary) return true;

  const content = record.message?.content;

  return typeof content === "string" && content.includes("<command-name>/compact</command-name>");
}

const BUILTIN_COMMANDS = new Set([
  "add-dir",
  "agents",
  "clear",
  "compact",
  "config",
  "context",
  "cost",
  "doctor",
  "exit",
  "export",
  "help",
  "init",
  "login",
  "logout",
  "mcp",
  "memory",
  "model",
  "plugin",
  "pr-comments",
  "release-notes",
  "resume",
  "review",
  "status",
  "terminal-setup",
  "vim",
]);

const COMMAND_NAME = /<command-name>\/?([^<]+)<\/command-name>/g;

/**
 * Skills invoked as `/name` rather than through the `Skill` tool.
 *
 * Both routes are real invocations and both belong in the histogram, so a
 * skill used once each way counts twice — unlike a queued prompt echoed as a
 * user record, which is one instruction seen twice and is collapsed.
 *
 * Worth knowing before reading the output: this fixes an undercount, not the
 * headline. Across every transcript in this repository the `<command-name>`
 * records are overwhelmingly built-ins — `/compact` fifteen times, `/config`
 * and `/clear` five each — and `/prep-pr` never appears among them at all.
 * Skill usage really is as low as the cards said it was.
 */
export function skillCommandsIn(record: SessionRecord): string[] {
  const content = record.message?.content;
  if (typeof content !== "string") return [];

  const found: string[] = [];
  for (const match of content.matchAll(COMMAND_NAME)) {
    const name = match[1].trim();
    if (name && !BUILTIN_COMMANDS.has(name)) found.push(name);
  }

  return found;
}

function firstOfResponse(record: SessionRecord, seen: Set<string>): boolean {
  const id = record.requestId;
  if (typeof id !== "string") return true;
  if (seen.has(id)) return false;

  seen.add(id);

  return true;
}

export interface SpendSummary {
  usd_equivalent: number;
  tokens: TokenTotals;
  by_model: Record<string, Bucket>;
  by_actor: { main: Bucket; subagent: Bucket };
  effort: Record<string, number>;
  unpriced_models: string[];
}

export function aggregateSpend(records: SessionRecord[]): SpendSummary {
  const total = emptyTokens();
  const byModel: Record<string, Bucket> = {};
  const byActor = { main: emptyBucket(), subagent: emptyBucket() };
  const effort: Record<string, number> = {};
  const unpriced = new Set<string>();
  const countedResponses = new Set<string>();
  let usd = 0;

  for (const record of records) {
    if (record.type !== "assistant") continue;
    if (!firstOfResponse(record, countedResponses)) continue;

    const model = record.message?.model ?? "unknown";
    const tokens = readUsage(record.message?.usage);
    const cost = costOf(tokens, model);

    if (!isPricedModel(model) && model !== "<synthetic>") unpriced.add(model);

    addTokens(total, tokens);
    usd += cost;

    byModel[model] ??= emptyBucket();
    addTokens(byModel[model].tokens, tokens);
    byModel[model].usd_equivalent += cost;
    byModel[model].messages += 1;

    const actor = record.isSidechain ? byActor.subagent : byActor.main;
    addTokens(actor.tokens, tokens);
    actor.usd_equivalent += cost;
    actor.messages += 1;

    if (record.effort) effort[record.effort] = (effort[record.effort] ?? 0) + 1;
  }

  return {
    usd_equivalent: usd,
    tokens: total,
    by_model: byModel,
    by_actor: byActor,
    effort,
    unpriced_models: [...unpriced].sort(),
  };
}

export interface WindowSummary {
  sessions: number;
  first_ts: string | null;
  last_ts: string | null;
  span_seconds: number;
  active_seconds: number;
  compactions: number;
}

/**
 * Session count, wall span, and active time.
 *
 * Active time is summed per session rather than over the branch as a whole:
 * two sessions a day apart are two short bursts of work, and a single
 * global sort would charge the gap between them to one capped interval.
 */
export function aggregateWindow(records: SessionRecord[]): WindowSummary {
  const bySession = new Map<string, number[]>();
  const all: number[] = [];
  let compactions = 0;

  for (const record of records) {
    if (isCompactionCommand(record)) compactions += 1;
    if (!record.timestamp) continue;

    const at = Date.parse(record.timestamp);
    if (Number.isNaN(at)) continue;

    all.push(at);
    const key = record.sessionId ?? "unknown";
    const stamps = bySession.get(key);
    if (stamps) stamps.push(at);
    else bySession.set(key, [at]);
  }

  if (all.length === 0) {
    return {
      sessions: bySession.size,
      first_ts: null,
      last_ts: null,
      span_seconds: 0,
      active_seconds: 0,
      compactions,
    };
  }

  let active = 0;
  for (const stamps of bySession.values()) {
    stamps.sort((a, b) => a - b);
    for (let i = 1; i < stamps.length; i += 1) {
      active += Math.min((stamps[i] - stamps[i - 1]) / 1000, IDLE_CAP_SECONDS);
    }
  }

  const first = Math.min(...all);
  const last = Math.max(...all);

  return {
    sessions: bySession.size,
    first_ts: new Date(first).toISOString(),
    last_ts: new Date(last).toISOString(),
    span_seconds: Math.round((last - first) / 1000),
    active_seconds: Math.round(active),
    compactions,
  };
}

export interface InteractionSummary {
  user_turns: number;
  corrective_turns: number;
  /** `null` when no session showed an edit the collector could see — unknown,
   *  never "all of it was exploration". */
  tokens_before_first_edit: number | null;
  /** How many sessions contributed to the figure above, so a partial reading
   *  is visible as partial. */
  sessions_with_observed_edit: number;
  tool_calls: Record<string, number>;
  edit_churn: { files_edited_3plus: number; max_edits_one_file: number };
  skills: Record<string, number>;
  subagents: Record<string, number>;
  /** Absent on cards written before the field existed. */
  requests?: RequestSummary;
}

/**
 * Model calls, and the context each one carried.
 *
 * Cache reads are most of what a session costs, and each call re-reads the
 * whole context, so cost grows with calls times context. `with_one_tool`
 * against `with_tools` says how often a call did one thing when it could have
 * done several in parallel — the cheapest lever on the call count.
 */
export interface RequestSummary {
  main: number;
  subagent: number;
  with_tools: number;
  with_one_tool: number;
  /** Input plus cache read plus cache write, per call. Nearest-rank. */
  context_median: number;
  context_p90: number;
}

function nearestRank(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;

  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/**
 * One entry per model response. A response is split over several records that
 * share a `requestId`, each carrying the same usage and some of the tool
 * calls, so records are grouped before anything is counted. `<synthetic>`
 * records are the harness's own, not a call, and would pull the median context
 * toward zero.
 */
export function aggregateRequests(records: SessionRecord[]): RequestSummary {
  const calls = new Map<string, { sidechain: boolean; tools: number; context: number }>();
  let unkeyed = 0;

  for (const record of records) {
    if (record.type !== "assistant" || record.message?.model === "<synthetic>") continue;

    const key = typeof record.requestId === "string" ? record.requestId : `\u0000${unkeyed++}`;
    const tools = toolUses(record).length;
    const call = calls.get(key);

    if (call) {
      call.tools += tools;
      continue;
    }

    const usage = readUsage(record.message?.usage);
    calls.set(key, {
      sidechain: record.isSidechain === true,
      tools,
      context: usage.input + usage.cache_read + usage.cache_write_5m + usage.cache_write_1h,
    });
  }

  const summary: RequestSummary = {
    main: 0,
    subagent: 0,
    with_tools: 0,
    with_one_tool: 0,
    context_median: 0,
    context_p90: 0,
  };
  const contexts: number[] = [];

  for (const call of calls.values()) {
    if (call.sidechain) summary.subagent += 1;
    else summary.main += 1;
    if (call.tools > 0) summary.with_tools += 1;
    if (call.tools === 1) summary.with_one_tool += 1;
    contexts.push(call.context);
  }

  const sorted = contexts.toSorted((a, b) => a - b);
  summary.context_median = nearestRank(sorted, 0.5);
  summary.context_p90 = nearestRank(sorted, 0.9);

  return summary;
}

/**
 * The half of the card that points at a cause rather than a cost.
 *
 * Two fields here carry most of that weight, one per lever:
 *
 * `tokens_before_first_edit` is what the agent spent working out where the
 * code lives before changing any of it, summed per session so that a second
 * session re-orienting from scratch is counted again rather than hidden behind
 * the first session's answer. Repeatedly high in one area of the repository
 * means that area has no usable map, and the fix is a wiki page or a skill.
 *
 * `corrective_turns` is the prompts a person sent while the agent was still
 * working — interruptions, read from the queued records {@link humanTurnText}
 * accepts. A turn sent after the agent stopped (a new task, an answer to its
 * question, "continue") is not one, however late in the session. Two limits:
 * an interruption is often a status note or added scope rather than a
 * correction, so read the prompts before calling any of it a brief finding;
 * and while a session waits on background subagents its main agent is idle,
 * so a redirect sent then is an idle turn and is not counted.
 */
export function aggregateInteraction(records: SessionRecord[]): InteractionSummary {
  const tools: Record<string, number> = {};
  const skills: Record<string, number> = {};
  const subagents: Record<string, number> = {};
  const editsPerFile = new Map<string, number>();
  const sessionsPastFirstEdit = new Set<string>();

  const pendingBySession = new Map<string, number>();
  const countedResponses = new Set<string>();
  let tokensBeforeFirstEdit = 0;
  let sessionsWithObservedEdit = 0;

  let userTurns = 0;
  let correctiveTurns = 0;

  const ordered = [...records].sort((a, b) => (a.timestamp ?? "").localeCompare(b.timestamp ?? ""));

  const lastQueued = new Map<string, string>();

  for (const record of ordered) {
    const session = record.sessionId ?? "unknown";
    const turnText = humanTurnText(record);

    if (turnText !== null) {
      const echoed = record.type === "user" && lastQueued.get(session) === turnText;
      lastQueued.delete(session);
      if (echoed) continue;

      userTurns += 1;
      if (record.type === "attachment") {
        correctiveTurns += 1;
        lastQueued.set(session, turnText);
      }
      continue;
    }

    for (const name of skillCommandsIn(record)) {
      skills[name] = (skills[name] ?? 0) + 1;
    }

    if (record.type !== "assistant") continue;

    const uses = toolUses(record);

    if (
      firstOfResponse(record, countedResponses) &&
      !sessionsPastFirstEdit.has(session) &&
      !record.isSidechain
    ) {
      const tokens = readUsage(record.message?.usage);
      const spent =
        tokens.input +
        tokens.output +
        tokens.cache_write_5m +
        tokens.cache_write_1h +
        tokens.cache_read;

      pendingBySession.set(session, (pendingBySession.get(session) ?? 0) + spent);
    }

    for (const use of uses) {
      tools[use.name] = (tools[use.name] ?? 0) + 1;

      if (use.name === "Skill") {
        const skill = use.input.skill ?? "unknown";
        skills[skill] = (skills[skill] ?? 0) + 1;
      }

      if (use.name === "Agent") {
        const kind = use.input.subagent_type ?? "general-purpose";
        subagents[kind] = (subagents[kind] ?? 0) + 1;
      }

      if (isEditingUse(use)) {
        if (!record.isSidechain && !sessionsPastFirstEdit.has(session)) {
          sessionsPastFirstEdit.add(session);
          sessionsWithObservedEdit += 1;
          tokensBeforeFirstEdit += pendingBySession.get(session) ?? 0;
        }

        const path = use.input.file_path;
        if (path) editsPerFile.set(path, (editsPerFile.get(path) ?? 0) + 1);
      }
    }
  }

  const counts = [...editsPerFile.values()];

  return {
    user_turns: userTurns,
    corrective_turns: correctiveTurns,
    tokens_before_first_edit: sessionsWithObservedEdit > 0 ? tokensBeforeFirstEdit : null,
    sessions_with_observed_edit: sessionsWithObservedEdit,
    tool_calls: Object.fromEntries(Object.entries(tools).sort((a, b) => b[1] - a[1])),
    edit_churn: {
      files_edited_3plus: counts.filter((n) => n >= 3).length,
      max_edits_one_file: counts.length > 0 ? Math.max(...counts) : 0,
    },
    skills,
    subagents,
    requests: aggregateRequests(records),
  };
}

const WORKSPACE_ROOTS = ["osn", "pulse", "zap", "cire", "shared", "tools", "musubi"];

/**
 * The path a `--numstat` line names after its change. A rename arrives as
 * `dir/{old => new}/file` or, at the top level, `old => new`; the new side is
 * the one that exists once the change lands.
 */
export function renamedTo(path: string): string {
  const braced = path.replace(/\{[^{}]*? => ([^{}]*?)\}/g, "$1");
  if (braced !== path) return braced.replace(/\/{2,}/g, "/");

  const arrow = path.indexOf(" => ");

  return arrow === -1 ? path : path.slice(arrow + 4);
}

export type PathBucket = "generated" | "test" | "docs" | "config" | "source";

/**
 * Sort a changed path into one of five buckets.
 *
 * Order matters and `generated` deliberately wins: `bun.lock` and a Drizzle
 * migration are config- and source-shaped by extension, and counting either as
 * work done would make a lockfile refresh the largest change in the repository.
 * `test` precedes `docs` so a markdown fixture under `tests/` stays a test.
 *
 * Only `source` belongs in a cost-per-line ratio. The rest is context: 800
 * lines of generated migration and 200 lines of wiki are not 300 lines of
 * Effect service, and one undifferentiated total would rank the docs PRs as
 * the most productive work here.
 */
export function classifyPath(path: string): PathBucket {
  if (
    path === "bun.lock" ||
    path.endsWith("/bun.lock") ||
    path.startsWith(".changeset/") ||
    path.includes("/drizzle/") ||
    path.endsWith(".gen.ts") ||
    path.endsWith("SHA256SUMS")
  ) {
    return "generated";
  }

  if (path.startsWith("tests/") || path.includes("/tests/") || path.endsWith(".test.ts")) {
    return "test";
  }

  if (path.startsWith("wiki/") || path.startsWith("docs/") || path.endsWith(".md")) {
    return "docs";
  }

  if (
    path.startsWith(".github/") ||
    path.startsWith(".claude/") ||
    /\.(json|jsonc|toml|ya?ml)$/.test(path)
  ) {
    return "config";
  }

  return "source";
}

export interface LineCount {
  added: number;
  deleted: number;
}

export interface DiffSummary {
  files: Record<PathBucket, number>;
  loc: Record<PathBucket, LineCount>;
  packages: string[];
  touches_migration: boolean;
  commits: number;
}

/**
 * Parse `git diff --numstat`. Binary files report `-` for both counts; they
 * are counted as changed files with zero lines, which is what they are.
 */
export function parseNumstat(numstat: string, commits: number): DiffSummary {
  const buckets: PathBucket[] = ["generated", "test", "docs", "config", "source"];
  const files = Object.fromEntries(buckets.map((b) => [b, 0])) as Record<PathBucket, number>;
  const loc = Object.fromEntries(buckets.map((b) => [b, { added: 0, deleted: 0 }])) as Record<
    PathBucket,
    LineCount
  >;

  const packages = new Set<string>();
  let touchesMigration = false;

  for (const line of numstat.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const [addedRaw, deletedRaw, ...rest] = trimmed.split("\t");
    const rawPath = rest.join("\t");
    if (!rawPath) continue;

    const path = renamedTo(rawPath);
    const bucket = classifyPath(path);
    files[bucket] += 1;
    loc[bucket].added += addedRaw === "-" ? 0 : num(Number.parseInt(addedRaw, 10));
    loc[bucket].deleted += deletedRaw === "-" ? 0 : num(Number.parseInt(deletedRaw, 10));

    if (path.includes("/drizzle/") || path.includes("/migrations/")) touchesMigration = true;

    const parts = path.split("/");
    if (parts.length >= 3 && WORKSPACE_ROOTS.includes(parts[0])) {
      packages.add(`${parts[0]}/${parts[1]}`);
    }
  }

  return {
    files,
    loc,
    packages: [...packages].sort(),
    touches_migration: touchesMigration,
    commits,
  };
}

/** The five ratings the `complexity:` labels allow. Fibonacci, so that
 * `usd_equivalent ÷ declared` is a real division rather than an ordinal
 * pretending to be a number. */
export const COMPLEXITY_VALUES = [1, 2, 3, 5, 8] as const;

export interface DeclaredComplexity {
  declared: number | null;
  method: "confirmed" | "unconfirmed" | "none";
}

/**
 * Read the declared rating off an issue's labels.
 *
 * The number lives on the issue rather than in the card because it has to be
 * set before work starts — see `wiki/conventions/session-metrics.md`. The
 * card only transcribes it.
 *
 * Two labels rather than one: `complexity:unconfirmed` marks a rating made by
 * backfill or after the work began, with its cost in view. Those stay separable
 * so a query meant to drive a decision can exclude a rating that may have been
 * fitted to the cost. More than
 * one rating label is a labelling mistake, not a value to average — it reads as
 * unrated so the mistake shows up rather than being quietly resolved.
 */
export function declaredFromLabels(labels: string[]): DeclaredComplexity {
  const ratings = labels
    .map((label) => /^complexity:(\d+)$/.exec(label.trim()))
    .filter((match) => match !== null)
    .map((match) => Number.parseInt(match[1], 10))
    .filter((value) => (COMPLEXITY_VALUES as readonly number[]).includes(value));

  if (ratings.length !== 1) return { declared: null, method: "none" };

  const unconfirmed = labels.some((label) => label.trim() === "complexity:unconfirmed");

  return { declared: ratings[0], method: unconfirmed ? "unconfirmed" : "confirmed" };
}

/**
 * How a warning names issues: one in this repository by number (`#N`), one in
 * another repository by count alone. Warnings end up in test plans and reports
 * that become public, so a tracker issue's number is never printed beside what
 * was read about it.
 */
export function issuesForWarning(references: string[]): string {
  const here = references.filter((reference) => reference.startsWith("#"));
  const elsewhere = references.length - here.length;
  const counted =
    elsewhere === 0
      ? []
      : [`${elsewhere} issue${elsewhere === 1 ? "" : "s"} in another repository`];

  return [...here, ...counted].join(", ");
}

/**
 * The only labels a card may take from an issue in another repository: a
 * `complexity:N` rating and `complexity:unconfirmed`, trimmed.
 *
 * The tracker's issues carry `severity:` and `area:` labels that must never
 * reach a card committed to a public repository. Every tracker answer passes
 * through this as it arrives, so no other label of such an issue is held past
 * the call that read it. It is the second guard: the first is that a card's
 * `issue.labels` is read only from this repository's issues.
 */
export function ratingLabels(labels: string[]): string[] {
  return labels
    .map((label) => label.trim())
    .filter((label) => /^complexity:(?:\d+|unconfirmed)$/.test(label));
}

/** A linked issue as `gh pr list --json closingIssuesReferences` returns it.
 * The repository is the load-bearing part: it decides whether the labels may
 * be read at all. `id` is the GraphQL node id, which `backfill` fetches labels
 * by. */
export interface IssueReference {
  id?: string;
  number: number;
  repository: { name: string; owner: { login: string } };
}

/** The private repository that holds security, performance and compliance
 * findings. Its issues are the only ones outside this repository a card's
 * rating is ever read from; an issue anywhere else is never asked about. */
export const TRACKER_REPO = "englishstreetventures/osn-tracker";

/** An issue in another repository that a pull request links, by the name a
 * reference or the body gave its repository. */
export interface ForeignIssue {
  repo: string;
  number: number;
}

/** One key per issue, whatever case its repository was written in. */
export function issueKey(issue: ForeignIssue): string {
  return `${issue.repo.toLowerCase()}#${issue.number}`;
}

/** How `complexity.declared` was arrived at. `part-of` is a pull request that
 * only advances its issue: that issue's rating describes more work than the
 * branch did, so none is recorded. */
export type ComplexityMethod =
  | "confirmed"
  | "unconfirmed"
  | "none"
  | "not-fetched"
  | "lookup-failed"
  | "part-of";

/**
 * Whether the review findings on a branch led to a change, counted the way an
 * author's next push is read: did the flagged line change after the review?
 * A tests finding is fixed by a new test rather than at the line it cites, so
 * it also counts when a commit after the review added lines to a test file in
 * the cited file's package that imports the cited file.
 *
 * Counts only, and only for `T-` and `D-` findings. The card is committed to a
 * public repository, and `S-`, `P-` and `C-` findings live in the private
 * tracker — a count of those left unchanged would describe an unpatched defect
 * in public. No ID, lens, severity or path is recorded for any finding.
 *
 * The control is a line 30 to 40 lines away in the same file, tested the same
 * way: the rate at which lines change anyway. It has no test half, so
 * `acted_on_paired - acted_on_paired_by_test` against `control_changed` is the
 * like-for-like comparison; `acted_on` includes findings with no room for a
 * control.
 */
export interface ReviewSummary {
  reports: number;
  findings: number;
  located: number;
  acted_on: number;
  paired: number;
  acted_on_paired: number;
  control_changed: number;
  /** Of `acted_on`, the tests findings whose window did not change and that
   * count only because a test landed. Absent on a block from a collector that
   * does not count a landed test, which counts every finding by its window
   * alone — whatever the card's `schema_version`, since a later run keeps the
   * block it finds. */
  acted_on_by_test?: number;
  /** The same, of `acted_on_paired`. */
  acted_on_paired_by_test?: number;
}

/** The review reports whose findings a public card may count. The security
 * and performance reports hold only tracker kinds, so they are never opened. */
export const DEFAULT_REVIEW_REPORTS = ["TEST-REVIEW.md", "DOCS-REVIEW.md"];

const PUBLIC_FINDING_KINDS = new Set(["T", "D"]);

const FINDING_LABEL = /^\*\*([A-Z])-[A-Z]\d+\*\*/;
const LOCATION = /([A-Za-z0-9_@./-]+\.[A-Za-z0-9]+):(\d+)/g;

/** A fix often edits a neighbouring line rather than the one cited; the
 * control uses the same window, so the choice cancels out of the comparison. */
export const FINDING_WINDOW = 3;
const CONTROL_OFFSET = 35;

/** A counted finding: its kind letter (`T` or `D`) and its `**Issue:**` line,
 * or `null` where it has none. */
export interface ParsedFinding {
  kind: string;
  issue: string | null;
}

/**
 * Each counted finding, in report order.
 *
 * A finding runs from its bold label to the next label or the next `## `
 * heading. The sections after the findings (`## Coverage`, `## Files audited`)
 * cite `path:line` freely and are no finding's location.
 */
export function parseFindings(text: string): ParsedFinding[] {
  const findings: ParsedFinding[] = [];
  let open = false;

  for (const line of text.split("\n")) {
    const label = FINDING_LABEL.exec(line);
    if (label) {
      open = PUBLIC_FINDING_KINDS.has(label[1]);
      if (open) findings.push({ kind: label[1], issue: null });
      continue;
    }

    if (line.startsWith("## ")) {
      open = false;
      continue;
    }

    const last = findings[findings.length - 1];
    if (open && last?.issue === null && line.startsWith("**Issue:**")) last.issue = line;
  }

  return findings;
}

/** Every `path:line` an Issue line names, in order, with a leading repository
 * root stripped so an absolute path matches the tree. */
export function locationsIn(issue: string, root: string): { path: string; line: number }[] {
  const prefix = `${root.replace(/\/+$/, "")}/`;

  return [...issue.matchAll(LOCATION)].map((match) => {
    let path = match[1];
    if (path.startsWith(prefix)) path = path.slice(prefix.length);
    else if (path.startsWith("./")) path = path.slice(2);

    return { path, line: Number.parseInt(match[2], 10) };
  });
}

/** Old-side line ranges from `git diff -U0`. A count git omits is 1; a count
 * of 0 is an insertion after line `a`, which touches `a`. */
export function changedRanges(diff: string): [number, number][] {
  const ranges: [number, number][] = [];

  for (const match of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? /gm)) {
    const start = Number.parseInt(match[1], 10);
    const count = match[2] === undefined ? 1 : Number.parseInt(match[2], 10);
    ranges.push(count === 0 ? [start, start] : [start, start + count - 1]);
  }

  return ranges;
}

export function windowTouched(ranges: [number, number][], line: number): boolean {
  const low = line - FINDING_WINDOW;
  const high = line + FINDING_WINDOW;

  return ranges.some(([start, end]) => start <= high && end >= low);
}

/** The control line for a finding, or `null` where the file has no room. */
export function controlLine(line: number, length: number): number | null {
  if (line + CONTROL_OFFSET + FINDING_WINDOW <= length) return line + CONTROL_OFFSET;
  if (line - CONTROL_OFFSET - FINDING_WINDOW >= 1) return line - CONTROL_OFFSET;

  return null;
}

/** `queries.sql` declares this shape for DuckDB, field by field; a change here
 * is a change there, and `tests/queries-schema.test.ts` fails until both agree. */
export interface Card {
  schema_version: number;
  pr: {
    number: number | null;
    branch: string;
    base_sha: string | null;
    head_sha: string | null;
    generated_at: string;
    merged_at: string | null;
    phase: "at-open" | "at-merge";
  };
  issue: { number: number | null; type: string | null; labels: string[] };
  /** `issues`: how many issues' ratings `declared` adds up. Absent before version 3
   * cards, whose `declared` is one issue's rating. */
  complexity: { declared: number | null; method: string; issues?: number };
  window: WindowSummary;
  spend: SpendSummary;
  diff: DiffSummary;
  interaction: InteractionSummary;
  /** `null` when no review report was read; absent on older cards. */
  review?: ReviewSummary | null;
}

export interface CardContext {
  branch: string;
  prNumber: number | null;
  issueNumber: number | null;
  issueType: string | null;
  issueLabels: string[];
  declaredComplexity: number | null;
  complexityMethod: string;
  /** How many issues' ratings `declaredComplexity` adds up. Defaults to one
   * when a rating is given and none otherwise. */
  complexityIssues?: number;
  baseSha: string | null;
  headSha: string | null;
  mergedAt: string | null;
  phase: "at-open" | "at-merge";
  generatedAt: string;
  review?: ReviewSummary | null;
}

export function buildCard(records: SessionRecord[], diff: DiffSummary, context: CardContext): Card {
  return {
    schema_version: SCHEMA_VERSION,
    pr: {
      number: context.prNumber,
      branch: context.branch,
      base_sha: context.baseSha,
      head_sha: context.headSha,
      generated_at: context.generatedAt,
      merged_at: context.mergedAt,
      phase: context.phase,
    },
    issue: {
      number: context.issueNumber,
      type: context.issueType,
      labels: context.issueLabels,
    },
    complexity: {
      declared: context.declaredComplexity,
      method: context.complexityMethod,
      issues: context.complexityIssues ?? (context.declaredComplexity === null ? 0 : 1),
    },
    window: aggregateWindow(records),
    spend: aggregateSpend(records),
    diff,
    interaction: aggregateInteraction(records),
    review: context.review ?? null,
  };
}

/**
 * Whether a freshly built card says anything the one on disk does not.
 *
 * `generated_at` records when a run happened, not a fact about the pull
 * request, so on settled work it is the one field a re-run changes. Stamping it
 * unconditionally made the tool non-idempotent in git terms: a backfill over 25
 * pull requests rewrote 15 cards with a one-line timestamp diff and no data
 * change. Comparing the new card against the old timestamp substituted in
 * separates the two, so an unchanged card is left alone and the date on it goes
 * on meaning the run that last learned something.
 *
 * `buildCard` fixes key order and both sides come from it, so comparing the
 * serialised form is sound here. A hand-edited card with the same fields in a
 * different order reads as changed and is rewritten — the safe way round.
 */
export function sameApartFromGeneratedAt(existing: Card, next: Card): boolean {
  const rebased: Card = { ...next, pr: { ...next.pr, generated_at: existing.pr.generated_at } };

  return JSON.stringify(existing) === JSON.stringify(rebased);
}

export { compactTokens, humanDuration } from "./format.ts";

function share(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "0%";
}

/**
 * The card as a collapsed block for a pull-request body.
 *
 * A `<details>` block rather than a section, and that is a constraint rather
 * than a preference: `prep-pr` permits a fixed set of `##` headings and checks
 * the count before it finishes, so one more would fail a body that is otherwise
 * correct. `<details>` adds no heading.
 *
 * The summary line carries the four figures worth seeing without expanding.
 * "API-equivalent" is spelled out every time because this work runs on a
 * subscription and the number must never be read as a bill.
 */
export function renderDetails(card: Card, file = `${branchSlug(card.pr.branch)}.json`): string {
  const { spend, diff, interaction, window: session, complexity } = card;
  const tokens = spend.tokens;
  const total =
    tokens.input +
    tokens.output +
    tokens.cache_write_5m +
    tokens.cache_write_1h +
    tokens.cache_read;

  const notes = [
    (complexity.issues ?? 1) > 1 ? `sum of ${complexity.issues} issues` : null,
    complexity.method === "unconfirmed" ? "unconfirmed" : null,
  ].filter((note) => note !== null);
  const declared =
    complexity.declared === null
      ? "unrated"
      : `${complexity.declared}${notes.length > 0 ? ` (${notes.join("; ")})` : ""}`;

  const delegated = spend.by_actor.subagent;
  const subagentShare = share(delegated.usd_equivalent, spend.usd_equivalent);
  const subagents =
    Object.keys(interaction.subagents).length > 0
      ? `${Object.entries(interaction.subagents)
          .map(([kind, n]) => `${n}× ${kind}`)
          .join(", ")} (${subagentShare} of spend)`
      : delegated.messages > 0 || delegated.usd_equivalent > 0
        ? `no dispatch seen; ${subagentShare} of spend is subagent work`
        : "none";

  const source = `+${diff.loc.source.added}/-${diff.loc.source.deleted}`;
  const models = Object.entries(spend.by_model)
    .sort((a, b) => b[1].usd_equivalent - a[1].usd_equivalent)
    .map(([model, bucket]) => `${model} (${share(bucket.usd_equivalent, spend.usd_equivalent)})`)
    .join(", ");

  const rows: [string, string][] = [
    ["Cost (API-equivalent)", `$${spend.usd_equivalent.toFixed(2)}`],
    [
      "Tokens",
      `${compactTokens(total)} — out ${compactTokens(tokens.output)} · cache-w ${compactTokens(
        tokens.cache_write_5m + tokens.cache_write_1h,
      )} · cache-r ${compactTokens(tokens.cache_read)} (${share(tokens.cache_read, total)})`,
    ],
    ["Models", models || "—"],
    ["Active time", `${humanDuration(session.active_seconds)} over ${session.sessions} session(s)`],
    ["Declared complexity", declared],
    [
      "Source diff",
      `${source} across ${diff.files.source} file(s), ${diff.packages.length} package(s)`,
    ],
    ["Turns", `${interaction.user_turns} (${interaction.corrective_turns} sent mid-turn)`],
    [
      "Before first edit",
      interaction.tokens_before_first_edit === null
        ? "not observed (no edit seen in the transcript)"
        : `${compactTokens(interaction.tokens_before_first_edit)} (${share(
            interaction.tokens_before_first_edit,
            total,
          )})`,
    ],
    ["Subagents", subagents],
  ];

  if (interaction.requests !== undefined) {
    const calls = interaction.requests;
    rows.push([
      "Model calls",
      `${calls.main + calls.subagent} · ${calls.with_tools > 0 ? share(calls.with_one_tool, calls.with_tools) : "—"} of those using tools used one · median context ${compactTokens(calls.context_median)}`,
    ]);
  }

  if (card.review) {
    const { paired, acted_on_paired, control_changed, acted_on_paired_by_test } = card.review;
    const byTest = acted_on_paired_by_test ? ` (${acted_on_paired_by_test} by a new test)` : "";
    rows.push([
      "Review (tests and docs lenses)",
      `${acted_on_paired} of ${paired} paired findings acted on${byTest} · control ${control_changed} of ${paired}`,
    ]);
  }

  const summary =
    `Session metrics — $${spend.usd_equivalent.toFixed(2)} · ${compactTokens(total)} tok · ` +
    `complexity ${declared} · ${source} source`;

  return [
    `<details><summary>${summary}</summary>`,
    "",
    "| | |",
    "|---|---|",
    ...rows.map(([label, value]) => `| ${label} | ${value} |`),
    "",
    `<sub>Card: \`.claude/metrics/${file}\` · phase \`${card.pr.phase}\` · [schema](../blob/main/wiki/conventions/session-metrics.md)</sub>`,
    "</details>",
  ].join("\n");
}

let memoisedRepoRoot: string | null = null;

export function repoRoot(): string {
  if (memoisedRepoRoot !== null) return memoisedRepoRoot;

  const result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  memoisedRepoRoot = result.success ? result.stdout.toString().trim() : ".";

  return memoisedRepoRoot;
}

function enterCardFolder(root: string): string | null {
  const fs = process.getBuiltinModule("node:fs");
  let at = fs.realpathSync(root);
  process.chdir(at);
  for (const folder of [".claude", "metrics"]) {
    fs.mkdirSync(folder, { recursive: true });
    process.chdir(folder);
    at = `${at}/${folder}`;
    if (process.cwd() !== at) return at;
  }
  return null;
}

function writeCard(outDir: string | null, name: string, text: string): void {
  const fs = process.getBuiltinModule("node:fs");
  const from = process.cwd();
  if (outDir === null) {
    const linked = enterCardFolder(repoRoot());
    if (linked !== null) {
      process.stderr.write(`❌ pr-metrics: ${linked} is a symlink. Nothing was written.\n`);
      process.exit(1);
    }
  } else {
    fs.mkdirSync(outDir, { recursive: true });
    process.chdir(outDir);
  }
  const temporary = `${name}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, text, { flag: "wx" });
    fs.renameSync(temporary, name);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  } finally {
    process.chdir(from);
  }
}

/** Where cards live, resolved against the repository rather than the cwd. */
export function defaultMetricsDir(): string {
  return `${repoRoot()}/.claude/metrics`;
}

/**
 * `feat/pr-session-metrics` → `feat-pr-session-metrics`.
 *
 * One file per branch, never one appended ledger: several branches are open at
 * once here and every one of them would rewrite the same tail of a shared
 * file, so a ledger conflicts on every concurrent PR. A branch only ever
 * writes its own name.
 */
export function branchSlug(branch: string): string {
  return branch.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^-+|-+$/g, "") || "unknown";
}

function readCardFile(path: string): Card | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(require("node:fs").readFileSync(path, "utf8") as string);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) return null;
  if (!("pr" in parsed) || !("spend" in parsed) || !("interaction" in parsed)) return null;
  if (typeof parsed.pr !== "object" || parsed.pr === null) return null;

  return parsed as Card;
}

/**
 * The pull request that owns the card on disk, when this run must not replace
 * it; `null` when the write may go ahead.
 *
 * A card names one pull request. Transcripts are joined to a card by branch
 * name alone, so a run on a branch name an earlier pull request used would
 * write both pieces of work into one card, over the earlier one's committed
 * record. A run with no pull request of its own — a failed `gh` lookup, or the
 * `SessionEnd` fallback before one exists — cannot show the card is its own,
 * so it is refused too. A card that names no pull request is the fallback's
 * identity-less one, and is there to be replaced.
 */
export function otherPullRequest(onDisk: Card | null, prNumber: number | null): number | null {
  const owner: unknown = onDisk?.pr.number;

  return typeof owner === "number" && owner !== prNumber ? owner : null;
}

/**
 * The file a card goes to. The first pull request on a branch name takes
 * `<slug>.json`; each later one on the same name takes `<slug>-<pr>.json`, so
 * the earlier card keeps its path and its committed record.
 */
export function cardFileName(branch: string, prNumber: number, first: boolean): string {
  return first ? `${branchSlug(branch)}.json` : `${branchSlug(branch)}-${prNumber}.json`;
}

export interface BranchCard {
  file: string;
  card: Card;
}

/**
 * Every readable card on disk for this exact branch name: `<slug>.json` and
 * each `<slug>-<n>.json`. A card whose `pr.branch` is another name is a slug
 * neighbour's — `feat/x-12` flattens to `feat-x-12` too — and is left out.
 */
export function branchCards(outDir: string, branch: string): BranchCard[] {
  const slug = branchSlug(branch);
  const pattern = new RegExp(`^${slug.replaceAll(".", "\\.")}(-\\d+)?\\.json$`);

  let names: string[];
  try {
    names = readdirSync(outDir);
  } catch {
    return [];
  }

  return names
    .filter((name) => pattern.test(name))
    .toSorted()
    .flatMap((file) => {
      const card = readCardFile(`${outDir}/${file}`);

      return card !== null && card.pr.branch === branch ? [{ file, card }] : [];
    });
}

/** Another pull request on the same branch name, as far as its place in time
 * is known. */
export interface BranchPull {
  number: number;
  mergedAt: string | null;
  /** GitHub's state where it was asked; `null` when nobody asked or the
   * answer did not land. */
  state: "MERGED" | "OPEN" | "CLOSED" | null;
}

/** The span of time whose records belong to one pull request: after the merge
 * before it, up to its own merge when a later one follows. `null` bounds are
 * open. */
export type RecordWindow =
  | { kind: "window"; after: string | null; until: string | null }
  | { kind: "unplaceable"; pull: number | null; reason: "closed" | "unknown" };

/**
 * Where one pull request's records start and stop when its branch name carried
 * other pull requests too.
 *
 * Transcripts are joined to a card by branch name alone, so on a reused name
 * the only thing that separates two pull requests' sessions is time. Each
 * merge is the boundary: a pull request takes the records after the merge
 * before it, and up to its own merge when another merged after it. With no
 * other pull request the window is open both ways and every record counts, as
 * on any branch whose name was used once.
 *
 * `self.mergedAt` null means not merged yet, so after every merge. Another pull
 * request that is `OPEN` is placed the same way. One that closed without
 * merging, or whose merge time is unknown, has no place on the line, and the
 * caller must not guess one. Nor does this pull request when its own merge time
 * is set but is not a date: `pull` is then `null`.
 */
export function recordWindow(
  self: { mergedAt: string | null },
  others: readonly BranchPull[],
): RecordWindow {
  if (others.length === 0) return { kind: "window", after: null, until: null };

  const at = (mergedAt: string | null) =>
    mergedAt === null ? Number.POSITIVE_INFINITY : Date.parse(mergedAt);

  for (const other of others) {
    if (other.mergedAt === null && other.state === "OPEN") continue;
    if (other.mergedAt === null || Number.isNaN(at(other.mergedAt))) {
      return {
        kind: "unplaceable",
        pull: other.number,
        reason: other.state === "CLOSED" ? "closed" : "unknown",
      };
    }
  }

  const selfAt = at(self.mergedAt);
  if (Number.isNaN(selfAt)) return { kind: "unplaceable", pull: null, reason: "unknown" };
  const merged = others.filter((o) => o.mergedAt !== null) as (BranchPull & { mergedAt: string })[];
  const before = merged.filter((o) => at(o.mergedAt) < selfAt);
  const after =
    before.length === 0
      ? null
      : before.reduce((a, b) => (at(a.mergedAt) >= at(b.mergedAt) ? a : b));
  const laterExists = Number.isFinite(selfAt) && others.some((o) => at(o.mergedAt) > selfAt);

  return {
    kind: "window",
    after: after?.mergedAt ?? null,
    until: laterExists ? self.mergedAt : null,
  };
}

/**
 * The records inside a window. An open window returns every record untouched.
 * Otherwise a record counts only when its timestamp parses and falls after
 * `after` and no later than `until`; one with no timestamp cannot be placed and
 * is left out. Compared as instants, never as strings: GitHub writes
 * `…:00Z` and transcripts write `…:00.000Z`, which sort apart for one moment.
 *
 * A session that runs across a boundary is cut at it, so each side's
 * interaction figures for that session come from a fragment of it.
 */
export function recordsInWindow(
  records: SessionRecord[],
  window: { after: string | null; until: string | null },
): SessionRecord[] {
  if (window.after === null && window.until === null) return records;

  const after = window.after === null ? Number.NEGATIVE_INFINITY : Date.parse(window.after);
  const until = window.until === null ? Number.POSITIVE_INFINITY : Date.parse(window.until);

  return records.filter((record) => {
    const t = Date.parse(record.timestamp ?? "");

    return !Number.isNaN(t) && t > after && t <= until;
  });
}

const TASK_BRANCH_MARKER = /^TASK-BRANCH:[ \t]*(\S+)[ \t]*$/m;

const INDENTED_TASK_BRANCH_MARKER = /^[ \t]*TASK-BRANCH:[ \t]*(\S+)[ \t]*$/m;

const MARKER_WINDOW_LINES = 3;

const PLAUSIBLE_REF = /^[A-Za-z0-9][\w.\-/]*$/;

function markerBranch(prompt: string, marker = TASK_BRANCH_MARKER): string | null {
  const head = prompt.split("\n", MARKER_WINDOW_LINES).join("\n");
  const captured = marker.exec(head)?.[1];
  if (!captured || captured.includes("..") || !PLAUSIBLE_REF.test(captured)) return null;

  return captured;
}

const resolvedBranches = new Map<string, string | null>();

export function resolveDispatchBranch(
  subagentFile: string,
  seen = new Set<string>(),
): string | null {
  const memo = resolvedBranches.get(subagentFile);
  if (memo !== undefined) return memo;

  const branch = resolveUncached(subagentFile, seen);
  resolvedBranches.set(subagentFile, branch);

  return branch;
}

function resolveUncached(subagentFile: string, seen: Set<string>): string | null {
  if (seen.has(subagentFile) || seen.size > 8) return null;
  seen.add(subagentFile);

  if (WORKFLOW_AGENT_FILE.test(subagentFile)) return workflowTaskBranch(subagentFile);

  const meta = readSubagentMeta(subagentFile.replace(/\.jsonl$/, ".meta.json"));
  const toolUseId = meta?.toolUseId;
  if (!toolUseId) return null;

  for (const parent of parentCandidates(subagentFile, meta)) {
    const prompt = findDispatchPrompt(parent, toolUseId);
    if (prompt === null) continue;

    const marked = markerBranch(prompt);
    if (marked) return marked;

    return parent.includes("/subagents/")
      ? resolveDispatchBranch(parent, seen)
      : resolveSessionBranch(parent);
  }

  return null;
}

const WORKFLOW_AGENT_FILE = /\/subagents\/workflows\/[^/]+\/[^/]+\.jsonl$/;

const WORKFLOW_TASK_HEADER = "[Workflow harness — computed task]";

const WORKFLOW_HEAD_BYTES = 1024 * 1024;

function workflowTaskBranch(file: string): string | null {
  const head = readHead(file, WORKFLOW_HEAD_BYTES);
  if (head === null) return null;

  const lines = head.text.split("\n");
  if (!head.whole) lines.pop();

  for (const line of lines) {
    let record: SessionRecord;
    try {
      record = JSON.parse(line) as SessionRecord;
    } catch {
      continue;
    }

    if (record.type === "assistant") return null;

    const content = record.message?.content;
    if (
      record.type === "user" &&
      typeof content === "string" &&
      content.startsWith(WORKFLOW_TASK_HEADER)
    ) {
      return markerBranch(content, INDENTED_TASK_BRANCH_MARKER);
    }
  }

  return null;
}

/** The sidecar Claude Code writes beside every subagent transcript. */
export interface SubagentMeta {
  agentType?: string;
  description?: string;
  model?: string;
  parentAgentId?: string;
  spawnDepth?: number;
  /** The `Agent` tool call that spawned this subagent. The join to the parent. */
  toolUseId?: string;
}

function readSubagentMeta(file: string): SubagentMeta | null {
  try {
    return JSON.parse(readFileSync(file, "utf8") as string) as SubagentMeta;
  } catch {
    return null;
  }
}

function parentCandidates(subagentFile: string, meta: SubagentMeta | null): string[] {
  const subagentsDir = subagentFile.replace(/\/[^/]+$/, "");
  const session = `${subagentFile.replace(/\/subagents\/[^/]+$/, "")}.jsonl`;

  const named = meta?.parentAgentId ? [`${subagentsDir}/agent-${meta.parentAgentId}.jsonl`] : [];

  let siblings: string[] = [];
  try {
    siblings = readdirSync(subagentsDir)
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => `${subagentsDir}/${name}`)
      .filter((file) => file !== subagentFile);
  } catch {
    siblings = [];
  }

  return [...named, session, ...siblings];
}

const BRANCH_CUT_COMMAND = /(?:worktree\s+add\s+\S+\s+-b|checkout\s+-B)\s+(\S+)/g;

function plausibleCutBranch(candidate: string): boolean {
  return (
    candidate !== "main" &&
    candidate !== "HEAD" &&
    !candidate.includes("..") &&
    PLAUSIBLE_REF.test(candidate)
  );
}

interface FileScan {
  prompts: Map<string, string>;
  cutBranches: Set<string>;
  enteredBranches: Set<string>;
}

interface WorktreeStateRecord {
  type?: string;
  worktreeSession?: { worktreeBranch?: unknown; enteredExisting?: unknown } | null;
}

function plausibleEnteredBranch(candidate: unknown): candidate is string {
  return (
    typeof candidate === "string" &&
    candidate !== "" &&
    !/\s/.test(candidate) &&
    !candidate.includes("..") &&
    !isAmbiguousBranch(candidate)
  );
}

const fileScans = new Map<string, FileScan>();

function scanFile(file: string): FileScan {
  const memo = fileScans.get(file);
  if (memo !== undefined) return memo;

  const scan: FileScan = { prompts: new Map(), cutBranches: new Set(), enteredBranches: new Set() };
  fileScans.set(file, scan);

  let text: string;
  try {
    text = readFileSync(file, "utf8") as string;
  } catch {
    return scan;
  }

  for (const line of text.split("\n")) {
    const toolUse = line.includes('"tool_use"');
    if (!toolUse && !line.includes('"worktree-state"')) continue;

    let record: SessionRecord & WorktreeStateRecord;
    try {
      record = JSON.parse(line) as SessionRecord & WorktreeStateRecord;
    } catch {
      continue;
    }

    if (record.type === "worktree-state") {
      if (record.worktreeSession?.enteredExisting === true) continue;
      const entered = record.worktreeSession?.worktreeBranch;
      if (plausibleEnteredBranch(entered)) scan.enteredBranches.add(entered);
      continue;
    }

    const content = record.message?.content;
    if (!Array.isArray(content)) continue;

    for (const block of content) {
      if (block === null || typeof block !== "object" || block.type !== "tool_use") continue;

      if (block.id && typeof block.input?.prompt === "string") {
        scan.prompts.set(block.id, block.input.prompt);
      }

      if (block.name === "Bash" && typeof block.input?.command === "string") {
        for (const match of block.input.command.matchAll(BRANCH_CUT_COMMAND)) {
          const candidate = match[1];
          if (candidate && plausibleCutBranch(candidate)) scan.cutBranches.add(candidate);
        }
      }
    }
  }

  return scan;
}

function findDispatchPrompt(file: string, toolUseId: string): string | null {
  return scanFile(file).prompts.get(toolUseId) ?? null;
}

const sessionBranches = new Map<string, string | null>();

/**
 * The single task branch a main-thread (non-subagent) session cut for
 * itself, or `null`.
 *
 * A session that plans and dispatches without ever `cd`-ing itself — the
 * ordinary `new-feat`/`stress-plan`/`prep-pr` shape — never shows a worktree
 * `cwd`, so that signal is not in the data; scanning `record.cwd` against
 * `git worktree list` would find nothing. What the transcript does contain is
 * the command that cut the worktree in the first place. Returns `null`,
 * deliberately, when more than one distinct branch was cut this way — an
 * `orchestrate` session driving several tasks in one sitting — rather than
 * guessing which task the session's own reasoning belongs to. At exactly one
 * task (including an `orchestrate` session driving only one) the session's
 * own overhead is attributed to it, which is correct: there is nothing to
 * split unfairly when there is only one task.
 *
 * A session that ran no such command but made a worktree with the
 * `EnterWorktree` tool and moved into it resolves to that worktree's branch,
 * by the same one-branch rule. Its records before the move — the request and
 * the work that led to the branch — are stamped `HEAD` or `main` and otherwise
 * land on no card. A worktree the session only entered, one that was already
 * there, counts for nothing: it was cut for other work. A branch cut with git
 * outranks one made by `EnterWorktree`: a session that makes a scratch
 * worktree and then cuts the task branch keeps the task branch.
 */
export function resolveSessionBranch(file: string): string | null {
  const memo = sessionBranches.get(file);
  if (memo !== undefined) return memo;

  const { cutBranches, enteredBranches } = scanFile(file);
  const evidence = cutBranches.size > 0 ? cutBranches : enteredBranches;
  const resolved = evidence.size === 1 ? ([...evidence][0] ?? null) : null;
  sessionBranches.set(file, resolved);

  return resolved;
}

/**
 * How Claude Code names a project directory: the session's working directory
 * with `/` and `.` both flattened to `-`.
 */
export function encodeProjectDir(path: string): string {
  return path.replaceAll(/[/.]/g, "-");
}

/** Every worktree of this repository, plus the common git dir that a
 * bare-repo-root session records. Used to decide which project directories
 * under `~/.claude/projects` belong to this checkout.
 *
 * A bare `<name>.git` also owns the folder `<name>/` beside it, which holds
 * worktrees too. It is returned with its trailing slash, in place of the
 * worktrees in it, so one that has since been removed still counts. */
export function repoProjectPaths(cwd: string = process.cwd()): string[] {
  const paths = new Set<string>();

  const worktrees = Bun.spawnSync(["git", "worktree", "list", "--porcelain"], {
    cwd,
    stdout: "pipe",
  });
  for (const line of worktrees.stdout.toString().split("\n")) {
    if (line.startsWith("worktree ")) paths.add(line.slice("worktree ".length).trim());
  }

  const common = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd,
    stdout: "pipe",
  });
  const dir = common.stdout.toString().trim();
  if (dir) paths.add(dir.replace(/\/\.git$/, ""));

  const beside = /[^/]\.git$/.test(dir) ? dir.replace(/\.git$/, "/") : null;
  if (beside === null) return [...paths].filter(Boolean);

  return [...[...paths].filter((path) => path && !path.startsWith(beside)), beside];
}

/** Options both readers share. */
export interface ReadOptions {
  /** Absolute paths this repository owns. When given, a subagent transcript is
   * admitted on the strength of its `TASK-BRANCH:` marker only if it sits under
   * one of them.
   *
   * `~/.claude/projects` holds every project on the machine, and a card is
   * committed to a public repository, carrying `interaction.tool_calls`,
   * `skills` and `subagents` keyed verbatim from the transcript — MCP server
   * and private skill names among them. A marker is an attribution hint an
   * agent wrote, not a proof of provenance, so it is never sufficient on its
   * own. A `gitBranch` is not proof either: another project can have a branch
   * of the same name, so a record that counts by its `gitBranch` needs a `cwd`
   * in these paths, or, when it names none, a transcript under one of them.
   *
   * A path that ends in `/` is a folder of worktrees. Its encoded name also
   * starts its neighbours' (`osn/a` and `osn-a` encode alike), so there the
   * transcript's first `cwd` must be in one of these paths too. */
  repoPaths?: string[];
}

/** One or more `~/.claude/projects`-shaped directories. */
export type SessionsRoots = string | string[];

/**
 * Where Claude Code keeps transcripts. It writes them under
 * `$CLAUDE_CONFIG_DIR/projects` when that variable is set, so a session started
 * with a second config directory lands there and not in `~/.claude/projects`.
 * Both are read when both exist: the older one holds the earlier sessions, and
 * the branch filter decides which records belong to the card.
 */
export function defaultSessionsRoots(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const roots: string[] = [];
  const configured = env.CLAUDE_CONFIG_DIR?.replace(/\/+$/, "");
  if (configured) roots.push(`${configured}/projects`);

  if (env.HOME) {
    const home = `${env.HOME}/.claude/projects`;
    if (!roots.includes(home)) roots.push(home);
  }

  return roots;
}

function transcriptFiles(
  sessionsDir: SessionsRoots,
  repoPaths?: string[],
): { file: string; isSubagent: boolean; ownedByRepo: boolean }[] {
  const files: { file: string; isSubagent: boolean; ownedByRepo: boolean }[] = [];

  for (const root of [sessionsDir].flat()) {
    if (!existsSync(root)) continue;

    const patterns: [string, boolean][] = [
      ["*/*.jsonl", false],
      ["*/*/subagents/*.jsonl", true],
      ["*/*/subagents/workflows/*/agent-*.jsonl", true],
    ];

    for (const [pattern, isSubagent] of patterns) {
      const matches = [
        ...new Bun.Glob(pattern).scanSync({ cwd: root, absolute: true, followSymlinks: true }),
      ].toSorted();

      for (const file of matches) {
        files.push({ file, isSubagent, ownedByRepo: ownedByRepo(root, file, repoPaths) });
      }
    }
  }

  return files;
}

function firstLine(file: string): string | null {
  const head = readHead(file, 64 * 1024);
  if (head === null) return null;

  const newline = head.text.indexOf("\n");

  return newline === -1 ? head.text : head.text.slice(0, newline);
}

function readHead(file: string, bytes: number): { text: string; whole: boolean } | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const buffer = Buffer.alloc(bytes);
    const read = readSync(fd, buffer, 0, bytes, 0);

    return { text: buffer.toString("utf8", 0, read), whole: read < bytes };
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function madeHere(record: SessionRecord, isOwned: boolean, repoPaths: string[] = []): boolean {
  if (repoPaths.length === 0) return true;

  return record.cwd === undefined ? isOwned : isInRepo(record.cwd, repoPaths);
}

function isInRepo(cwd: unknown, repoPaths: readonly string[]): boolean {
  if (typeof cwd !== "string") return false;

  return repoPaths.some((path) => `${cwd}/`.startsWith(path.endsWith("/") ? path : `${path}/`));
}

function firstCwd(file: string): string | null {
  const quoted = /"cwd":("(?:[^"\\]|\\.)*")/.exec(readHead(file, 64 * 1024)?.text ?? "")?.[1];

  return quoted === undefined ? null : (JSON.parse(quoted) as string);
}

function ownedByRepo(root: string, file: string, repoPaths: string[] | undefined): boolean {
  if (!repoPaths || repoPaths.length === 0) return true;

  const project = file.slice(root.length + 1).split("/")[0] ?? "";

  return repoPaths.some((path) => {
    const prefix = encodeProjectDir(path);
    if (path.endsWith("/"))
      return project.startsWith(prefix) && isInRepo(firstCwd(file), repoPaths);

    return project === prefix || project.startsWith(`${prefix}-`);
  });
}

function dedupeKey(record: SessionRecord): string | null {
  return record.uuid ?? null;
}

function isAmbiguousBranch(branch: string | undefined): boolean {
  return !branch || branch === "main" || branch === "HEAD";
}

function fallbackClaims(record: SessionRecord): boolean {
  return isAmbiguousBranch(record.gitBranch) && typeof record.sessionId === "string";
}

/**
 * Subagent transcripts that carry no marker and whose own `gitBranch` is not a
 * task branch — so their spend lands on no card at all.
 *
 * Nothing enforces the marker; it is a line a skill instructs an agent to
 * write. This is what makes a forgotten one visible on the next card instead
 * of silently reproducing the under-reporting the marker exists to fix.
 */
export function unattributedSubagentFiles(
  sessionsDir: SessionsRoots,
  options: ReadOptions = {},
): number {
  let count = 0;

  for (const { file, isSubagent, ownedByRepo } of transcriptFiles(sessionsDir, options.repoPaths)) {
    if (!isSubagent || !ownedByRepo) continue;
    if (resolveDispatchBranch(file) !== null) continue;

    const head = firstLine(file);
    if (head === null) continue;

    let record: SessionRecord;
    try {
      record = JSON.parse(head) as SessionRecord;
    } catch {
      continue;
    }

    if (!record.gitBranch || record.gitBranch === "main" || record.gitBranch === "HEAD") count++;
  }

  return count;
}

/**
 * Every task branch a transcript mentions, with its records. One pass, for
 * `backfill`, which cards many branches at once and would otherwise re-read
 * hundreds of megabytes per branch.
 *
 * Shares `readRecordsForBranch`'s rules — marker resolution and `requestId`
 * dedupe — because two readers with different rules produced a backfilled card
 * and a live card that disagreed about the same branch.
 */
export function recordsByBranch(
  sessionsDir: SessionsRoots,
  options: ReadOptions = {},
): Map<string, SessionRecord[]> {
  const byBranch = new Map<string, SessionRecord[]>();
  const seen = new Set<string>();

  for (const { file, isSubagent, ownedByRepo } of transcriptFiles(sessionsDir, options.repoPaths)) {
    const resolved = isSubagent && ownedByRepo ? resolveDispatchBranch(file) : null;
    const sessionBranch = !isSubagent && ownedByRepo ? resolveSessionBranch(file) : null;

    let text: string;
    try {
      text = readFileSync(file, "utf8") as string;
    } catch {
      continue;
    }

    for (const line of text.split("\n")) {
      if (resolved === null && sessionBranch === null && !line.includes('"gitBranch"')) continue;

      let record: SessionRecord;
      try {
        record = JSON.parse(line) as SessionRecord;
      } catch {
        continue;
      }

      const claimed = resolved ?? (fallbackClaims(record) ? sessionBranch : null);
      const branch = claimed ?? record.gitBranch;
      if (!branch || branch === "main" || branch === "HEAD") continue;
      if (claimed === null && !madeHere(record, ownedByRepo, options.repoPaths)) continue;

      const key = dedupeKey(record);
      if (key !== null) {
        if (seen.has(key)) continue;
        seen.add(key);
      }

      const existing = byBranch.get(branch);
      if (existing) existing.push(record);
      else byBranch.set(branch, [record]);
    }
  }

  return byBranch;
}

/**
 * The records belonging to one branch.
 *
 * Two things beyond a `gitBranch` match. A subagent file's branch comes from
 * `resolveDispatchBranch` when the dispatch carried a marker — `gitBranch`
 * there is the *parent session's* and is wrong by construction. And a record
 * present in two session files is returned once; Claude Code sometimes writes
 * one conversation into two files, and both copies are real.
 */
export function readRecordsForBranch(
  sessionsDir: SessionsRoots,
  branch: string,
  options: ReadOptions = {},
): SessionRecord[] {
  const records: SessionRecord[] = [];
  const seen = new Set<string>();

  for (const { file, isSubagent, ownedByRepo } of transcriptFiles(sessionsDir, options.repoPaths)) {
    const resolved = isSubagent && ownedByRepo ? resolveDispatchBranch(file) : null;
    if (resolved !== null && resolved !== branch) continue;

    const sessionBranch = !isSubagent && ownedByRepo ? resolveSessionBranch(file) : null;
    const sessionFallbackApplies = sessionBranch === branch;

    let text: string;
    try {
      text = readFileSync(file, "utf8") as string;
    } catch {
      continue;
    }

    for (const line of text.split("\n")) {
      if (resolved === null && !sessionFallbackApplies && !line.includes(branch)) continue;

      let record: SessionRecord;
      try {
        record = JSON.parse(line) as SessionRecord;
      } catch {
        continue;
      }

      if (resolved === null) {
        const matches =
          (record.gitBranch === branch && madeHere(record, ownedByRepo, options.repoPaths)) ||
          (sessionFallbackApplies && fallbackClaims(record));
        if (!matches) continue;
      }

      const key = dedupeKey(record);
      if (key !== null) {
        if (seen.has(key)) continue;
        seen.add(key);
      }

      records.push(record);
    }
  }

  return records;
}

const gitAnswers = new Map<string, string>();

function git(args: string[]): string {
  const key = args.join("\u0000");
  const memo = gitAnswers.get(key);
  if (memo !== undefined) return memo;

  const result = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  const out = result.success ? result.stdout.toString().trim() : "";
  gitAnswers.set(key, out);

  return out;
}

interface GitAnswer {
  ok: boolean;
  out: string;
}

function gitStatus(root: string, args: string[]): GitAnswer {
  const result = Bun.spawnSync(["git", "-C", root, ...args], { stdout: "pipe", stderr: "pipe" });

  return { ok: result.success, out: result.success ? result.stdout.toString() : "" };
}

/**
 * Read the review reports and count, for each counted finding, whether its line
 * changed after the review ran — or, for a tests finding, whether a test for
 * its file landed after it (`testedPaths`). `null` when no report could be
 * placed.
 *
 * The baseline — the commit the review read — is the newest commit on this
 * branch whose **author** time is no later than the report's mtime. Author
 * time, because a rebase between the review and this run resets every
 * committer time. On this branch only (first parent, after the merge base),
 * because a report left by another branch, or older than this branch's first
 * commit, describes code this branch never had; such a report is not read.
 */
export function summariseReviews(
  root: string,
  base: string,
  files: string[],
): ReviewSummary | null {
  const fs = require("node:fs") as typeof import("node:fs");

  const reports: { text: string; written: number }[] = [];
  for (const file of files) {
    try {
      const text = fs.readFileSync(file, "utf8");
      reports.push({ text, written: Math.floor(fs.statSync(file).mtimeMs / 1000) });
    } catch {}
  }
  if (reports.length === 0) return null;

  const commits = gitStatus(root, ["log", "--first-parent", "--format=%H %at %ct", `${base}..HEAD`])
    .out.split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha, at, ct] = line.split(" ");

      return { sha, at: Number.parseInt(at, 10), ct: Number.parseInt(ct, 10) };
    });

  const summary: ReviewSummary = {
    reports: 0,
    findings: 0,
    located: 0,
    acted_on: 0,
    paired: 0,
    acted_on_paired: 0,
    control_changed: 0,
    acted_on_by_test: 0,
    acted_on_paired_by_test: 0,
  };

  for (const { text, written } of reports) {
    const baseline = commits.find((commit) => commit.at <= written);
    if (baseline === undefined) continue;
    if (baseline === commits[0] && baseline.ct > written) continue;

    summary.reports += 1;

    const findings = parseFindings(text);
    const candidates = findings.map(({ issue }) =>
      issue === null ? [] : locationsIn(issue, root),
    );
    const lengths = lineCounts(
      root,
      baseline.sha,
      candidates.flat().map(({ path }) => path),
    );

    const located = candidates.map((options) =>
      options.find(({ path, line }) => {
        const length = lengths.get(path);

        return length !== undefined && line >= 1 && line <= length;
      }),
    );
    const ranges = changedRangesByPath(
      root,
      baseline.sha,
      located.flatMap((location) => (location ? [location.path] : [])),
    );
    const tested = testedPaths(
      root,
      baseline.sha,
      located.flatMap((location, i) =>
        location &&
        findings[i].kind === "T" &&
        !windowTouched(ranges.get(location.path) ?? [], location.line)
          ? [location.path]
          : [],
      ),
    );

    summary.findings += findings.length;

    for (const [i, location] of located.entries()) {
      if (location === undefined) continue;

      summary.located += 1;
      const changed = ranges.get(location.path) ?? [];
      const lineChanged = windowTouched(changed, location.line);
      const byTest = !lineChanged && findings[i].kind === "T" && tested.has(location.path);
      if (lineChanged || byTest) summary.acted_on += 1;
      if (byTest) summary.acted_on_by_test = (summary.acted_on_by_test ?? 0) + 1;

      const control = controlLine(location.line, lengths.get(location.path) ?? 0);
      if (control === null) continue;

      summary.paired += 1;
      if (lineChanged || byTest) summary.acted_on_paired += 1;
      if (byTest) summary.acted_on_paired_by_test = (summary.acted_on_paired_by_test ?? 0) + 1;
      if (windowTouched(changed, control)) summary.control_changed += 1;
    }
  }

  return summary.reports > 0 ? summary : null;
}

function blobsAt(root: string, sha: string, paths: string[]): Map<string, Uint8Array> {
  const unique = [...new Set(paths)].filter(
    (path) => !path.includes("\n") && path !== ".." && !path.startsWith("../"),
  );
  const blobs = new Map<string, Uint8Array>();
  if (unique.length === 0) return blobs;

  const result = Bun.spawnSync(["git", "-C", root, "cat-file", "--batch"], {
    stdin: Buffer.from(unique.map((path) => `${sha}:${path}\n`).join("")),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (!result.success) return blobs;

  const out = result.stdout;
  let at = 0;
  for (const path of unique) {
    const end = out.indexOf(10, at);
    if (end < 0) break;

    const header = out.subarray(at, end).toString();
    at = end + 1;
    if (header.endsWith(" missing")) continue;

    const [, type, sizeText] = header.split(" ");
    const size = Number.parseInt(sizeText, 10);
    if (!Number.isInteger(size)) break;

    if (type === "blob") blobs.set(path, out.subarray(at, at + size));
    at += size + 1;
  }

  return blobs;
}

function lineCounts(root: string, sha: string, paths: string[]): Map<string, number> {
  const counts = new Map<string, number>();

  for (const [path, body] of blobsAt(root, sha, paths)) {
    let lines = 0;
    for (const byte of body) if (byte === 10) lines += 1;
    if (body.length > 0 && body[body.length - 1] !== 10) lines += 1;
    counts.set(path, lines);
  }

  return counts;
}

const MODULE_REFERENCE =
  /(?:\bfrom|\bimport|\brequire|\bimportActual|[mM]ock|\bmodule|\bURL)\s*(?:\(\s*)?["'](\.{1,2}\/[^"'\n]*)["']/g;

const CODE_EXTENSION = /\.[cm]?[jt]sx?$/;

function moduleId(path: string): string {
  const bare = path.replace(/\/+$/, "").replace(CODE_EXTENSION, "");

  return bare.endsWith("/index") ? bare.slice(0, -"/index".length) : bare;
}

function packageRoots(root: string, paths: string[]): Map<string, string> {
  const ancestors = (path: string): string[] => {
    const parts = path.split("/").slice(0, -1);

    return parts.map((_, i) => parts.slice(0, parts.length - i).join("/"));
  };

  const markers = [
    ...new Set(paths.flatMap(ancestors).flatMap((dir) => [`${dir}/package.json`, `${dir}/tests`])),
  ];
  const present = new Set<string>();
  if (markers.length > 0) {
    const result = Bun.spawnSync(["git", "-C", root, "cat-file", "--batch-check"], {
      stdin: Buffer.from(markers.map((marker) => `HEAD:${marker}\n`).join("")),
      stdout: "pipe",
      stderr: "pipe",
    });
    const answers = result.success ? result.stdout.toString().split("\n") : [];
    markers.forEach((marker, i) => {
      if (answers[i] !== undefined && !answers[i].endsWith(" missing") && answers[i] !== "") {
        present.add(marker.slice(0, marker.lastIndexOf("/")));
      }
    });
  }

  return new Map(
    paths.map((path) => [path, ancestors(path).find((dir) => present.has(dir)) ?? ""]),
  );
}

function testedPaths(root: string, sha: string, paths: string[]): Set<string> {
  const tested = new Set<string>();
  if (paths.length === 0) return tested;

  const packages = packageRoots(root, paths);
  const testDirs = [...new Set(packages.values())].map((pkg) =>
    pkg === "" ? "tests/" : `${pkg}/tests/`,
  );

  const numstat = gitStatus(root, [
    "diff",
    "--numstat",
    "-z",
    "--no-renames",
    sha,
    "HEAD",
    "--",
    ...testDirs.map((dir) => `:(top)${dir}`),
  ]);
  const grown = numstat.out.split("\0").flatMap((entry) => {
    const [added, , ...rest] = entry.split("\t");
    const count = Number(added);

    return rest.length > 0 && Number.isInteger(count) && count > 0 ? [rest.join("\t")] : [];
  });

  const references = new Set<string>();
  for (const [file, body] of blobsAt(root, "HEAD", grown)) {
    const owner = testDirs.reduce<string | undefined>(
      (best, dir) =>
        file.startsWith(dir) && (best === undefined || dir.length > best.length) ? dir : best,
      undefined,
    );
    if (owner === undefined) continue;

    const text = new TextDecoder().decode(body);
    for (const match of text.matchAll(MODULE_REFERENCE)) {
      const resolved = posix.normalize(posix.join(posix.dirname(file), match[1]));
      references.add(`${owner}\0${moduleId(resolved)}`);
    }
  }

  for (const path of paths) {
    const pkg = packages.get(path) ?? "";
    const dir = pkg === "" ? "tests/" : `${pkg}/tests/`;
    if (references.has(`${dir}\0${moduleId(path)}`)) tested.add(path);
  }

  return tested;
}

function changedRangesByPath(
  root: string,
  sha: string,
  paths: string[],
): Map<string, [number, number][]> {
  const unique = [...new Set(paths)];
  const ranges = new Map<string, [number, number][]>();
  if (unique.length === 0) return ranges;

  const diff = gitStatus(root, [
    "diff",
    "-U0",
    "--no-renames",
    sha,
    "HEAD",
    "--",
    ...unique.map((path) => `:(top)${path}`),
  ]);

  for (const section of diff.out.split(/^diff --git /m)) {
    const old = /^--- a\/(.+)$/m.exec(section);
    if (old) ranges.set(old[1], changedRanges(section));
  }

  return ranges;
}

function gh(args: string[]): string | null {
  try {
    const result = Bun.spawnSync(["gh", ...args], { stdout: "pipe", stderr: "pipe" });
    if (!result.success) return null;
    const out = result.stdout.toString().trim();

    return out === "" ? null : out;
  } catch {
    return null;
  }
}

function ghOutput(args: string[]): string | null {
  try {
    const result = Bun.spawnSync(["gh", ...args], { stdout: "pipe", stderr: "pipe" });
    const out = result.stdout.toString().trim();

    return out === "" ? null : out;
  } catch {
    return null;
  }
}

function mergeState(number: number): Pick<BranchPull, "mergedAt" | "state"> {
  const raw = gh(["pr", "view", String(number), "--json", "state,mergedAt"]);
  if (raw === null) return { mergedAt: null, state: null };

  try {
    const parsed = JSON.parse(raw) as { state?: unknown; mergedAt?: unknown };
    const state =
      parsed.state === "MERGED" || parsed.state === "OPEN" || parsed.state === "CLOSED"
        ? parsed.state
        : null;
    const mergedAt =
      typeof parsed.mergedAt === "string" && parsed.mergedAt !== "" ? parsed.mergedAt : null;

    return { mergedAt, state };
  } catch {
    return { mergedAt: null, state: null };
  }
}

const NAME_WITH_OWNER = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

/**
 * This repository's canonical `owner/name`: what `gh repo view` answers for
 * `typed`, or for the checkout when `typed` is null. `gh` follows a renamed
 * owner and returns GitHub's own case, so a comparison against the answer
 * holds under any rename or casing of the name a caller typed.
 *
 * Where `gh` cannot answer, or answers something that is not an `owner/name`
 * pair, the typed name stands in (compared ignoring case by
 * {@link sameRepository}), and with no typed name there is no repository and
 * nothing is fetched. Silent on failure: callers decide what a missing answer
 * means for them.
 */
export function resolveRepo(typed: string | null = null): string | null {
  const answer = gh([
    "repo",
    "view",
    ...(typed === null ? [] : [typed]),
    "--json",
    "nameWithOwner",
    "--jq",
    ".nameWithOwner",
  ]);
  if (answer !== null && NAME_WITH_OWNER.test(answer)) return answer;

  return typed !== null && NAME_WITH_OWNER.test(typed) ? typed : null;
}

/** Whether a linked issue lives in `repo`. GitHub names are case-insensitive. */
export function sameRepository(ref: IssueReference, repo: string): boolean {
  return (
    `${ref.repository.owner.login}/${ref.repository.name}`.toLowerCase() === repo.toLowerCase()
  );
}

interface ResolvedIdentity {
  prNumber: number | null;
  issueNumber: number | null;
  labels: string[];
  method: ComplexityMethod;
  declared: number | null;
  issues: number;
}

function fetchIssueLabels(issue: number, repo: string): string[] | null {
  const raw = gh(["issue", "view", String(issue), "--repo", repo, "--json", "labels"]);
  if (raw === null) return null;

  try {
    const parsed = JSON.parse(raw) as { labels?: { name?: unknown }[] };
    if (!Array.isArray(parsed.labels)) return null;

    return parsed.labels.map((label) => label.name).filter((name) => typeof name === "string");
  } catch {
    return null;
  }
}

const TRACKER_QUERY_CAP = 50;

interface TrackerIssueNode {
  labels?: { nodes?: { name?: unknown }[] };
}

const GRAPHQL_INT_MAX = 2 ** 31 - 1;

/**
 * The rating labels of each tracker issue in one `gh api graphql` answer to
 * {@link fetchTrackerLabels}'s query, keyed by {@link issueKey}, through
 * {@link ratingLabels}. An issue whose alias is `null` or missing — a number
 * that is not an issue, or one this token cannot read — is left out, as is
 * every issue when the repository itself is `null` (a token that cannot see
 * the tracker) or the output is not JSON.
 */
export function trackerLabelsFromAnswer(
  raw: string | null,
  issues: ForeignIssue[],
): Map<string, string[]> {
  const read = new Map<string, string[]>();
  if (raw === null) return read;

  let parsed: { data?: { repository?: Record<string, TrackerIssueNode | null> | null } };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return read;
  }

  const repository = parsed.data?.repository;
  if (repository === null || typeof repository !== "object") return read;

  for (const issue of issues) {
    const names = repository[`i${issue.number}`]?.labels?.nodes;
    if (!Array.isArray(names)) continue;

    read.set(
      issueKey(issue),
      ratingLabels(names.map((label) => label.name).filter((name) => typeof name === "string")),
    );
  }

  return read;
}

function fetchTrackerLabels(issues: ForeignIssue[]): Map<string, string[]> {
  const wanted = issues.filter((issue) => issue.repo.toLowerCase() === TRACKER_REPO);
  const askable =
    wanted.length > 0 &&
    wanted.length <= TRACKER_QUERY_CAP &&
    wanted.every((issue) => Number.isSafeInteger(issue.number) && issue.number <= GRAPHQL_INT_MAX);
  if (!askable) return new Map();

  const [owner, name] = TRACKER_REPO.split("/");
  const fields = wanted
    .map(
      (issue) =>
        `i${issue.number}: issue(number: ${issue.number}) { labels(first: 20) { nodes { name } } }`,
    )
    .join(" ");

  return trackerLabelsFromAnswer(
    ghOutput([
      "api",
      "graphql",
      "-f",
      `query=query { repository(owner: "${owner}", name: "${name}") { ${fields} } }`,
    ]),
    wanted,
  );
}

function resolveIdentity(branch: string, explicitIssue: number | null): ResolvedIdentity {
  const miss: ResolvedIdentity = {
    prNumber: null,
    issueNumber: explicitIssue,
    labels: [],
    method: "none",
    declared: null,
    issues: 0,
  };

  const repo = resolveRepo();
  const listed = gh([
    "pr",
    "list",
    "--head",
    branch,
    "--state",
    "all",
    "--limit",
    "10",
    "--json",
    "number,isCrossRepository,body,closingIssuesReferences",
  ]);
  if (listed === null) return miss;

  let pulls: {
    number: number;
    isCrossRepository?: boolean;
    body: string | null;
    closingIssuesReferences: IssueReference[];
  }[];
  try {
    pulls = JSON.parse(listed) as typeof pulls;
  } catch {
    return miss;
  }

  const pull = pulls.find((candidate) => candidate.isCrossRepository !== true);
  if (pull === undefined) return miss;

  const onBranch = git(["rev-parse", "--abbrev-ref", "HEAD"]) === branch;
  const plan = onBranch ? readTextFile(`${repoRoot()}/NEW-FEAT.md`) : null;

  const selection = selectIssues({
    body: pull.body ?? "",
    refs: pull.closingIssuesReferences ?? [],
    repo,
    preferred: plan === null ? null : newFeatIssue(plan, branch, repo),
    closedFromBody: true,
  });

  const refs = pull.closingIssuesReferences ?? [];
  const body = bodyIssueLinks(pull.body ?? "", repo);
  const elsewhere = new Set([
    ...body.foreignCloses.map((issue) => issue.number),
    ...body.foreignPartOf.map((issue) => issue.number),
    ...refs.filter((ref) => repo === null || !sameRepository(ref, repo)).map((ref) => ref.number),
  ]);
  const here = new Set([...selection.closed, ...selection.partOf]);
  const refused =
    explicitIssue !== null && elsewhere.has(explicitIssue) && !here.has(explicitIssue);
  if (refused) {
    process.stderr.write(
      `⚠️  pr-metrics: --issue ${explicitIssue} is the number of another repository's issue that pull request #${pull.number} links, and a card is public, so the card names no issue.\n`,
    );
  }
  const issueNumber = refused ? null : (explicitIssue ?? selection.issue);

  if (issueNumber === null && selection.candidates.length > 1) {
    process.stderr.write(
      `⚠️  pr-metrics: pull request #${pull.number} closes ${selection.candidates.map((n) => `#${n}`).join(", ")} and nothing says which one the branch was cut for, so the card names none. Its rating is still their sum. Pass --issue to name one.\n`,
    );
  }

  const identity = { ...miss, prNumber: pull.number, issueNumber };
  if (repo === null) return { ...identity, method: "not-fetched" };

  const labels = new Map<number, string[] | null>();
  for (const issue of selection.closed) labels.set(issue, fetchIssueLabels(issue, repo));

  const rated = issuesToRate(selection);
  const labelsElsewhere = fetchTrackerLabels(rated.elsewhere);

  const decision = decideComplexity(selection, labels, labelsElsewhere);
  if (decision.unrated.length > 0) {
    process.stderr.write(
      `⚠️  pr-metrics: no complexity: rating on ${issuesForWarning(decision.unrated)}, so the sum of what pull request #${pull.number} closes is unknown and the card records none.\n`,
    );
  }
  const unread = rated.elsewhere.filter((issue) => !labelsElsewhere.has(issueKey(issue)));
  if (unread.length > 0) {
    process.stderr.write(
      `⚠️  pr-metrics: could not read ${issuesForWarning(unread.map(issueKey))}, which pull request #${pull.number} closes, so the card records not-fetched. Only ${TRACKER_REPO} is asked, at most ${TRACKER_QUERY_CAP} issues, and only with a token that can read it.\n`,
    );
  }

  return {
    ...identity,
    labels: issueNumber === null ? [] : (labels.get(issueNumber) ?? []),
    method: decision.method,
    declared: decision.declared,
    issues: decision.issues,
  };
}

function readTextFile(path: string): string | null {
  try {
    return readFileSync(path, "utf8") as string;
  } catch {
    return null;
  }
}

/**
 * The branch a stacked branch was cut from, as `wiki/conventions/stacked-prs.md`
 * tells a worktree to record it (`git config branch.<name>.gh-merge-base`), or
 * `null` for an unstacked branch. The parent is read from `origin` when the
 * remote has it, so the diff runs against what the pull request will merge into.
 */
export function parentBranch(branch: string): string | null {
  const parent = git(["config", "--get", `branch.${branch}.gh-merge-base`]);
  if (!parent || parent.startsWith("-")) return null;

  return git(["rev-parse", "--verify", "--quiet", `origin/${parent}`])
    ? `origin/${parent}`
    : parent;
}

function proseOnly(body: string): string {
  let uncommented = "";
  for (let at = 0; ;) {
    const open = body.indexOf("<!--", at);
    if (open === -1) {
      uncommented += body.slice(at);
      break;
    }
    uncommented += body.slice(at, open);
    const close = body.indexOf("-->", open + 4);
    if (close === -1) break;
    at = close + 3;
  }

  const kept: string[] = [];
  let fence: string | null = null;

  for (const line of uncommented.split("\n")) {
    const trimmed = line.trimStart();
    const marker = trimmed.startsWith("```") ? "```" : trimmed.startsWith("~~~") ? "~~~" : null;
    if (fence !== null) {
      if (marker === fence) fence = null;
      continue;
    }
    if (marker !== null) {
      fence = marker;
      continue;
    }
    if (trimmed.startsWith("|")) continue;

    kept.push(withoutCodeSpans(line));
  }

  return kept.join("\n");
}

function withoutCodeSpans(line: string): string {
  if (!line.includes("`")) return line;

  let out = "";
  let at = 0;
  const unmatched = new Set<number>();

  while (at < line.length) {
    const open = line.indexOf("`", at);
    if (open === -1) {
      out += line.slice(at);
      break;
    }
    let end = open;
    while (line[end] === "`") end += 1;
    const run = end - open;
    out += line.slice(at, open);

    const close = unmatched.has(run) ? -1 : findRun(line, run, end);
    if (close === -1) {
      unmatched.add(run);
      out += line.slice(open, end);
      at = end;
    } else {
      at = close + run;
    }
  }

  return out;
}

function findRun(line: string, length: number, from: number): number {
  const ticks = "`".repeat(length);
  for (let at = line.indexOf(ticks, from); at !== -1; at = line.indexOf(ticks, at + 1)) {
    const before = at > 0 && line[at - 1] === "`";
    const after = line[at + length] === "`";
    if (!before && !after) return at;
    let end = at;
    while (line[end] === "`") end += 1;
    at = end - 1;
  }

  return -1;
}

/**
 * The issues a pull-request body links with a closing or `Part of` keyword, in
 * body order, from its prose only (see {@link proseOnly}).
 *
 * A bare `#N` is this repository's issue. A qualified `owner/name#N` is this
 * repository's when it names `repo`, and otherwise another repository's: it
 * goes to `foreignCloses` or `foreignPartOf` with the repository as written,
 * never to `closes` or `partOf`. With no `repo`, every qualified reference is
 * foreign.
 */
export interface BodyIssueLinks {
  /** This repository's issues the pull request closes on merge. */
  closes: number[];
  /** Issues it only advances: a `Part of` line, for partial work. */
  partOf: number[];
  /** Another repository's issues it closes, each once. */
  foreignCloses: ForeignIssue[];
  /** Another repository's issues it only advances, each once. */
  foreignPartOf: ForeignIssue[];
}

export function bodyIssueLinks(body: string, repo: string | null = null): BodyIssueLinks {
  const matches = proseOnly(body).matchAll(
    /\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?|part\s+of)(?::\s*|\s+)([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)?#(\d+)\b/gi,
  );
  const closes = new Set<number>();
  const partOf = new Set<number>();
  const foreignCloses = new Map<string, ForeignIssue>();
  const foreignPartOf = new Map<string, ForeignIssue>();

  for (const [, keyword = "", qualifier, digits = ""] of matches) {
    const number = Number(digits);
    const here =
      qualifier === undefined || (repo !== null && qualifier.toLowerCase() === repo.toLowerCase());
    const advances = /^part/i.test(keyword);

    if (!here) {
      const issue = { repo: qualifier, number };
      const into = advances ? foreignPartOf : foreignCloses;
      if (!into.has(issueKey(issue))) into.set(issueKey(issue), issue);
      continue;
    }
    if (advances) partOf.add(number);
    else closes.add(number);
  }

  return {
    closes: [...closes],
    partOf: [...partOf],
    foreignCloses: [...foreignCloses.values()],
    foreignPartOf: [...foreignPartOf.values()],
  };
}

/** What a pull request links, and which of its issues is the branch's own. */
export interface IssueSelection {
  /** The issue the branch was cut for, or `null` when nothing says. */
  issue: number | null;
  /** Issues in this repository the pull request closes, each once. */
  closed: number[];
  /** Issues in this repository it only advances. */
  partOf: number[];
  /** It also closes an issue in another repository: one GitHub lists, or one
   * a `Closes` line in the body names, whether or not it is in
   * `closedElsewhere`. */
  foreign: boolean;
  /** Issues in other repositories it closes, each once, by the same rule as
   * `closed`. */
  closedElsewhere: ForeignIssue[];
  /** Issues in other repositories it only advances, each once. */
  partOfElsewhere: ForeignIssue[];
  /** When `issue` is null: the issues it could have been, for the warning. */
  candidates: number[];
}

/**
 * Name the branch's own issue and the set it closes, from the pull request's
 * body and GitHub's `closingIssuesReferences`.
 *
 * The issue, first that applies: `preferred` (the branch's `NEW-FEAT.md`)
 * when the pull request links it; the first `Closes` line of the body; the
 * first `Part of` line; the one reference GitHub lists. Never a position in
 * GitHub's list: it is ordered by issue number, not by what the branch was cut
 * for. `preferred` only chooses among the pull request's own links — a scratch
 * file never introduces an issue the pull request does not name.
 *
 * The closed set, in this repository and in others: an open pull request
 * (`closedFromBody`) is credited with its body's `Closes` lines as well as
 * GitHub's references, since a stacked pull request has none of the latter
 * until it is retargeted. A merged one is credited with GitHub's references
 * alone — they are what the merge closed.
 */
export function selectIssues(input: {
  body: string;
  refs: IssueReference[];
  repo: string | null;
  preferred?: number | null;
  closedFromBody: boolean;
}): IssueSelection {
  const { body, refs, repo, preferred = null, closedFromBody } = input;
  const links = bodyIssueLinks(body, repo);
  const here = repo === null ? [] : refs.filter((ref) => sameRepository(ref, repo));
  const referenced = [...new Set(here.map((ref) => ref.number))];

  const closed = [...new Set([...(closedFromBody ? links.closes : []), ...referenced])];
  const partOf = links.partOf.filter((number) => !closed.includes(number));
  const foreign = links.foreignCloses.length > 0 || here.length < refs.length;
  const linked = new Set([...closed, ...partOf, ...links.closes]);

  const closedElsewhere = new Map<string, ForeignIssue>();
  const elsewhere = [
    ...(closedFromBody ? links.foreignCloses : []),
    ...refs
      .filter((ref) => repo === null || !sameRepository(ref, repo))
      .map((ref) => ({
        repo: `${ref.repository.owner.login}/${ref.repository.name}`,
        number: ref.number,
      })),
  ];
  for (const issue of elsewhere) {
    if (!closedElsewhere.has(issueKey(issue))) closedElsewhere.set(issueKey(issue), issue);
  }
  const partOfElsewhere = links.foreignPartOf.filter(
    (issue) => !closedElsewhere.has(issueKey(issue)),
  );

  const issue =
    (preferred !== null && linked.has(preferred) ? preferred : null) ??
    links.closes[0] ??
    links.partOf[0] ??
    (referenced.length === 1 ? (referenced[0] ?? null) : null);

  return {
    issue,
    closed,
    partOf,
    foreign,
    closedElsewhere: [...closedElsewhere.values()],
    partOfElsewhere,
    candidates: issue === null && referenced.length > 1 ? referenced : [],
  };
}

/** The issues a pull request's rating sums, in this repository and in others. */
export interface RatedIssues {
  /** This repository's issues, by number. */
  here: number[];
  /** Other repositories' issues, by repository and number. */
  elsewhere: ForeignIssue[];
}

/**
 * The issues a pull request's rating sums: every issue in this repository it
 * closes or, when it links no issue here at all, every issue in another
 * repository it closes.
 *
 * Beside an issue here, the tracker issues a pull request closes are mostly
 * its own review's findings, which `prep-pr` files and the branch fixes. The
 * issue here states the work; adding the findings' ratings would make a branch
 * whose review found more read as cheaper per point. A pull request that links
 * nothing here, such as one cut for a tracker finding, has no other rating.
 */
export function issuesToRate(selection: IssueSelection): RatedIssues {
  const linkedHere = selection.closed.length > 0 || selection.partOf.length > 0;

  return { here: selection.closed, elsewhere: linkedHere ? [] : selection.closedElsewhere };
}

/** The denominator a card records, and the closed issues that had no rating,
 * as `#N` or `owner/name#N`. */
export interface ComplexityDecision {
  declared: number | null;
  method: ComplexityMethod;
  issues: number;
  unrated: string[];
}

/**
 * The declared complexity of what a pull request does: the sum of the ratings
 * of the issues {@link issuesToRate} names.
 *
 * Summed, because a branch that closes three issues did three issues' work,
 * and dividing its spend by one of their ratings makes it read three times as
 * expensive as it was. The sum is `confirmed` only when every part is. It is
 * unknown — never partial — when one closed issue has no rating or its labels
 * could not be read: a partial sum understates the work the same way one
 * issue's rating does.
 *
 * `labels` holds this repository's issues by number, `null` for a lookup that
 * did not land (`lookup-failed`). `labelsElsewhere` holds another repository's
 * by {@link issueKey}, rating labels only; one missing from it was not read,
 * and the sum is `not-fetched`.
 *
 * A pull request that rates nothing but advances an issue (`Part of`), here or
 * elsewhere, records `part-of`: that issue's rating describes more than the
 * branch did. One whose body closes another repository's issue that GitHub did
 * not register records `not-fetched`: a rating may exist there, unread.
 */
export function decideComplexity(
  selection: IssueSelection,
  labels: Map<number, string[] | null>,
  labelsElsewhere: Map<string, string[] | null>,
): ComplexityDecision {
  const unknown = (method: ComplexityMethod, unrated: string[] = []): ComplexityDecision => ({
    declared: null,
    method,
    issues: 0,
    unrated,
  });
  const sum = (parts: { name: string; labels: string[] }[]): ComplexityDecision => {
    const ratings = parts.map((part) => declaredFromLabels(part.labels));
    const unrated = parts.filter((_, i) => ratings[i]?.declared === null).map((part) => part.name);
    if (unrated.length > 0) return unknown("none", unrated);

    return {
      declared: ratings.reduce((total, rating) => total + (rating.declared ?? 0), 0),
      method: ratings.some((rating) => rating.method === "unconfirmed")
        ? "unconfirmed"
        : "confirmed",
      issues: ratings.length,
      unrated: [],
    };
  };
  const rated = issuesToRate(selection);

  if (rated.here.length > 0) {
    const found = rated.here.map((issue) => labels.get(issue) ?? null);
    if (found.some((names) => names === null)) return unknown("lookup-failed");

    return sum(rated.here.map((issue, i) => ({ name: `#${issue}`, labels: found[i] ?? [] })));
  }

  if (selection.partOf.length > 0) return unknown("part-of");

  if (rated.elsewhere.length > 0) {
    const found = rated.elsewhere.map((issue) => labelsElsewhere.get(issueKey(issue)) ?? null);
    if (found.some((names) => names === null)) return unknown("not-fetched");

    return sum(
      rated.elsewhere.map((issue, i) => ({
        name: `${issue.repo}#${issue.number}`,
        labels: found[i] ?? [],
      })),
    );
  }

  if (selection.partOfElsewhere.length > 0) return unknown("part-of");
  if (selection.foreign) return unknown("not-fetched");

  return unknown("none");
}

const NEW_FEAT_HEADER_LINES = 30;

/**
 * The issue a branch's `NEW-FEAT.md` names, or `null`.
 *
 * `new-feat` writes the file at the root of the checkout and opens it with the
 * branch name and an `Issue:` line. It is untracked scratch, so it survives a
 * branch switch in a reused checkout: the file speaks for `branch` only when
 * its first lines name that branch as a whole word. The issue is the first
 * reference on the first line labelled `Issue` or `Issues` (followed by `:` or,
 * in a table, `|`). A bare `#N`, `<repo>#N` or an issues URL of `repo` is this
 * repository's, and a Markdown link counts by its target, not its text; any
 * other repository's reference — the private tracker's above all — ends the
 * search with no number, so a tracker number is never read as a public issue.
 */
export function newFeatIssue(text: string, branch: string, repo: string | null): number | null {
  const header = text.split("\n", NEW_FEAT_HEADER_LINES);
  const namesBranch = header.some((line) => {
    for (let at = line.indexOf(branch); at !== -1; at = line.indexOf(branch, at + 1)) {
      const before = line[at - 1] ?? "";
      const after = line[at + branch.length] ?? "";
      if (!/[\w./-]/.test(before) && !/[\w./-]/.test(after)) return true;
    }

    return false;
  });
  if (!namesBranch) return null;

  const labelled = header.find((line) => /^\s*(?:[-*]\s+|\|\s*)?\**Issues?\**\s*[:|]/i.test(line));
  if (labelled === undefined) return null;

  const value = labelled
    .replace(/^\s*(?:[-*]\s+|\|\s*)?\**Issues?\**\s*[:|]/i, "")
    .replaceAll(/\[[^\]\n]*\]\(([^)\s]*)\)/g, " $1 ");
  const reference =
    /(?:https?:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/issues\/(\d+))|(?:([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)#(\d+))|(?:(?<![\w/.-])#(\d+))/.exec(
      value,
    );
  if (reference === null) return null;

  const [, urlRepo, urlNumber, refRepo, refNumber, bareNumber] = reference;
  if (bareNumber !== undefined) return Number(bareNumber);

  const named = urlRepo ?? refRepo ?? "";
  const number = urlNumber ?? refNumber ?? "";

  return repo !== null && named.toLowerCase() === repo.toLowerCase() ? Number(number) : null;
}

function flag(name: string): string | null {
  const index = Bun.argv.indexOf(`--${name}`);

  return index >= 0 && Bun.argv[index + 1] ? Bun.argv[index + 1] : null;
}

if (import.meta.main) {
  const branch = flag("branch") ?? git(["rev-parse", "--abbrev-ref", "HEAD"]);

  if (!branch || branch === "HEAD") {
    console.error("❌ pr-metrics: could not resolve a branch name. Pass --branch.");
    process.exit(1);
  }

  if (branch === "main") {
    console.error("❌ pr-metrics: refusing to card `main` — a card describes one task's branch.");
    process.exit(1);
  }

  const outDir = flag("out-dir") ?? defaultMetricsDir();
  const slugPath = `${outDir}/${branchSlug(branch)}.json`;

  const slugCard = readCardFile(slugPath);
  const ownCard = slugCard !== null && slugCard.pr.branch === branch ? slugCard : null;

  const skipExisting =
    Bun.argv.includes("--if-absent") && flag("format") !== "markdown" && ownCard !== null;

  if (skipExisting) {
    console.log(`pr-metrics: ${slugPath} already exists — leaving it alone (--if-absent).`);
    process.exit(0);
  }

  const issueLabels = (flag("issue-labels") ?? "").split(",").filter(Boolean);

  const fromLabels = declaredFromLabels(issueLabels);
  const override = flag("complexity");

  const explicitIssue = flag("issue") ? Number.parseInt(flag("issue") as string, 10) : null;
  const resolved =
    Bun.argv.includes("--resolve-issue") && issueLabels.length === 0
      ? resolveIdentity(branch, explicitIssue)
      : null;

  const prNumber = flag("pr")
    ? Number.parseInt(flag("pr") as string, 10)
    : (resolved?.prNumber ?? null);

  const reused =
    prNumber !== null &&
    ownCard !== null &&
    typeof ownCard.pr.number === "number" &&
    ownCard.pr.number !== prNumber;
  const outPath = reused ? `${outDir}/${cardFileName(branch, prNumber, false)}` : slugPath;
  const onDisk = reused ? readCardFile(outPath) : slugCard;
  const existing = onDisk !== null && onDisk.pr.branch === branch ? onDisk : null;

  const owner = otherPullRequest(onDisk, prNumber);

  if (owner !== null) {
    const thisRun = prNumber === null ? "names no pull request" : `is for #${prNumber}`;
    process.stderr.write(
      [
        `❌ pr-metrics: ${outPath} is the card for pull request #${owner}, and this run ${thisRun}.`,
        "   Transcripts are joined to a card by branch name alone, so this card would carry",
        `   #${owner}'s sessions as well. Nothing was written.`,
        "   - `gh` named the wrong pull request, or none: pass --pr <n>.",
        "   - Another branch name flattens to the same file: report it.",
        `   - Both pull requests are one piece of work: delete ${outPath} and run again.`,
        "",
      ].join("\n"),
    );
    process.exit(1);
  }

  const resolveMerges = Bun.argv.includes("--resolve-issue");
  const others: BranchPull[] = branchCards(outDir, branch)
    .filter(({ card: c }) => typeof c.pr.number === "number" && c.pr.number !== prNumber)
    .map(({ card: c }): BranchPull => {
      const number = c.pr.number as number;
      if (typeof c.pr.merged_at === "string") {
        return { number, mergedAt: c.pr.merged_at, state: "MERGED" };
      }

      const asked = resolveMerges ? mergeState(number) : null;

      return { number, mergedAt: asked?.mergedAt ?? null, state: asked?.state ?? null };
    });

  let selfMergedAt = flag("merged-at") ?? existing?.pr.merged_at ?? null;
  if (selfMergedAt === null && others.length > 0 && resolveMerges && prNumber !== null) {
    selfMergedAt = mergeState(prNumber).mergedAt;
  }

  const window = recordWindow({ mergedAt: selfMergedAt }, others);

  if (window.kind === "unplaceable" && window.pull === null) {
    process.stderr.write(
      [
        `❌ pr-metrics: this run's own merge time, ${JSON.stringify(selfMergedAt)}, is not a date, so`,
        "   it cannot be placed beside the other pull requests on this branch name.",
        "   Nothing was written. Pass --merged-at as an ISO 8601 time.",
        "",
      ].join("\n"),
    );
    process.exit(1);
  }

  if (window.kind === "unplaceable") {
    const otherFile = branchCards(outDir, branch).find((c) => c.card.pr.number === window.pull);
    const why =
      window.reason === "closed"
        ? [
            `   #${window.pull} closed without merging, so no merge separates its sessions from this run's.`,
            `   - Both pull requests are one piece of work: delete ${outDir}/${otherFile?.file ?? `${branchSlug(branch)}.json`} and run again.`,
          ]
        : [
            `   #${window.pull}'s merge time is unknown: its card has no merged_at${
              resolveMerges ? " and `gh` did not answer" : ""
            }.`,
            resolveMerges
              ? "   - Run again once `gh` can reach GitHub."
              : "   - Run again with --resolve-issue, so `gh` can supply it.",
          ];
    process.stderr.write(
      [
        `❌ pr-metrics: branch \`${branch}\` also carried pull request #${window.pull}, and this run`,
        "   cannot tell which of the branch's sessions are whose. Nothing was written.",
        ...why,
        "",
      ].join("\n"),
    );
    process.exit(1);
  }

  const sessionsDir: SessionsRoots = flag("sessions-dir") ?? defaultSessionsRoots();
  const base = flag("base") ?? parentBranch(branch) ?? "origin/main";
  const records = recordsInWindow(
    readRecordsForBranch(sessionsDir, branch, { repoPaths: repoProjectPaths() }),
    window,
  );

  const numstat = git(["diff", "--numstat", `${base}...HEAD`]);
  const commits = git(["rev-list", "--count", `${base}..HEAD`]);
  const diff = parseNumstat(numstat, Number.parseInt(commits, 10) || 0);

  const namedReports = flag("review-reports");
  const root = repoRoot();
  const reportFiles = (namedReports?.split(",").filter(Boolean) ?? DEFAULT_REVIEW_REPORTS).map(
    (file) => (file.startsWith("/") ? file : `${root}/${file}`),
  );
  const review =
    namedReports === null && existing?.review != null
      ? existing.review
      : Bun.argv.includes("--if-absent")
        ? null
        : summariseReviews(root, base, reportFiles);

  const card = buildCard(records, diff, {
    branch,
    prNumber,
    issueNumber: resolved === null ? explicitIssue : resolved.issueNumber,
    issueType: flag("issue-type"),
    issueLabels: resolved === null ? issueLabels : resolved.labels,
    declaredComplexity: override
      ? Number.parseInt(override, 10)
      : (resolved?.declared ?? fromLabels.declared),
    complexityMethod:
      flag("complexity-method") ?? (override ? "manual" : (resolved?.method ?? fromLabels.method)),
    complexityIssues: override ? 0 : (resolved?.issues ?? (fromLabels.declared === null ? 0 : 1)),
    baseSha: git(["rev-parse", base]) || null,
    headSha: git(["rev-parse", "HEAD"]) || null,
    mergedAt: selfMergedAt,
    phase: flag("phase") === "at-merge" ? "at-merge" : "at-open",
    generatedAt: new Date().toISOString(),
    review,
  });

  if (flag("format") === "markdown") {
    console.log(renderDetails(card, outPath.slice(outDir.length + 1)));
    process.exit(0);
  }

  if (existing === null || !sameApartFromGeneratedAt(existing, card)) {
    writeCard(
      flag("out-dir"),
      outPath.slice(outDir.length + 1),
      `${JSON.stringify(card, null, 2)}\n`,
    );
  }

  if (records.length === 0) {
    console.warn(
      `⚠️  pr-metrics: no session records matched branch \`${branch}\` under ${[sessionsDir].flat().join(" or ")}.`,
    );
    console.warn("   The card still carries the diff; spend and interaction are zero.");
  }

  const unattributed = unattributedSubagentFiles(sessionsDir, { repoPaths: repoProjectPaths() });
  if (unattributed > 0) {
    console.warn(
      `⚠️  pr-metrics: ${unattributed} subagent transcript(s) carry no TASK-BRANCH marker and sit`,
    );
    console.warn("   under a `main`/`HEAD` session, so their spend lands on no card. See");
    console.warn("   wiki/conventions/session-metrics.md §Attributing subagent spend.");
  }

  const unknownOrigins = unknownQueuedOrigins(records);
  if (unknownOrigins.length > 0) {
    process.stderr.write(
      `⚠️  pr-metrics: queued record(s) from an unknown sender (${unknownOrigins.join(", ")}) count as no turn.\n` +
        "   If a person typed them, add the kind to queuedByPerson in tools/pr-metrics/index.ts.\n",
    );
  }

  if (card.spend.unpriced_models.length > 0) {
    console.warn(
      `⚠️  pr-metrics: no rate for ${card.spend.unpriced_models.join(", ")} — cost excludes it.`,
    );
    console.warn("   Add it to MODEL_RATES in tools/pr-metrics/index.ts.");
  }

  console.log(`✅ pr-metrics: wrote ${outPath}`);
  console.log(
    `   $${card.spend.usd_equivalent.toFixed(2)} · ${card.window.sessions} session(s) · ` +
      `+${card.diff.loc.source.added}/-${card.diff.loc.source.deleted} source · ` +
      `${card.interaction.user_turns} turn(s)`,
  );
}
