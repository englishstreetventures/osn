import { Schema } from "effect";

import type { Product } from "./contract";
import type { Env } from "./env";
import type { ModelId } from "./price";

/** Every feature's name, closed so that a metric may carry it. */
export type FeatureName = "probe";

/** One thing a product asks the model to do, and the most it may send and get back. */
export interface Feature<I, O> {
  readonly name: FeatureName;
  readonly product: Product;
  readonly model: ModelId;
  /** `dev-only` runs only while `OSN_ENV` is `dev` or `local`. */
  readonly tiers: "all" | "dev-only";
  /** Counted over the whole serialised request. */
  readonly maxInputBytes: number;
  /** The model's thinking counts towards it. */
  readonly maxOutputTokens: number;
  readonly effort: "low" | "medium" | "high";
  readonly system: string;
  readonly input: Schema.Codec<I>;
  readonly output: Schema.Codec<O>;
}

/** Any feature of the registry, its input and output known only to its own schemas. */
export type AnyFeature = Feature<unknown, unknown>;

const probe: Feature<{ readonly text: string }, { readonly reply: string }> = {
  name: "probe",
  product: "cire",
  model: "claude-haiku-5-5",
  tiers: "dev-only",
  maxInputBytes: 2_000,
  maxOutputTokens: 1_024,
  effort: "low",
  system: "Answer the message in one short sentence.",
  input: Schema.Struct({ text: Schema.String }),
  output: Schema.Struct({ reply: Schema.String }),
};

const FEATURES: ReadonlyMap<string, AnyFeature> = new Map([[probe.name, probe]]);

const DEV_TIERS: ReadonlySet<string | undefined> = new Set(["dev", "local"]);

/** The feature `name` of `product`, or `null` when there is none or this tier may not run it. */
export const featureOf = (env: Env, product: Product, name: string): AnyFeature | null => {
  const feature = FEATURES.get(name);
  if (feature?.product !== product) return null;
  return feature.tiers === "all" || DEV_TIERS.has(env.OSN_ENV) ? feature : null;
};
