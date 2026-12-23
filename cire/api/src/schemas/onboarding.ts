import { weddings } from "@cire/db";
import { Schema } from "effect";

/** The pages of a wedding's setup, in the order a couple meets them: the
 *  values `weddings.onboarding_step` takes, first page first. */
export const ONBOARDING_STEPS = weddings.onboardingStep.enumValues;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

const OnboardingBody = Schema.Union([
  Schema.Struct({ step: Schema.Literals(ONBOARDING_STEPS) }),
  Schema.Struct({ completed: Schema.Literal(true) }),
]);
export type OnboardingBody = Schema.Schema.Type<typeof OnboardingBody>;

/**
 * Decodes the body of `PUT /api/organiser/weddings/:weddingId/onboarding`: the
 * page setup has reached, or that it is finished. One or the other: a body with
 * both keys, or with any other key, is refused, where Effect Schema by default
 * would drop the extra key and save half of what was sent.
 */
export const decodeOnboardingBody = Schema.decodeUnknownEffect(OnboardingBody, {
  onExcessProperty: "error",
});
