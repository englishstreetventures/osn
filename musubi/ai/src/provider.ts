import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
} from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import { Data, Effect, Option, Schema } from "effect";

import type { AnyFeature } from "./features";
import type { Usage } from "./price";

/** The body of the one request a call sends. */
export type ProviderRequest = Anthropic.MessageCreateParamsNonStreaming;

/**
 * What the provider bills for a call: the tokens it used, `nothing`, or
 * `unknown` when the answer that would have said was lost or cannot be read.
 */
export type Billed = Usage | "nothing" | "unknown";

/** The feature's decoded output, or how the call ended without one, and what is billed for it. */
export type ProviderAnswer =
  | { readonly outcome: "ok"; readonly output: unknown; readonly billed: Usage }
  | { readonly outcome: "declined" | "unavailable"; readonly billed: Billed };

const BASE_URL = "https://api.anthropic.com";

const TIMEOUT_MS = 25_000;

const NOT_BILLED_BEFORE_OUTPUT: ReadonlySet<string | null> = new Set([
  "cyber",
  "cryptanalysis",
  "general_harms",
  null,
]);

const Tokens = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

const Message = Schema.Struct({
  stop_reason: Schema.NullOr(Schema.String),
  stop_details: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ category: Schema.optionalKey(Schema.NullOr(Schema.String)) })),
  ),
  content: Schema.Array(
    Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
  ),
  usage: Schema.Struct({ input_tokens: Tokens, output_tokens: Tokens }),
});

type Message = typeof Message.Type;

// WARNING: carry the status and type alone; an Anthropic error's message can quote the prompt.
class ProviderFailed extends Data.TaggedError("ProviderFailed")<{
  readonly status: number | null;
  readonly type: string;
}> {}

const failureOf = (error: unknown): ProviderFailed => {
  if (error instanceof APIConnectionTimeoutError) {
    return new ProviderFailed({ status: null, type: "timeout" });
  }
  if (error instanceof APIError && error.status !== undefined) {
    return new ProviderFailed({ status: error.status, type: error.type ?? "unknown" });
  }
  return new ProviderFailed({
    status: null,
    type: error instanceof APIConnectionError ? "connection_lost" : "unreadable",
  });
};

/** The request that asks the model for `feature`'s output from `input`. It names nobody. */
export const requestOf = (feature: AnyFeature, input: unknown): ProviderRequest => ({
  model: feature.model,
  max_tokens: feature.maxOutputTokens,
  system: feature.system,
  messages: [{ role: "user", content: JSON.stringify(input) }],
  output_config: {
    effort: feature.effort,
    format: {
      type: "json_schema",
      schema: transformJSONSchema(Schema.toJsonSchemaDocument(feature.output).schema),
    },
  },
});

/** The bytes of a request as it is sent. */
export const bytesOf = (request: ProviderRequest): number =>
  new TextEncoder().encode(JSON.stringify(request)).byteLength;

// WARNING: pass every option; the SDK reads the environment for a missing one, and a retry could be billed twice.
const clientOf = (apiKey: string): Anthropic =>
  new Anthropic({
    apiKey,
    baseURL: BASE_URL,
    maxRetries: 0,
    timeout: TIMEOUT_MS,
    logLevel: "off",
    openTelemetry: false,
    webhookKey: null,
  });

const send = (apiKey: string, request: ProviderRequest): Effect.Effect<Message, ProviderFailed> =>
  Effect.tryPromise({
    try: async () => clientOf(apiKey).messages.create(request),
    catch: failureOf,
  }).pipe(
    Effect.flatMap((sent) => {
      const message = Schema.decodeUnknownOption(Message)(sent);
      return Option.isSome(message)
        ? Effect.succeed(message.value)
        : Effect.fail(new ProviderFailed({ status: null, type: "unreadable" }));
    }),
  );

const declined = ({ content, stop_details }: Message, usage: Usage): ProviderAnswer => {
  const unbilled =
    content.length === 0 && NOT_BILLED_BEFORE_OUTPUT.has(stop_details?.category ?? null);
  return { outcome: "declined", billed: unbilled ? "nothing" : usage };
};

const outputOf = (feature: AnyFeature, { content }: Message): Option.Option<unknown> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(feature.output))(
    content.map(({ type, text }) => (type === "text" ? text : "")).join(""),
  );

const read = (feature: AnyFeature, message: Message): Effect.Effect<ProviderAnswer> => {
  const usage: Usage = {
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  };
  if (message.stop_reason === "refusal") return Effect.succeed(declined(message, usage));
  const output =
    message.stop_reason === "end_turn" ? outputOf(feature, message) : Option.none<unknown>();
  if (Option.isSome(output)) {
    return Effect.succeed({ outcome: "ok", output: output.value, billed: usage });
  }
  return Effect.logError("musubi_ai: the provider's answer cannot be used").pipe(
    Effect.annotateLogs({ feature: feature.name, stopReason: message.stop_reason }),
    Effect.as({ outcome: "unavailable", billed: usage } as const),
  );
};

/**
 * Sends `request` once, for at most 25 seconds with its body included, and
 * reads the answer. It never fails: a provider error is an `unavailable`
 * answer, logged with its status and type.
 */
export const ask = (
  apiKey: string,
  feature: AnyFeature,
  request: ProviderRequest,
): Effect.Effect<ProviderAnswer> =>
  send(apiKey, request).pipe(
    Effect.flatMap((message) => read(feature, message)),
    Effect.catchTag("ProviderFailed", ({ status, type }) =>
      Effect.logError("musubi_ai: the provider failed").pipe(
        Effect.annotateLogs({ feature: feature.name, status, type }),
        Effect.as({
          outcome: "unavailable",
          billed: status === null ? "unknown" : "nothing",
        } as const),
      ),
    ),
    Effect.tap(({ outcome }) => Effect.annotateCurrentSpan({ outcome })),
    Effect.withSpan("musubi_ai.provider", {
      attributes: { product: feature.product, feature: feature.name, model: feature.model },
    }),
  );
