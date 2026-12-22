/** A model the Worker may call. */
export type ModelId = "claude-haiku-5-5";

/** The tokens one call used, as the provider reports them. */
export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

interface MicroUsdPerMillionTokens {
  readonly input: number;
  readonly output: number;
}

interface Price {
  readonly longPromptOver: number;
  readonly rate: MicroUsdPerMillionTokens;
  readonly longPromptRate: MicroUsdPerMillionTokens;
}

const PRICES = {
  "claude-haiku-5-5": {
    longPromptOver: 100_000,
    rate: { input: 100_000, output: 500_000 },
    longPromptRate: { input: 500_000, output: 2_500_000 },
  },
} satisfies Record<ModelId, Price>;

const MILLION = 1_000_000;

const PROVIDER_PROMPT_TOKENS = 2_000;

/**
 * What a call costs, in millionths of a US dollar. A prompt over the model's
 * threshold moves its output to the higher rate as well. The total is rounded
 * up once.
 */
export const costOf = (model: ModelId, usage: Usage): number => {
  const price = PRICES[model];
  const rate = usage.inputTokens > price.longPromptOver ? price.longPromptRate : price.rate;
  return Math.ceil((usage.inputTokens * rate.input + usage.outputTokens * rate.output) / MILLION);
};

/**
 * The most a call can cost, in millionths of a US dollar: one token for each
 * byte of the request, 2,000 more for the prompt the provider adds to a JSON
 * output format, and the whole output limit.
 */
export const highestCost = (model: ModelId, inputBytes: number, maxOutputTokens: number): number =>
  costOf(model, {
    inputTokens: inputBytes + PROVIDER_PROMPT_TOKENS,
    outputTokens: maxOutputTokens,
  });
