import { Effect, Schema } from "effect";

import type { BillingProviderError } from "../errors";
import { productIdFor, type AnyPlan } from "../plans";
import type { AnyProduct } from "../products";
import type { ProviderPrice } from "../provider/port";
import type { StripeFormParams, StripeRequest } from "../stripe/http";
import { decodeStripe, stripeCall } from "../stripe/instrument";
import { LOOKUP_KEYS_PER_CALL, toProviderPrice } from "../stripe/provider";
import {
  StripeIdOnly,
  StripePortalConfiguration,
  StripePortalConfigurationList,
  StripePriceList,
  StripeProduct,
} from "../stripe/schemas";

export const PORTAL_MANAGED_BY = "billing-sync";

export type ProductAction = "create" | "update" | "ok" | "conflict";
export type PriceAction = "create" | "replace" | "update_metadata" | "ok" | "conflict";

/** What one plan or product needs at Stripe: its product, and the price under its lookup key. */
export interface ItemSyncReport {
  readonly product: { readonly action: ProductAction; readonly diffs: readonly string[] };
  readonly price: {
    readonly action: PriceAction;
    /** The price checkout will sell after this run (a new one is `null` on a dry run). */
    readonly priceId: string | null;
    readonly diffs: readonly string[];
  };
}

export interface PlanSyncReport extends ItemSyncReport {
  readonly planId: string;
}

export interface ProductSyncReport extends ItemSyncReport {
  readonly productId: string;
}

export interface SyncReport {
  readonly applied: boolean;
  readonly conflicts: number;
  readonly plans: readonly PlanSyncReport[];
  readonly products: readonly ProductSyncReport[];
  readonly portal: {
    readonly action: "create" | "update" | "ok";
    /** Store it in the consumer's portal-configuration var. `null` before the first apply. */
    readonly configurationId: string | null;
    readonly diffs: readonly string[];
  };
}

export interface SyncPlansOptions {
  readonly plans: readonly AnyPlan[];
  /** One-off products, each synced to a one-time price tagged with its id. */
  readonly products?: readonly AnyProduct[];
  readonly request: StripeRequest;
  readonly apply: boolean;
}

const lower = (currency: string) => currency.toLowerCase();

type MetadataKey = "plan_id" | "product_id";
const KIND = { plan_id: "plan", product_id: "product" } satisfies Record<MetadataKey, string>;

interface CatalogueItem {
  readonly id: string;
  readonly name: string;
  readonly lookupKey: string;
  readonly taxCode: string | undefined;
  readonly key: MetadataKey;
  readonly interval: string | null;
  readonly taxBehavior: string;
  readonly defaultCurrency: string;
  readonly amounts: Readonly<Record<string, number>>;
}

const planItem = (plan: AnyPlan): CatalogueItem => ({
  id: plan.id,
  name: plan.name,
  lookupKey: plan.lookupKey,
  taxCode: plan.taxCode,
  key: "plan_id",
  interval: plan.price.interval,
  taxBehavior: plan.price.taxBehavior,
  defaultCurrency: plan.price.defaultCurrency,
  amounts: plan.price.amounts,
});

const productItem = (product: AnyProduct): CatalogueItem => ({
  id: product.id,
  name: product.name,
  lookupKey: product.lookupKey,
  taxCode: product.taxCode,
  key: "product_id",
  interval: null,
  taxBehavior: product.price.taxBehavior,
  defaultCurrency: product.price.currency,
  amounts: { [product.price.currency]: product.price.amount },
});

function namesOther(item: CatalogueItem, read: (key: MetadataKey) => string | null): string | null {
  for (const key of ["plan_id", "product_id"] as const) {
    const named = read(key);
    if (named !== null && (key !== item.key || named !== item.id)) return `${KIND[key]} ${named}`;
  }
  return null;
}

function priceChanges(item: CatalogueItem, price: ProviderPrice): string[] {
  const diffs: string[] = [];
  if (price.productId !== productIdFor(item.id))
    diffs.push(`product: ${price.productId} → ${productIdFor(item.id)}`);
  if (price.interval !== item.interval)
    diffs.push(`interval: ${price.interval ?? "none"} → ${item.interval ?? "none"}`);
  if (price.taxBehavior !== item.taxBehavior) {
    diffs.push(`tax_behavior: ${price.taxBehavior ?? "none"} → ${item.taxBehavior}`);
  }
  if (price.currency !== item.defaultCurrency)
    diffs.push(`currency: ${price.currency} → ${item.defaultCurrency}`);
  const have = new Map<string, number | null>([
    [price.currency, price.unitAmount],
    ...Object.entries(price.currencyOptions).map(([c, o]) => [c, o.unitAmount] as const),
  ]);
  for (const [currency, amount] of Object.entries(item.amounts)) {
    const current = have.get(currency);
    if (current === undefined) diffs.push(`${currency}: missing → ${amount}`);
    else if (current !== amount) diffs.push(`${currency}: ${current ?? "none"} → ${amount}`);
  }
  for (const [currency, amount] of have) {
    if (!Object.hasOwn(item.amounts, currency))
      diffs.push(`${currency}: ${amount ?? "none"} → removed`);
  }
  for (const [currency, option] of Object.entries(price.currencyOptions)) {
    if (
      Object.hasOwn(item.amounts, currency) &&
      option.taxBehavior !== null &&
      option.taxBehavior !== item.taxBehavior
    ) {
      diffs.push(`${currency} tax_behavior: ${option.taxBehavior} → ${item.taxBehavior}`);
    }
  }
  return diffs;
}

function priceForm(item: CatalogueItem): StripeFormParams {
  const { amounts, defaultCurrency, interval, taxBehavior } = item;
  const options: Record<string, StripeFormParams> = {};
  for (const [currency, amount] of Object.entries(amounts)) {
    if (currency !== defaultCurrency)
      options[lower(currency)] = { unit_amount: amount, tax_behavior: taxBehavior };
  }
  return {
    product: productIdFor(item.id),
    currency: lower(defaultCurrency),
    unit_amount: amounts[defaultCurrency],
    recurring: interval === null ? undefined : { interval },
    tax_behavior: taxBehavior,
    lookup_key: item.lookupKey,
    transfer_lookup_key: true,
    currency_options: options,
    metadata: { [item.key]: item.id },
  };
}

const PORTAL_FORM: StripeFormParams = {
  features: {
    customer_update: { enabled: true, allowed_updates: ["address", "tax_id"] },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: "at_period_end" },
    subscription_update: { enabled: false },
  },
  metadata: { managed_by: PORTAL_MANAGED_BY },
};

const PortalFeatures = Schema.Struct({
  customer_update: Schema.optional(
    Schema.Struct({
      enabled: Schema.optional(Schema.Boolean),
      allowed_updates: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
  invoice_history: Schema.optional(Schema.Struct({ enabled: Schema.optional(Schema.Boolean) })),
  payment_method_update: Schema.optional(
    Schema.Struct({ enabled: Schema.optional(Schema.Boolean) }),
  ),
  subscription_cancel: Schema.optional(
    Schema.Struct({
      enabled: Schema.optional(Schema.Boolean),
      mode: Schema.optional(Schema.String),
    }),
  ),
  subscription_update: Schema.optional(Schema.Struct({ enabled: Schema.optional(Schema.Boolean) })),
});

function portalChanges(features: unknown): string[] {
  const read = Schema.decodeUnknownResult(PortalFeatures)(features ?? {});
  if (read._tag === "Failure") return ["features: unreadable → managed"];
  const f = read.success;
  const diffs: string[] = [];
  const check = (name: string, have: unknown, want: unknown) => {
    if (JSON.stringify(have) !== JSON.stringify(want))
      diffs.push(`${name}: ${JSON.stringify(have)} → ${JSON.stringify(want)}`);
  };
  check("customer_update.enabled", f.customer_update?.enabled, true);
  check("customer_update.allowed_updates", f.customer_update?.allowed_updates?.toSorted(), [
    "address",
    "tax_id",
  ]);
  check("invoice_history.enabled", f.invoice_history?.enabled, true);
  check("payment_method_update.enabled", f.payment_method_update?.enabled, true);
  check("subscription_cancel.enabled", f.subscription_cancel?.enabled, true);
  check("subscription_cancel.mode", f.subscription_cancel?.mode, "at_period_end");
  check("subscription_update.enabled", f.subscription_update?.enabled, false);
  return diffs;
}

const nonEmpty = (value: string | undefined) =>
  value !== undefined && value !== "" ? value : null;

function clashes(items: readonly CatalogueItem[]): (string | null)[] {
  const ids = new Set<string>();
  const keys = new Set<string>();
  return items.map((item) => {
    const clash = ids.has(item.id)
      ? `id ${item.id} is defined twice across plans and products`
      : keys.has(item.lookupKey)
        ? `lookup key ${item.lookupKey} is used twice across plans and products`
        : null;
    ids.add(item.id);
    keys.add(item.lookupKey);
    return clash;
  });
}

export const syncPlans = (
  options: SyncPlansOptions,
): Effect.Effect<SyncReport, BillingProviderError> =>
  Effect.gen(function* () {
    const { request, plans } = options;
    const items = [...plans.map(planItem), ...(options.products ?? []).map(productItem)];
    const clash = clashes(items);

    const products = yield* Effect.forEach(
      items,
      (item) =>
        stripeCall(
          "retrieve_product",
          request("GET", `/v1/products/${encodeURIComponent(productIdFor(item.id))}`).pipe(
            Effect.flatMap(decodeStripe(StripeProduct)),
            Effect.map((product) => product as typeof StripeProduct.Type | null),
            Effect.catchTag("StripeError", (error) =>
              error.status === 404 ? Effect.succeed(null) : Effect.fail(error),
            ),
          ),
        ),
      { concurrency: 4 },
    );
    const keys = [...new Set(items.map((item) => item.lookupKey))];
    const chunks: string[][] = [];
    for (let i = 0; i < keys.length; i += LOOKUP_KEYS_PER_CALL)
      chunks.push(keys.slice(i, i + LOOKUP_KEYS_PER_CALL));
    const prices = (yield* Effect.forEach(
      chunks,
      (lookupKeys) =>
        stripeCall(
          "list_prices",
          request("GET", "/v1/prices", {
            lookup_keys: lookupKeys,
            active: true,
            expand: ["data.currency_options"],
            limit: 100,
          }).pipe(Effect.flatMap(decodeStripe(StripePriceList))),
        ),
      { concurrency: 4 },
    )).flatMap((page) => page.data.map(toProviderPrice));
    const priceByKey = new Map(prices.map((p) => [p.lookupKey, p]));

    const configurations: (typeof StripePortalConfiguration.Type)[] = [];
    for (let after: string | undefined, more = true; more;) {
      const page = yield* stripeCall(
        "list_portal_configurations",
        request("GET", "/v1/billing_portal/configurations", {
          limit: 100,
          starting_after: after,
        }).pipe(Effect.flatMap(decodeStripe(StripePortalConfigurationList))),
      );
      configurations.push(...page.data);
      more = page.has_more === true && page.data.length > 0;
      after = page.data.at(-1)?.id;
    }
    const managed =
      configurations.find((c) => c.metadata?.managed_by === PORTAL_MANAGED_BY) ?? null;

    const planned = items.map((item, i) => {
      const local = clash[i] ?? null;
      if (local !== null) {
        return {
          item,
          product: { action: "conflict" as ProductAction, diffs: [local] },
          price: { action: "conflict" as PriceAction, current: undefined, diffs: [local] },
        };
      }
      const product = products[i] ?? null;
      const productNames =
        product === null ? null : namesOther(item, (key) => nonEmpty(product.metadata?.[key]));
      const productAction: ProductAction =
        product === null
          ? "create"
          : productNames !== null
            ? "conflict"
            : product.name !== item.name ||
                (item.taxCode !== undefined && product.tax_code !== item.taxCode)
              ? "update"
              : "ok";
      const productChanges =
        product === null
          ? [`create ${productIdFor(item.id)}`]
          : productNames !== null
            ? [`names ${productNames}`]
            : [
                ...(product.name === item.name ? [] : [`name: ${product.name} → ${item.name}`]),
                ...(item.taxCode === undefined || product.tax_code === item.taxCode
                  ? []
                  : [`tax_code: ${product.tax_code ?? "none"} → ${item.taxCode}`]),
              ];

      const price = priceByKey.get(item.lookupKey);
      const priceNames =
        price === undefined
          ? null
          : namesOther(item, (key) =>
              key === "plan_id" ? price.planIdMetadata : price.productIdMetadata,
            );
      const tagged =
        price !== undefined &&
        (item.key === "plan_id" ? price.planIdMetadata : price.productIdMetadata) !== null;
      let priceAction: PriceAction;
      let diffs: string[];
      if (price === undefined) {
        priceAction = "create";
        diffs = Object.entries(item.amounts).map(([c, a]) => `${c}: missing → ${a}`);
      } else if (priceNames !== null) {
        priceAction = "conflict";
        diffs = [`${price.id} names ${priceNames}`];
      } else {
        diffs = priceChanges(item, price);
        priceAction = diffs.length > 0 ? "replace" : tagged ? "ok" : "update_metadata";
        if (priceAction === "update_metadata")
          diffs = [`metadata.${item.key}: missing → ${item.id}`];
      }
      return {
        item,
        product: { action: productAction, diffs: productChanges },
        price: { action: priceAction, current: price, diffs },
      };
    });
    const conflicts = planned.filter(
      (p) => p.product.action === "conflict" || p.price.action === "conflict",
    ).length;
    const portalChangeList = managed === null ? ["create"] : portalChanges(managed.features);
    const portalAction =
      managed === null ? "create" : portalChangeList.length > 0 ? "update" : "ok";
    const apply = options.apply && conflicts === 0;

    const results: ItemSyncReport[] = [];
    for (const step of planned) {
      const { item } = step;
      const tag = { [item.key]: item.id };
      let priceId = step.price.current?.id ?? null;
      if (apply) {
        if (step.product.action === "create") {
          yield* stripeCall(
            "create_product",
            request("POST", "/v1/products", {
              id: productIdFor(item.id),
              name: item.name,
              tax_code: item.taxCode,
              metadata: tag,
            }),
          );
        } else if (step.product.action === "update") {
          yield* stripeCall(
            "update_product",
            request("POST", `/v1/products/${encodeURIComponent(productIdFor(item.id))}`, {
              name: item.name,
              tax_code: item.taxCode,
              metadata: tag,
            }),
          );
        }
        if (step.price.action === "create" || step.price.action === "replace") {
          const created = yield* stripeCall(
            "create_price",
            request("POST", "/v1/prices", priceForm(item)).pipe(
              Effect.flatMap(decodeStripe(StripeIdOnly)),
            ),
          );
          priceId = created.id;
        } else if (step.price.action === "update_metadata" && priceId !== null) {
          yield* stripeCall(
            "update_price",
            request("POST", `/v1/prices/${encodeURIComponent(priceId)}`, { metadata: tag }),
          );
        }
      } else if (step.price.action === "create" || step.price.action === "replace") {
        priceId = null;
      }
      results.push({
        product: step.product,
        price: { action: step.price.action, priceId, diffs: step.price.diffs },
      });
    }

    let configurationId = managed?.id ?? null;
    if (apply && portalAction === "create") {
      const created = yield* stripeCall(
        "create_portal_configuration",
        request("POST", "/v1/billing_portal/configurations", PORTAL_FORM).pipe(
          Effect.flatMap(decodeStripe(StripePortalConfiguration)),
        ),
      );
      configurationId = created.id;
    } else if (apply && portalAction === "update" && managed !== null) {
      yield* stripeCall(
        "update_portal_configuration",
        request(
          "POST",
          `/v1/billing_portal/configurations/${encodeURIComponent(managed.id)}`,
          PORTAL_FORM,
        ),
      );
    }

    return {
      applied: apply,
      conflicts,
      plans: plans.map((plan, i) => ({
        planId: plan.id,
        product: results[i]!.product,
        price: results[i]!.price,
      })),
      products: (options.products ?? []).map((product, i) => ({
        productId: product.id,
        product: results[plans.length + i]!.product,
        price: results[plans.length + i]!.price,
      })),
      portal: { action: portalAction, configurationId, diffs: portalChangeList },
    } satisfies SyncReport;
  }).pipe(Effect.withSpan("billing.sync"));
