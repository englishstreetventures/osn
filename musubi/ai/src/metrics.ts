import { createCounter } from "@shared/observability/metrics";

import type { AiError, PaidBy } from "./contract";
import type { FeatureName } from "./features";
import type { ModelId } from "./price";

/** The name of each metric the Worker writes. */
export const MUSUBI_AI_METRICS = {
  calls: "musubi.ai.calls",
  spend: "musubi.ai.spend",
} as const;

/** The feature a call named, or `unknown` when it was refused before one was found. */
export type FeatureLabel = FeatureName | "unknown";

/** Who paid for a call, or `none` when it was refused before anyone did. */
export type PayerLabel = PaidBy | "none";

const calls = createCounter<{
  feature: FeatureLabel;
  outcome: "ok" | AiError;
  paid_by: PayerLabel;
}>({
  name: MUSUBI_AI_METRICS.calls,
  description: "Calls to run a feature by feature, outcome and who paid",
  unit: "{call}",
});

const spend = createCounter<{ feature: FeatureName; model: ModelId; paid_by: PaidBy }>({
  name: MUSUBI_AI_METRICS.spend,
  description: "Millionths of a US dollar charged by feature, model and who paid",
  unit: "{micro_usd}",
});

/** Counts one call, refused or not. */
export const metricCall = (
  feature: FeatureLabel,
  outcome: "ok" | AiError,
  paidBy: PayerLabel,
): void => calls.inc({ feature, outcome, paid_by: paidBy });

/** Counts what one call was charged, in millionths of a US dollar. */
export const metricSpend = (
  feature: FeatureName,
  model: ModelId,
  paidBy: PaidBy,
  charged: number,
): void => spend.add(charged, { feature, model, paid_by: paidBy });
