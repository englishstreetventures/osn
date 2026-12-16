import { defineProduct } from "@shared/billing";

/** The origins production's wedding purchases send a buyer back to: Cire's host site. */
export const PRODUCTION_PURCHASE_ORIGINS = ["https://host.cireweddings.com"] as const;

const SAAS_PERSONAL_USE_TAX_CODE = "txcd_10103000";

/**
 * The wedding upgrades a host buys once, priced in AUD with tax included,
 * each sending the buyer back to `returnOrigins`.
 */
export const weddingProducts = (returnOrigins: readonly string[]) =>
  [
    defineProduct({
      kind: "one_time",
      id: "wedding_gold",
      name: "Gold",
      consumer: "cire",
      lookupKey: "gold_v1",
      taxCode: SAAS_PERSONAL_USE_TAX_CODE,
      price: { currency: "AUD", amount: 7900, taxBehavior: "inclusive" },
      returnOrigins,
      tax: { automatic: true },
      paymentMethods: ["card"],
    }),
    defineProduct({
      kind: "one_time",
      id: "wedding_crimson",
      name: "Crimson",
      consumer: "cire",
      lookupKey: "crimson_v1",
      taxCode: SAAS_PERSONAL_USE_TAX_CODE,
      price: { currency: "AUD", amount: 14_900, taxBehavior: "inclusive" },
      returnOrigins,
      tax: { automatic: true },
      paymentMethods: ["card"],
    }),
    defineProduct({
      kind: "one_time",
      id: "wedding_crimson_from_gold",
      name: "Crimson, from Gold",
      consumer: "cire",
      lookupKey: "crimson_from_gold_v1",
      taxCode: SAAS_PERSONAL_USE_TAX_CODE,
      price: { currency: "AUD", amount: 7000, taxBehavior: "inclusive" },
      returnOrigins,
      tax: { automatic: true },
      paymentMethods: ["card"],
    }),
  ] as const;

export type WeddingProducts = ReturnType<typeof weddingProducts>;
export type WeddingProductId = WeddingProducts[number]["id"];
