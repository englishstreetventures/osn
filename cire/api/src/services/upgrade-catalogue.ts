import { Effect } from "effect";

import { type StripeClient, StripeError, type StripePrice } from "./stripe";
import { PAID_TIERS, type PaidTier, type Tier, tierAtLeast } from "./tiers";

/** The tiers sold self-serve: every paid tier. The session route's body
 *  schema admits exactly these. */
export const PURCHASABLE_TIERS = PAID_TIERS;

const COPY = {
  gold: {
    title: "Gold",
    blurb: "Your budget, checklist, gift registry and seating chart, for up to 500 guests.",
  },
  crimson: {
    title: "Crimson",
    blurb: "Everything in Gold, plus vendors and premium invite designs, for up to 1,000 guests.",
  },
} satisfies Record<PaidTier, { title: string; blurb: string }>;

/**
 * Stripe Price ids. `gold` and `crimson` are each tier's own Price, charged to
 * a wedding on Ivory. `crimsonFromGold` is a second Price on the Crimson
 * product, charged to a wedding already on Gold — and with it unset, Crimson is
 * not offered to a Gold wedding at all, never offered at the full price. A
 * Price absent here is not for sale in this deployment.
 */
export interface UpgradePriceConfig {
  gold?: string | undefined;
  crimson?: string | undefined;
  crimsonFromGold?: string | undefined;
}

interface CatalogueEntry {
  tier: PaidTier;
  fromTier: Tier;
  title: string;
  blurb: string;
  priceId: string;
  amountMinor: number;
  currency: string;
}

interface Quote {
  priceId: string;
  amountMinor: number;
  currency: string;
}

/**
 * How long a Price is trusted before it is read from Stripe again.
 *
 * The catalogue is read on every visit to a locked module, and a price changes
 * about never — so without this each of those visits spends an outbound Stripe
 * call on an answer that has not moved. Per-isolate and deliberately short:
 * long enough that a burst of page loads costs one call, short enough that a
 * price change in the Stripe dashboard is live within the hour rather than
 * needing a deploy to take effect.
 */
export const PRICE_CACHE_TTL_MS = 10 * 60 * 1000;

interface CachedPrice {
  price: StripePrice;
  readAt: number;
}

/**
 * Build a catalogue reader over a Stripe client and a price configuration.
 *
 * The cache lives on the returned reader rather than in module scope so tests
 * get a fresh one per construction, and so two configurations in one isolate
 * cannot read each other's entries.
 */
export function createUpgradeCatalogue(deps: {
  stripe: StripeClient;
  prices: UpgradePriceConfig;
  /** Injected so the TTL is testable without waiting. */
  now?: () => number;
}) {
  const now = deps.now ?? (() => Date.now());
  const cache = new Map<string, CachedPrice>();

  const priceFor = (priceId: string): Effect.Effect<StripePrice, StripeError> =>
    Effect.gen(function* () {
      const hit = cache.get(priceId);
      if (hit && now() - hit.readAt < PRICE_CACHE_TTL_MS) return hit.price;
      const price = yield* deps.stripe.retrievePrice(priceId);
      cache.set(priceId, { price, readAt: now() });
      return price;
    });

  const configured = (id: string | undefined): string | null => {
    const trimmed = id?.trim();
    return trimmed === undefined || trimmed === "" ? null : trimmed;
  };

  const priceIdFor = (tier: PaidTier, from: Tier): string | null => {
    if (tierAtLeast(from, tier)) return null;
    if (tier === "gold") return configured(deps.prices.gold);
    return from === "gold"
      ? configured(deps.prices.crimsonFromGold)
      : configured(deps.prices.crimson);
  };

  const sellable = (from: Tier): PaidTier[] =>
    PURCHASABLE_TIERS.filter((tier) => priceIdFor(tier, from) !== null);

  return {
    sellable,
    priceIdFor,

    quote(tier: PaidTier, from: Tier): Effect.Effect<Quote | null, StripeError> {
      const priceId = priceIdFor(tier, from);
      if (priceId === null) return Effect.succeed(null);
      return priceFor(priceId).pipe(
        Effect.map((price) => ({
          priceId,
          amountMinor: price.unitAmountMinor,
          currency: price.currency,
        })),
      );
    },

    list(from: Tier): Effect.Effect<CatalogueEntry[], never, never> {
      const entryFor = (tier: PaidTier): Effect.Effect<CatalogueEntry | null, never, never> =>
        Effect.gen(function* () {
          const priceId = priceIdFor(tier, from);
          if (priceId === null) return null;
          const price = yield* Effect.result(priceFor(priceId));
          if (price._tag === "Failure") return null;
          return {
            tier,
            fromTier: from,
            ...COPY[tier],
            priceId,
            amountMinor: price.success.unitAmountMinor,
            currency: price.success.currency,
          };
        });

      return Effect.all(sellable(from).map(entryFor), { concurrency: "unbounded" }).pipe(
        Effect.map((entries) => entries.filter((e): e is CatalogueEntry => e !== null)),
        Effect.withSpan("cire.upgrade.catalogue"),
      );
    },
  };
}

export type UpgradeCatalogue = ReturnType<typeof createUpgradeCatalogue>;
