/** The steps `weddings.onboarding_step` holds, in the order a couple meets them. */
export const ONBOARDING_STEPS = ["partner", "country", "month", "size", "plan"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** Setup's pages in order. The first creates the wedding, so no step names it. */
export const SETUP_PAGES = ["names", ...ONBOARDING_STEPS] as const;
export type SetupPage = (typeof SETUP_PAGES)[number];

/** The pages a couple meets, which end at the plans only where plans are sold. */
export const pagesFor = (sells: boolean): readonly SetupPage[] =>
  sells ? SETUP_PAGES : SETUP_PAGES.filter((page) => page !== "plan");
