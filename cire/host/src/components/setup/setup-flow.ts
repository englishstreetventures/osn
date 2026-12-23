import { startCurrency } from "../../lib/place-words";
import type { WeddingSettings } from "../../lib/settings-store";
import type { Tier } from "../../lib/tiers";

/** The steps `weddings.onboarding_step` holds, in the order a couple meets them. */
export const ONBOARDING_STEPS = ["partner", "country", "month", "size", "plan"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** Setup's pages in order. The first creates the wedding, so no step names it. */
export const SETUP_PAGES = ["names", ...ONBOARDING_STEPS] as const;
export type SetupPage = (typeof SETUP_PAGES)[number];

/** The pages a couple meets, which end at the plans only where plans are sold. */
export const pagesFor = (sells: boolean): readonly SetupPage[] =>
  sells ? SETUP_PAGES : SETUP_PAGES.filter((page) => page !== "plan");

/** What decides the page an address may show. */
export interface PageRequest {
  /** The page the address names. */
  asked: SetupPage;
  /** The furthest page this wedding has got to. */
  reached: SetupPage;
  /** Whether the catalogue lists a plan to buy. */
  sells: boolean;
  tier: Tier;
  /** Whether the couple have just come back from Stripe. */
  returned: boolean;
}

/**
 * The page to show: the one asked for, or the one reached when that is earlier.
 * The plan page shows where plans are sold, to a wedding that holds one, and on
 * a return from Stripe; otherwise the page before it does.
 */
export function pageToShow({ asked, reached, sells, tier, returned }: PageRequest): SetupPage {
  const page = SETUP_PAGES.indexOf(asked) < SETUP_PAGES.indexOf(reached) ? asked : reached;
  if (page !== "plan" || sells || tier !== "ivory" || returned) return page;
  return "size";
}

const BETWEEN_NAMES = " & ";

/** "Mia & Sam" from the two names page 1 asks for. */
export const joinTitle = (first: string, second: string): string =>
  `${first.trim()}${BETWEEN_NAMES}${second.trim()}`;

/** The two names a title holds, or null when it has no " & ", or several. */
export function splitTitle(title: string): [string, string] | null {
  const names = title.split(BETWEEN_NAMES);
  return names.length === 2 ? [names[0]!, names[1]!] : null;
}

/** An answer to the country page, and what the wedding held before it. */
export interface CountryAnswer {
  saved: Pick<WeddingSettings, "country" | "currency" | "budgetTotalMinor">;
  /** The country on the page, or null for none; on a skip, the saved one. */
  country: string | null;
  /** The country the browser guesses, or null. */
  guess: string | null;
  /** Whether the couple are at this page for the first time. */
  firstVisit: boolean;
}

/**
 * The currency to save beside a country, or null to leave the wedding's alone.
 * It moves only a currency setup gave, and never one a budget is already in, so
 * one picked by hand stays. With no country, the guess stands in for it.
 */
export function currencyAfterCountry(answer: CountryAnswer): string | null {
  const { saved, country, guess, firstVisit } = answer;
  const savedCountry = saved.country ?? null;
  if (saved.budgetTotalMinor !== null) return null;
  if (country === savedCountry && !firstVisit) return null;
  const setupGave =
    saved.currency === startCurrency(savedCountry ?? guess) ||
    (firstVisit && saved.currency === startCurrency(null));
  const next = startCurrency(country ?? guess);
  return setupGave && next !== saved.currency ? next : null;
}
