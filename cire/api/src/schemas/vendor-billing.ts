import { Schema } from "effect";

/**
 * `POST /api/vendor/orgs/:orgId/billing/checkout`, read in two parts so each
 * refusal names its own field. The currency is compared exactly: `aud` and
 * `AUD ` are refused, never corrected.
 */
export const CheckoutCurrencyBody = Schema.Struct({ currency: Schema.Literals(["AUD", "INR"]) });

/** The plan id is forwarded as given; the billing Worker refuses one it does not know. */
export const CheckoutPlanBody = Schema.Struct({
  plan: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
});
