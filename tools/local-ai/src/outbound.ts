import { timingSafeEqual } from "node:crypto";

import type { Env } from "@musubi/ai/env";
import { featureOf } from "@musubi/ai/features";

const MESSAGES_URL = "https://api.anthropic.com/v1/messages";

/** The tokens a reply says it used. */
export interface ReplyUsage {
  readonly input: number;
  readonly output: number;
}

/**
 * A finished message whose text is `text`, after a thinking block unless
 * `thinking` is false. A null `usage` leaves the field out.
 */
export interface AnswerReply {
  readonly kind: "answer";
  readonly text: string;
  readonly thinking?: false;
  readonly usage: ReplyUsage | null;
}

/** A message that ended for `reason`, with `text` as far as it got. */
export interface StoppedReply {
  readonly kind: "stopped";
  readonly reason: string;
  readonly text: string;
  readonly usage: ReplyUsage;
}

/**
 * A refusal. `partial` is the output that came before it, if any did;
 * `thinkingOnly` puts a thinking block alone there instead.
 */
export interface RefusalReply {
  readonly kind: "refusal";
  readonly category: string | null;
  readonly partial?: string;
  readonly thinkingOnly?: true;
  readonly explanation?: string;
  readonly usage: ReplyUsage;
}

/** An HTTP error. */
export interface ErrorReply {
  readonly kind: "error";
  readonly status: number;
  readonly type: string;
  readonly message: string;
}

/** A redirect to `location`. */
export interface RedirectReply {
  readonly kind: "redirect";
  readonly status: 302 | 307;
  readonly location: string;
}

/**
 * A 200 whose body is not JSON (`unreadable`), ends part of the way through
 * (`cut`) or stops there without ending (`stalled`), or no answer at all
 * (`hang`), until the Worker gives up. With `unreachable` the `fetch` itself
 * rejects, for a call in the test's own process.
 */
export interface LostReply {
  readonly kind: "unreadable" | "cut" | "stalled" | "hang" | "unreachable";
}

/** One answer of the stand-in for Anthropic. */
export type Reply =
  | AnswerReply
  | StoppedReply
  | RefusalReply
  | ErrorReply
  | RedirectReply
  | LostReply;

/** What a probe is answered where nobody queues replies. */
export const PROBE_REPLY = "This is the local stand-in, not a model.";

/** How a stand-in answers when no reply is queued. */
export interface StandInOptions {
  /** Answers a `probe` with {@link PROBE_REPLY} when none is queued. */
  readonly answersProbes?: boolean;
}

/** A request the Worker sent, less its key. */
export interface ProviderRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** The stand-in for Anthropic, as a test drives it. */
export interface StandIn {
  /** Every request that reached it with the key, in order. */
  readonly requests: readonly ProviderRequest[];
  /** Every request it turned away: one with no key or another, or one to another address. */
  readonly refused: readonly ProviderRequest[];
  /** Queues the answer to one request. With none queued, a request gets a 500, or {@link StandInOptions}. */
  next(reply: Reply): void;
  /** Queues an answer that waits until the function it returns is called. */
  nextWhenTold(reply: Reply): () => void;
  /** Waits until `count` requests have come in all, or for `capMs`; says whether they did. */
  arrived(count: number, capMs?: number): Promise<boolean>;
  /** The fetch the Worker's outbound calls go to, in Miniflare or in a test's own process. */
  handle(request: Request): Promise<Response>;
}

const usageOf = (usage: ReplyUsage) => ({
  input_tokens: usage.input,
  output_tokens: usage.output,
  cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 },
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  inference_geo: "not_available",
  output_tokens_details: null,
  server_tool_use: null,
  service_tier: "standard",
  speed: null,
});

const THINKING = { type: "thinking", thinking: "", signature: "local-ai-signature" };

const textBlock = (text: string) => ({ type: "text", text, citations: null });

function messageOf(reply: AnswerReply | StoppedReply | RefusalReply) {
  const refusal = reply.kind === "refusal";
  const text = refusal ? reply.partial : reply.text;
  const thought = reply.kind === "answer" && reply.thinking === false ? [] : [THINKING];
  const thoughtAlone = refusal && reply.thinkingOnly === true ? [THINKING] : [];
  const message = {
    id: "msg_local_ai",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    container: null,
    content: text === undefined ? thoughtAlone : [...thought, textBlock(text)],
    diagnostics: null,
    stop_reason:
      reply.kind === "answer" ? "end_turn" : reply.kind === "refusal" ? "refusal" : reply.reason,
    stop_sequence: null,
    stop_details: refusal
      ? { type: "refusal", category: reply.category, explanation: reply.explanation ?? null }
      : null,
  };
  return reply.usage === null ? message : { ...message, usage: usageOf(reply.usage) };
}

const JSON_HEADERS = { "content-type": "application/json" };

const errorBody = (type: string, message: string) =>
  JSON.stringify({ type: "error", error: { type, message }, request_id: "req_local_ai" });

const BODY_START = '{"id":"msg_local_ai","type":"mess';

const stalledBody = () =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(BODY_START));
    },
  });

const cutBody = () =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(BODY_START));
    },
    async pull(controller) {
      await Bun.sleep(50);
      controller.error(new Error("the stand-in cut the connection"));
    },
  });

async function responseOf(reply: Reply): Promise<Response> {
  switch (reply.kind) {
    case "answer":
    case "stopped":
    case "refusal":
      return new Response(JSON.stringify(messageOf(reply)), { headers: JSON_HEADERS });
    case "error":
      return new Response(errorBody(reply.type, reply.message), {
        status: reply.status,
        headers: JSON_HEADERS,
      });
    case "redirect":
      return new Response(null, { status: reply.status, headers: { location: reply.location } });
    case "unreadable":
      return new Response("<html>not a message", { headers: JSON_HEADERS });
    case "cut":
      return new Response(cutBody(), { headers: JSON_HEADERS });
    case "stalled":
      return new Response(stalledBody(), { headers: JSON_HEADERS });
    case "hang":
      return new Promise<Response>(() => {});
    case "unreachable":
      throw new TypeError("the stand-in cannot be reached");
  }
}

const PROBE_SYSTEM = featureOf({ OSN_ENV: "local" } as Env, "cire", "probe")?.system;

const isProbe = (body: string): boolean => {
  const sent = JSON.parse(body) as { readonly system?: string };
  return PROBE_SYSTEM !== undefined && sent.system === PROBE_SYSTEM;
};

const recordOf = async (request: Request): Promise<ProviderRequest> => ({
  url: request.url,
  method: request.method,
  headers: Object.fromEntries([...request.headers].filter(([name]) => name !== "authorization")),
  body: await request.text(),
});

/**
 * Stands in for Anthropic: `POST https://api.anthropic.com/v1/messages` with
 * `authorization: Bearer <key>` takes the next queued reply, without that key
 * it answers 401, and any other address answers 502. Nothing leaves the
 * process.
 */
export function createStandIn(
  key: string,
  { answersProbes = false }: StandInOptions = {},
): StandIn {
  const expected = Buffer.from(`Bearer ${key}`);
  const requests: ProviderRequest[] = [];
  const refused: ProviderRequest[] = [];
  const queue: { readonly reply: Reply; readonly told: Promise<void> }[] = [];

  const keyed = (request: Request) => {
    const given = Buffer.from(request.headers.get("authorization") ?? "");
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  return {
    requests,
    refused,
    next(reply) {
      queue.push({ reply, told: Promise.resolve() });
    },
    nextWhenTold(reply) {
      const { promise, resolve } = Promise.withResolvers<void>();
      queue.push({ reply, told: promise });
      return resolve;
    },
    async arrived(count, capMs = 5_000) {
      for (let waited = 0; requests.length < count && waited < capMs; waited += 20) {
        // oxlint-disable-next-line no-await-in-loop -- a poll waits between its reads
        await Bun.sleep(20);
      }
      return requests.length >= count;
    },
    async handle(request) {
      const known = request.method === "POST" && request.url === MESSAGES_URL;
      const accepted = known && keyed(request);
      const record = await recordOf(request);
      if (!accepted) {
        refused.push(record);
        return known
          ? new Response(errorBody("authentication_error", "not the test's key"), {
              status: 401,
              headers: JSON_HEADERS,
            })
          : new Response("outbound refused: the AI Worker reaches Anthropic alone", {
              status: 502,
            });
      }
      requests.push(record);
      const queued = queue.shift();
      if (queued === undefined && answersProbes && isProbe(record.body)) {
        return responseOf({
          kind: "answer",
          text: JSON.stringify({ reply: PROBE_REPLY }),
          usage: { input: 20, output: 10 },
        });
      }
      if (queued === undefined) {
        return responseOf({
          kind: "error",
          status: 500,
          type: "api_error",
          message: "the test queued no reply",
        });
      }
      await queued.told;
      return responseOf(queued.reply);
    },
  };
}
