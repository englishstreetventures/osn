import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  type ClientOptions,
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

const isWord = Schema.is(Schema.String.check(Schema.isPattern(/^[a-z_]{1,64}$/)));

// WARNING: log a provider's word only through this; the SDK does not check it, so it may hold any text.
const wordOf = (sent: string | null): string => (isWord(sent) ? sent : "unknown");

// WARNING: carry the status and type alone; an Anthropic error's message can quote the prompt.
class ProviderFailed extends Data.TaggedError("ProviderFailed")<{
  readonly status: number | null;
  readonly type: string;
  readonly billed: "nothing" | "unknown";
}> {}

const lost = (type: string): ProviderFailed =>
  new ProviderFailed({ status: null, type, billed: "unknown" });

// WARNING: use this only when `fetch` was never called; it is the one lost call that counts for nothing.
const NOT_SENT = new ProviderFailed({ status: null, type: "not_sent", billed: "nothing" });

const UNREADABLE = lost("unreadable");

const failureOf = (error: unknown, handedOff: boolean): ProviderFailed => {
  if (!handedOff) return NOT_SENT;
  if (error instanceof APIConnectionTimeoutError) return lost("timeout");
  if (error instanceof APIConnectionError) return lost("connection_lost");
  if (error instanceof APIError && error.status !== undefined) {
    return new ProviderFailed({
      status: error.status,
      type: wordOf(error.type),
      billed: "nothing",
    });
  }
  return UNREADABLE;
};

const schemaOf = (feature: AnyFeature) => {
  const { schema, definitions } = Schema.toJsonSchemaDocument(feature.output);
  const named = Object.keys(definitions).length > 0;
  return transformJSONSchema(named ? { ...schema, $defs: definitions } : schema);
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
      schema: schemaOf(feature),
    },
  },
});

/** The bytes of a request as it is sent. */
export const bytesOf = (request: ProviderRequest): number =>
  new TextEncoder().encode(JSON.stringify(request)).byteLength;

type Fetch = NonNullable<ClientOptions["fetch"]>;

// WARNING: pass every option; the SDK reads the environment for a missing one, and a retry could be billed twice.
const clientOf = (apiKey: string, fetch: Fetch): Anthropic =>
  new Anthropic({
    apiKey,
    baseURL: BASE_URL,
    maxRetries: 0,
    timeout: TIMEOUT_MS,
    logLevel: "off",
    openTelemetry: false,
    webhookKey: null,
    fetch,
  });

const send = (apiKey: string, request: ProviderRequest): Effect.Effect<Message, ProviderFailed> =>
  Effect.suspend(() => {
    let handedOff = false;
    // WARNING: never follow a redirect; a call is one request, to the one address set here.
    const handOff: Fetch = (input, init) => {
      handedOff = true;
      return globalThis.fetch(input, { ...init, redirect: "manual" });
    };
    return Effect.tryPromise({
      try: async () => clientOf(apiKey, handOff).messages.create(request),
      catch: (error) => failureOf(error, handedOff),
    });
  }).pipe(
    Effect.flatMap((sent) => {
      const message = Schema.decodeUnknownOption(Message)(sent);
      return Option.isSome(message) ? Effect.succeed(message.value) : Effect.fail(UNREADABLE);
    }),
  );

const declined = ({ content, stop_details }: Message, usage: Usage): ProviderAnswer => {
  const unbilled =
    content.length === 0 && NOT_BILLED_BEFORE_OUTPUT.has(stop_details?.category ?? null);
  return { outcome: "declined", billed: unbilled ? "nothing" : usage };
};

const outputOf = (
  feature: AnyFeature,
  { stop_reason, content }: Message,
): Option.Option<unknown> =>
  stop_reason === "end_turn"
    ? Schema.decodeUnknownOption(Schema.fromJsonString(feature.output))(
        content.map(({ type, text }) => (type === "text" ? text : "")).join(""),
      )
    : Option.none();

const read = (feature: AnyFeature, message: Message): Effect.Effect<ProviderAnswer> => {
  const usage: Usage = {
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  };
  if (message.stop_reason === "refusal") return Effect.succeed(declined(message, usage));
  const unusable = { outcome: "unavailable", billed: usage } as const;
  return Effect.try({ try: () => outputOf(feature, message), catch: () => "threw" }).pipe(
    Effect.matchEffect({
      onFailure: () =>
        Effect.logError("musubi_ai: the feature's output check threw").pipe(
          Effect.annotateLogs({ feature: feature.name }),
          Effect.as<ProviderAnswer>(unusable),
        ),
      onSuccess: (output) =>
        Option.isSome(output)
          ? Effect.succeed<ProviderAnswer>({ outcome: "ok", output: output.value, billed: usage })
          : Effect.logError("musubi_ai: the provider's answer cannot be used").pipe(
              Effect.annotateLogs({
                feature: feature.name,
                stopReason: wordOf(message.stop_reason),
              }),
              Effect.as<ProviderAnswer>(unusable),
            ),
    }),
  );
};

/**
 * Sends `request` once, for at most 25 seconds with its body included, and
 * reads the answer. It follows no redirect: one is a provider error like any
 * other status. It never fails: a provider error is an `unavailable` answer,
 * logged with its status and type.
 */
export const ask = (
  apiKey: string,
  feature: AnyFeature,
  request: ProviderRequest,
): Effect.Effect<ProviderAnswer> =>
  send(apiKey, request).pipe(
    Effect.flatMap((message) => read(feature, message)),
    Effect.catchTag("ProviderFailed", ({ status, type, billed }) =>
      Effect.logError("musubi_ai: the provider failed").pipe(
        Effect.annotateLogs({ feature: feature.name, status, type }),
        Effect.as({ outcome: "unavailable", billed } as const),
      ),
    ),
    Effect.catchDefect(() =>
      Effect.logError("musubi_ai: asking the provider failed unexpectedly").pipe(
        Effect.annotateLogs({ feature: feature.name }),
        Effect.as({ outcome: "unavailable", billed: "unknown" } as const),
      ),
    ),
    Effect.tap(({ outcome }) => Effect.annotateCurrentSpan({ outcome })),
    Effect.withSpan("musubi_ai.provider", {
      attributes: { product: feature.product, feature: feature.name, model: feature.model },
    }),
  );
