/** A recurring plan as `@shared/billing`'s `definePlan` describes it: the parts a price needs. */
export interface LocalPlan {
  readonly id: string;
  readonly lookupKey: string;
  readonly price: {
    readonly interval: string;
    readonly defaultCurrency: string;
    readonly amounts: Readonly<Partial<Record<string, number>>>;
    readonly taxBehavior: string;
  };
}

/** A one-time product as `@shared/billing`'s `defineProduct` describes it: the parts a price needs. */
export interface LocalProduct {
  readonly id: string;
  readonly lookupKey: string;
  readonly price: {
    readonly currency: string;
    readonly amount: number;
    readonly taxBehavior: string;
  };
}

/** Stripe's `metadata`: string keys, string values. */
export type StripeMetadata = Readonly<Record<string, string>>;

/** One price, in the shape Stripe answers a price list with. */
export interface LocalPrice {
  readonly id: string;
  readonly object: "price";
  readonly active: boolean;
  readonly currency: string;
  readonly unit_amount: number | null;
  readonly tax_behavior: string;
  readonly lookup_key: string;
  readonly product: string;
  readonly metadata: StripeMetadata;
  readonly recurring: { readonly interval: string } | null;
  readonly currency_options: Readonly<
    Record<string, { readonly unit_amount: number | null; readonly tax_behavior: string }>
  >;
}

/** The parts of a request local Stripe reads; Bun's `Request` and Miniflare's both fit. */
export interface StripeApiRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/**
 * What one event's first attempts came to: `status` is the last answer, `null`
 * when none came. `retrying` is true when none of them delivered it and the
 * background retries have it.
 */
export interface Delivery {
  readonly type: string;
  readonly delivered: boolean;
  readonly status: number | null;
  readonly attempts: number;
  readonly retrying: boolean;
}

/** An admin call's answer: the events it delivered, or why it changed nothing. */
export type AdminAnswer =
  | { readonly ok: true; readonly deliveries: readonly Delivery[] }
  | {
      readonly ok: false;
      readonly error:
        | "no_such_session"
        | "session_not_open"
        | "no_such_subscription"
        | "subscription_canceled"
        | "customer_deleted";
    };

/** Where local Stripe keeps its objects between runs: one JSON text, read once at start and written after each change. */
export interface LocalStripeStore {
  load(): string | null;
  save(state: string): void;
}

export interface LocalStripeOptions {
  readonly prices: readonly LocalPrice[];
  /** The webhook endpoint's signing secret; every event is signed under it. */
  readonly webhookSecret: string;
  /**
   * Hands one signed event to the webhook and answers its HTTP status; a throw
   * counts as no answer. The events an API request or the clock sets off reach
   * it one at a time, in the order they were made, each once the one before has
   * had its first attempts. It must not await {@link LocalStripe.idle}, which
   * waits for the event in hand.
   */
  readonly deliver: (body: string, signature: string) => Promise<number>;
  /** Epoch milliseconds; `Date.now` when unset. */
  readonly now?: () => number;
  /** Milliseconds between an event's first attempts; 200 when unset. */
  readonly retryDelayMs?: number;
  /**
   * Milliseconds before each background retry of an event its first attempts
   * did not deliver. Unset, about 19 minutes in all; empty, none.
   */
  readonly backoffMs?: readonly number[];
  /** Put in every id it makes, so ids from two runs on one database never collide; a saved state keeps its own. */
  readonly idTag?: string;
  /** Unset, every object is lost when the process ends. */
  readonly store?: LocalStripeStore;
}

/** The two addresses a Checkout session was made with. */
export interface SessionReturns {
  readonly successUrl: string | null;
  readonly cancelUrl: string | null;
}

export interface LocalStripe {
  /** Answers one Stripe API request, as `https://api.stripe.com` would. */
  handle(request: StripeApiRequest): Promise<Response>;
  /**
   * The buyer pays an open session: `checkout.session.completed`, and in
   * subscription mode `customer.subscription.created`, then `invoice.paid`
   * when the subscription starts without a trial.
   */
  completeSession(id: string): Promise<AdminAnswer>;
  /** An open session runs out: `checkout.session.expired`. */
  expireSession(id: string): Promise<AdminAnswer>;
  /** An open session runs out and its event never arrives, so only a read finds it expired. */
  expireSessionQuietly(id: string): AdminAnswer;
  /** Where a session sends the buyer once they have paid, or have turned back; null for no such session. */
  returnsOf(id: string): SessionReturns | null;
  /** A subscription ends: `customer.subscription.deleted`. */
  cancelSubscription(id: string): Promise<AdminAnswer>;
  /** Moves what the clock has passed: open sessions past `expires_at` expire, trials end, periods renew. */
  sweep(): void;
  /** Settles once every event a request set off has been delivered or given up, background retries included. */
  idle(): Promise<void>;
  /** Stops the background retries; each event they still held is given up with a stderr line. */
  close(): void;
}

interface Customer {
  readonly id: string;
  readonly object: "customer";
  readonly metadata: StripeMetadata;
}

interface Session {
  readonly id: string;
  readonly object: "checkout.session";
  status: "open" | "complete" | "expired";
  url: string | null;
  readonly mode: "payment" | "subscription";
  readonly customer: string | null;
  subscription: string | null;
  readonly client_reference_id: string | null;
  readonly metadata: StripeMetadata;
  readonly currency: string;
  payment_status: "unpaid" | "paid" | "no_payment_required";
  readonly amount_total: number | null;
  readonly total_details: { readonly amount_tax: number };
  payment_intent: string | null;
  readonly success_url: string | null;
  readonly cancel_url: string | null;
  readonly expires_at: number;
  readonly livemode: false;
}

interface Charge {
  readonly id: string;
  readonly object: "charge";
  amount_refunded: number;
}

interface PaymentIntent {
  readonly id: string;
  readonly object: "payment_intent";
  readonly amount: number;
  readonly currency: string;
  readonly status: "succeeded";
  readonly metadata: StripeMetadata;
  readonly latest_charge: Charge;
}

interface Refund {
  readonly id: string;
  readonly object: "refund";
  readonly amount: number;
  readonly charge: string;
  readonly currency: string;
  readonly status: "succeeded";
  readonly payment_intent: string;
  readonly reason: string | null;
  readonly metadata: StripeMetadata;
}

interface SubscriptionItem {
  readonly id: string;
  readonly object: "subscription_item";
  current_period_start: number;
  current_period_end: number;
  readonly price: Pick<LocalPrice, "id" | "product" | "metadata" | "recurring">;
}

interface Subscription {
  readonly id: string;
  readonly object: "subscription";
  readonly customer: string;
  status: "active" | "trialing" | "canceled";
  readonly currency: string;
  readonly cancel_at_period_end: boolean;
  canceled_at: number | null;
  readonly trial_end: number | null;
  latest_invoice: string | null;
  readonly items: { readonly object: "list"; readonly data: readonly SubscriptionItem[] };
}

interface Invoice {
  readonly id: string;
  readonly object: "invoice";
  readonly customer: string;
  readonly status: "paid";
  readonly billing_reason: "subscription_create" | "subscription_cycle";
  readonly currency: string;
  readonly total: number;
  readonly parent: {
    readonly type: "subscription_details";
    readonly subscription_details: { readonly subscription: string };
  };
  readonly lines: {
    readonly object: "list";
    readonly data: readonly {
      readonly amount: number;
      readonly currency: string;
      readonly period: { readonly start: number; readonly end: number };
      readonly parent: {
        readonly type: "subscription_item_details";
        readonly subscription_item_details: {
          readonly subscription: string;
          readonly proration: false;
        };
      };
    }[];
  };
}

interface ChargeRefunded extends Charge {
  readonly payment_intent: string;
  readonly amount: number;
  readonly refunded: boolean;
}

type EventObject = Session | Subscription | ChargeRefunded | Invoice;

interface SessionTerms {
  readonly price: LocalPrice;
  readonly trialDays: number | null;
  readonly intentMetadata: StripeMetadata;
}

interface StoredAnswer {
  readonly status: number;
  readonly body: string;
  readonly params: string;
}

interface SavedState {
  readonly version: typeof STATE_VERSION;
  readonly tag: string;
  readonly seq: number;
  readonly customers: readonly Customer[];
  readonly sessions: readonly Session[];
  readonly terms: readonly (readonly [string, SessionTerms])[];
  readonly intents: readonly PaymentIntent[];
  readonly refunds: readonly Refund[];
  readonly subscriptions: readonly Subscription[];
  readonly invoices: readonly Invoice[];
  readonly answered: readonly (readonly [string, StoredAnswer])[];
}

interface Attempted {
  readonly status: number | null;
  readonly attempts: number;
}

const STATE_VERSION = 1;

const RETRIES = 3;

const BACKOFF_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000];

const STRIPE_HOST = "api.stripe.com";

const DAY_SECONDS = 24 * 60 * 60;

const INTERVAL_DAYS = new Map([
  ["day", 1],
  ["week", 7],
  ["month", 30],
  ["year", 365],
]);

const productIdFor = (id: string) => `billing_${id}`;

const priceOfPlan = (plan: LocalPlan): LocalPrice => ({
  id: `price_${plan.id}`,
  object: "price",
  active: true,
  currency: plan.price.defaultCurrency.toLowerCase(),
  unit_amount: plan.price.amounts[plan.price.defaultCurrency] ?? null,
  tax_behavior: plan.price.taxBehavior,
  lookup_key: plan.lookupKey,
  product: productIdFor(plan.id),
  metadata: { plan_id: plan.id },
  recurring: { interval: plan.price.interval },
  currency_options: Object.fromEntries(
    Object.entries(plan.price.amounts).map(([currency, amount]) => [
      currency.toLowerCase(),
      { unit_amount: amount ?? null, tax_behavior: plan.price.taxBehavior },
    ]),
  ),
});

const priceOfProduct = (product: LocalProduct): LocalPrice => {
  const currency = product.price.currency.toLowerCase();
  return {
    id: `price_${product.id}`,
    object: "price",
    active: true,
    currency,
    unit_amount: product.price.amount,
    tax_behavior: product.price.taxBehavior,
    lookup_key: product.lookupKey,
    product: productIdFor(product.id),
    metadata: { product_id: product.id },
    recurring: null,
    currency_options: {
      [currency]: { unit_amount: product.price.amount, tax_behavior: product.price.taxBehavior },
    },
  };
};

/** The prices plan sync would make for `plans` and `products`, each id `price_<plan or product id>`. */
export function pricesOf(
  plans: readonly LocalPlan[],
  products: readonly LocalProduct[],
): readonly LocalPrice[] {
  return [...plans.map(priceOfPlan), ...products.map(priceOfProduct)];
}

const stripeError = (status: number, code: string, type = "invalid_request_error") =>
  Response.json({ error: { type, code, message: `local stripe: ${code}` } }, { status });

const missing = () => stripeError(404, "resource_missing");

const bracketed = (form: URLSearchParams, prefix: string) =>
  Object.fromEntries(
    [...form]
      .filter(([key]) => key.startsWith(`${prefix}[`) && key.endsWith("]"))
      .map(([key, value]) => [key.slice(prefix.length + 1, -1), value]),
  );

const listed = (params: URLSearchParams, name: string): string[] =>
  [...params].filter(([key]) => key === name || key.startsWith(`${name}[`)).map(([, v]) => v);

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const isMode = (mode: string | null): mode is Session["mode"] =>
  mode === "payment" || mode === "subscription";

const delivered = (status: number | null) => status !== null && status >= 200 && status < 300;

const periodSeconds = (price: Pick<LocalPrice, "recurring">) =>
  (INTERVAL_DAYS.get(price.recurring?.interval ?? "month") ?? 30) * DAY_SECONDS;

function readSaved(text: string): SavedState {
  const saved = JSON.parse(text) as Partial<SavedState>;
  if (saved.version !== STATE_VERSION) {
    throw new Error("local Stripe's saved state is from another version; remove it to start again");
  }
  return saved as SavedState;
}

/**
 * A Stripe that lives in the process: the API calls the billing Worker makes,
 * with the answers Stripe gives, and its events signed as Stripe signs them.
 * Makes no network call. Ids come from counters. Sessions expire, trials end
 * and periods renew by `now`, when a call or {@link LocalStripe.sweep} finds
 * them past their time. The events those set off go out one at a time, in the
 * order it made them; an admin call sends its own as it goes.
 */
export function createLocalStripe(options: LocalStripeOptions): LocalStripe {
  const now = options.now ?? Date.now;
  const retryDelayMs = options.retryDelayMs ?? 200;
  const backoff = options.backoffMs ?? BACKOFF_MS;
  const prices = options.prices;
  const loaded = options.store?.load() ?? null;
  const saved = loaded === null ? null : readSaved(loaded);
  const idTag = saved?.tag ?? options.idTag ?? "";
  const tag = idTag === "" ? "" : `${idTag}_`;
  const byId = <T extends { readonly id: string }>(list: readonly T[] | undefined) =>
    new Map((list ?? []).map((item) => [item.id, item]));
  const customers = byId(saved?.customers);
  const sessions = byId(saved?.sessions);
  const terms = new Map<string, SessionTerms>(saved?.terms ?? []);
  const intents = byId(saved?.intents);
  const refunds: Refund[] = [...(saved?.refunds ?? [])];
  const subscriptions = byId(saved?.subscriptions);
  const invoices = byId(saved?.invoices);
  const answered = new Map<string, StoredAnswer>(saved?.answered ?? []);
  const inflight = new Set<string>();
  const pending = new Set<Promise<unknown>>();
  const cancels = new Set<() => void>();
  let seq = saved?.seq ?? 0;
  let closed = false;
  let queued: Promise<void> = Promise.resolve();
  let written = loaded;

  const nextId = (prefix: string) => `${prefix}_local_${tag}${++seq}`;
  const seconds = () => Math.floor(now() / 1000);

  const persist = () => {
    if (options.store === undefined) return;
    const state: SavedState = {
      version: STATE_VERSION,
      tag: idTag,
      seq,
      customers: [...customers.values()],
      sessions: [...sessions.values()],
      terms: [...terms],
      intents: [...intents.values()],
      refunds,
      subscriptions: [...subscriptions.values()],
      invoices: [...invoices.values()],
      answered: [...answered],
    };
    const text = JSON.stringify(state);
    if (text === written) return;
    options.store.save(text);
    written = text;
  };

  const track = (type: string, work: Promise<unknown>): Promise<void> => {
    const settled = work.then(
      () => undefined,
      (cause: unknown) => {
        process.stderr.write(`local-stripe: ${type} not delivered; ${String(cause)}\n`);
      },
    );
    pending.add(settled);
    void settled.finally(() => pending.delete(settled));
    return settled;
  };

  const wait = (ms: number) =>
    new Promise<boolean>((resolve) => {
      if (closed) {
        resolve(false);
        return;
      }
      const cancel = () => {
        clearTimeout(timer);
        cancels.delete(cancel);
        resolve(false);
      };
      const timer = setTimeout(() => {
        cancels.delete(cancel);
        resolve(true);
      }, ms);
      cancels.add(cancel);
    });

  const giveUp = (type: string, id: string, last: Attempted, why: string) => {
    process.stderr.write(
      `local-stripe: ${type} ${id} not delivered after ${last.attempts} attempts (last answer ${last.status ?? "none"}); ${why}\n`,
    );
  };

  const send = async (type: string, object: EventObject): Promise<Delivery> => {
    const id = nextId("evt");
    persist();
    const body = JSON.stringify({
      id,
      object: "event",
      api_version: "2025-03-31.basil",
      created: seconds(),
      livemode: false,
      type,
      data: { object },
    });
    const once = async (): Promise<number | null> => {
      const t = seconds();
      const signature = `t=${t},v1=${await hmacHex(options.webhookSecret, `${t}.${body}`)}`;
      try {
        return await options.deliver(body, signature);
      } catch {
        return null;
      }
    };
    const firstAttempts = async (n: number): Promise<Attempted> => {
      const status = await once();
      if (delivered(status) || n > RETRIES || !(await wait(retryDelayMs))) {
        return { status, attempts: n };
      }
      return firstAttempts(n + 1);
    };
    const laterAttempts = async (last: Attempted, step: number): Promise<void> => {
      const delay = backoff[step];
      if (delay === undefined) {
        giveUp(type, id, last, "the background retries are spent");
        return;
      }
      if (!(await wait(delay))) {
        giveUp(type, id, last, "local Stripe stopped");
        return;
      }
      const status = await once();
      if (delivered(status)) return;
      await laterAttempts({ status, attempts: last.attempts + 1 }, step + 1);
    };
    const first = await firstAttempts(1);
    if (delivered(first.status)) {
      return {
        type,
        delivered: true,
        status: first.status,
        attempts: first.attempts,
        retrying: false,
      };
    }
    const retrying = !closed && backoff.length > 0;
    if (retrying) track(type, laterAttempts(first, 0));
    else giveUp(type, id, first, closed ? "local Stripe stopped" : "no background retries");
    return { type, delivered: false, status: first.status, attempts: first.attempts, retrying };
  };

  const sendLater = (type: string, object: EventObject) => {
    const snapshot = structuredClone(object);
    queued = track(
      type,
      queued.then(() => sleep(0)).then(() => send(type, snapshot)),
    );
  };

  const amountOf = (priceId: string, currency: string) => {
    const price = prices.find((p) => p.id === priceId);
    return price?.currency_options[currency]?.unit_amount ?? price?.unit_amount ?? 0;
  };

  const invoiceFor = (
    subscription: Subscription,
    reason: Invoice["billing_reason"],
  ): Invoice | null => {
    const item = subscription.items.data[0];
    if (item === undefined) return null;
    const amount = amountOf(item.price.id, subscription.currency);
    const invoice: Invoice = {
      id: nextId("in"),
      object: "invoice",
      customer: subscription.customer,
      status: "paid",
      billing_reason: reason,
      currency: subscription.currency,
      total: amount,
      parent: {
        type: "subscription_details",
        subscription_details: { subscription: subscription.id },
      },
      lines: {
        object: "list",
        data: [
          {
            amount,
            currency: subscription.currency,
            period: { start: item.current_period_start, end: item.current_period_end },
            parent: {
              type: "subscription_item_details",
              subscription_item_details: { subscription: subscription.id, proration: false },
            },
          },
        ],
      },
    };
    invoices.set(invoice.id, invoice);
    subscription.latest_invoice = invoice.id;
    return invoice;
  };

  const lapseSession = (session: Session) => {
    if (session.status !== "open" || seconds() < session.expires_at) return;
    session.status = "expired";
    session.url = null;
    sendLater("checkout.session.expired", session);
  };

  const lapseSubscription = (subscription: Subscription) => {
    const item = subscription.items.data[0];
    const at = seconds();
    if (subscription.status === "canceled" || item === undefined || at < item.current_period_end) {
      return;
    }
    const length = periodSeconds(item.price);
    const start =
      item.current_period_end + Math.floor((at - item.current_period_end) / length) * length;
    item.current_period_start = start;
    item.current_period_end = start + length;
    subscription.status = "active";
    const invoice = invoiceFor(subscription, "subscription_cycle");
    sendLater("customer.subscription.updated", subscription);
    if (invoice !== null) sendLater("invoice.paid", invoice);
  };

  const cancel = (subscription: Subscription) => {
    subscription.status = "canceled";
    subscription.canceled_at = seconds();
  };

  const createSession = (form: URLSearchParams): Response => {
    const mode = form.get("mode");
    if (!isMode(mode)) return stripeError(400, "parameter_missing");
    const price = prices.find((p) => p.id === form.get("line_items[0][price]"));
    if (price === undefined) return stripeError(400, "resource_missing");
    const customer = form.get("customer");
    if (mode === "subscription" && (customer === null || !customers.has(customer))) {
      return stripeError(400, "resource_missing");
    }
    const currency = (form.get("currency") ?? price.currency).toLowerCase();
    const expiresAt = Number.parseInt(form.get("expires_at") ?? "", 10);
    const trial = Number.parseInt(form.get("subscription_data[trial_period_days]") ?? "", 10);
    const id = nextId("cs");
    const session: Session = {
      id,
      object: "checkout.session",
      status: "open",
      url: `https://checkout.stripe.com/c/pay/${id}`,
      mode,
      customer,
      subscription: null,
      client_reference_id: form.get("client_reference_id"),
      metadata: bracketed(form, "metadata"),
      currency,
      payment_status: "unpaid",
      amount_total: price.currency_options[currency]?.unit_amount ?? price.unit_amount,
      total_details: { amount_tax: 0 },
      payment_intent: null,
      success_url: form.get("success_url"),
      cancel_url: form.get("cancel_url"),
      expires_at: Number.isFinite(expiresAt) ? expiresAt : seconds() + DAY_SECONDS,
      livemode: false,
    };
    sessions.set(id, session);
    terms.set(id, {
      price,
      trialDays: Number.isFinite(trial) && trial > 0 ? trial : null,
      intentMetadata: bracketed(form, "payment_intent_data[metadata]"),
    });
    return Response.json(session);
  };

  const readSession = (id: string, params: URLSearchParams): Response => {
    const session = sessions.get(id);
    if (session === undefined) return missing();
    lapseSession(session);
    const intent =
      session.payment_intent === null ? undefined : intents.get(session.payment_intent);
    const expand = listed(params, "expand");
    if (intent !== undefined && expand.includes("payment_intent.latest_charge")) {
      return Response.json({ ...session, payment_intent: intent });
    }
    if (intent !== undefined && expand.includes("payment_intent")) {
      return Response.json({
        ...session,
        payment_intent: { ...intent, latest_charge: intent.latest_charge.id },
      });
    }
    return Response.json(session);
  };

  const expireOpen = (id: string): Session | "no_such_session" | "session_not_open" => {
    const session = sessions.get(id);
    if (session === undefined) return "no_such_session";
    lapseSession(session);
    if (session.status !== "open") return "session_not_open";
    session.status = "expired";
    session.url = null;
    return session;
  };

  const createRefund = (form: URLSearchParams): Response => {
    const intent = intents.get(form.get("payment_intent") ?? "");
    if (intent === undefined) return stripeError(400, "resource_missing");
    const charge = intent.latest_charge;
    const left = intent.amount - charge.amount_refunded;
    if (left <= 0) return stripeError(400, "charge_already_refunded");
    const asked = Number.parseInt(form.get("amount") ?? "", 10);
    const amount = Number.isFinite(asked) ? asked : left;
    if (amount <= 0 || amount > left) return stripeError(400, "amount_too_large");
    const refund: Refund = {
      id: nextId("re"),
      object: "refund",
      amount,
      charge: charge.id,
      currency: intent.currency,
      status: "succeeded",
      payment_intent: intent.id,
      reason: form.get("reason"),
      metadata: bracketed(form, "metadata"),
    };
    charge.amount_refunded += amount;
    refunds.unshift(refund);
    sendLater("charge.refunded", {
      ...charge,
      payment_intent: intent.id,
      amount: intent.amount,
      refunded: charge.amount_refunded === intent.amount,
    });
    return Response.json(refund);
  };

  const deleteCustomer = (id: string): Response => {
    if (!customers.delete(id)) return missing();
    const live = [...subscriptions.values()].filter(
      (subscription) => subscription.customer === id && subscription.status !== "canceled",
    );
    for (const subscription of live) {
      cancel(subscription);
      sendLater("customer.subscription.deleted", subscription);
    }
    return Response.json({ id, object: "customer", deleted: true });
  };

  const route = (method: string, path: string, params: URLSearchParams): Response => {
    if (method === "GET" && path === "/v1/prices") {
      const keys = new Set(listed(params, "lookup_keys"));
      return Response.json({
        object: "list",
        data: prices.filter((price) => keys.size === 0 || keys.has(price.lookup_key)),
        has_more: false,
      });
    }
    if (method === "POST" && path === "/v1/customers") {
      const created: Customer = {
        id: nextId("cus"),
        object: "customer",
        metadata: bracketed(params, "metadata"),
      };
      customers.set(created.id, created);
      return Response.json(created);
    }
    const customer = /^\/v1\/customers\/([^/]+)$/.exec(path);
    if (method === "DELETE" && customer !== null) {
      return deleteCustomer(decodeURIComponent(customer[1] ?? ""));
    }
    if (method === "POST" && path === "/v1/checkout/sessions") return createSession(params);
    const expire = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(path);
    if (method === "POST" && expire !== null) {
      const expired = expireOpen(decodeURIComponent(expire[1] ?? ""));
      if (expired === "no_such_session") return missing();
      if (expired === "session_not_open") return stripeError(400, "checkout_session_not_open");
      sendLater("checkout.session.expired", expired);
      return Response.json(expired);
    }
    const session = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(path);
    if (method === "GET" && session !== null) {
      return readSession(decodeURIComponent(session[1] ?? ""), params);
    }
    const intent = /^\/v1\/payment_intents\/([^/]+)$/.exec(path);
    if (method === "GET" && intent !== null) {
      const found = intents.get(decodeURIComponent(intent[1] ?? ""));
      return found === undefined
        ? missing()
        : Response.json({ ...found, latest_charge: found.latest_charge.id });
    }
    if (method === "GET" && path === "/v1/refunds") {
      const of = params.get("payment_intent");
      return Response.json({
        object: "list",
        data: refunds.filter((refund) => of === null || refund.payment_intent === of),
        has_more: false,
      });
    }
    if (method === "POST" && path === "/v1/refunds") return createRefund(params);
    const refund = /^\/v1\/refunds\/([^/]+)$/.exec(path);
    if (method === "GET" && refund !== null) {
      const id = decodeURIComponent(refund[1] ?? "");
      const found = refunds.find((r) => r.id === id);
      return found === undefined ? missing() : Response.json(found);
    }
    if (method === "POST" && path === "/v1/billing_portal/sessions") {
      const of = params.get("customer");
      if (of === null || !customers.has(of)) return stripeError(400, "resource_missing");
      const id = nextId("bps");
      return Response.json({
        id,
        object: "billing_portal.session",
        customer: of,
        return_url: params.get("return_url"),
        url: `https://billing.stripe.com/p/session/${id}`,
      });
    }
    const subscription = /^\/v1\/subscriptions\/([^/]+)$/.exec(path);
    if (method === "GET" && subscription !== null) {
      const found = subscriptions.get(decodeURIComponent(subscription[1] ?? ""));
      if (found === undefined) return missing();
      lapseSubscription(found);
      return Response.json(found);
    }
    const invoice = /^\/v1\/invoices\/([^/]+)$/.exec(path);
    if (method === "GET" && invoice !== null) {
      const found = invoices.get(decodeURIComponent(invoice[1] ?? ""));
      return found === undefined ? missing() : Response.json(found);
    }
    return stripeError(404, "unrecognized_request_url");
  };

  const subscribe = (session: Session, sessionTerms: SessionTerms) => {
    const start = seconds();
    const { price } = sessionTerms;
    const trialEnd =
      sessionTerms.trialDays === null ? null : start + sessionTerms.trialDays * DAY_SECONDS;
    const created: Subscription = {
      id: nextId("sub"),
      object: "subscription",
      customer: session.customer ?? "",
      status: trialEnd === null ? "active" : "trialing",
      currency: session.currency,
      cancel_at_period_end: false,
      canceled_at: null,
      trial_end: trialEnd,
      latest_invoice: null,
      items: {
        object: "list",
        data: [
          {
            id: nextId("si"),
            object: "subscription_item",
            current_period_start: start,
            current_period_end: trialEnd ?? start + periodSeconds(price),
            price: {
              id: price.id,
              product: price.product,
              metadata: price.metadata,
              recurring: price.recurring,
            },
          },
        ],
      },
    };
    subscriptions.set(created.id, created);
    const invoice = trialEnd === null ? invoiceFor(created, "subscription_create") : null;
    return { created, invoice };
  };

  const idle = async (): Promise<void> => {
    if (pending.size === 0) return;
    await Promise.allSettled(pending);
    return idle();
  };

  const answering = async (request: StripeApiRequest): Promise<Response> => {
    const url = new URL(request.url);
    if (url.hostname !== STRIPE_HOST) return stripeError(404, "unrecognized_request_url");
    const method = request.method.toUpperCase();
    const params = method === "POST" ? new URLSearchParams(await request.text()) : url.searchParams;
    const key = method === "POST" ? request.headers.get("idempotency-key") : null;
    if (key === null) return route(method, url.pathname, params);
    const cacheKey = `${url.pathname} ${key}`;
    const asked = params.toString();
    const seen = answered.get(cacheKey);
    if (seen !== undefined && seen.params !== asked) {
      return stripeError(400, "idempotency_key_reused", "idempotency_error");
    }
    if (seen !== undefined) {
      return new Response(seen.body, {
        status: seen.status,
        headers: { "content-type": "application/json", "idempotent-replayed": "true" },
      });
    }
    if (inflight.has(cacheKey)) {
      return stripeError(409, "idempotency_key_in_use", "idempotency_error");
    }
    inflight.add(cacheKey);
    try {
      const answer = route(method, url.pathname, params);
      const body = await answer.text();
      answered.set(cacheKey, { status: answer.status, body, params: asked });
      return new Response(body, {
        status: answer.status,
        headers: { "content-type": "application/json" },
      });
    } finally {
      inflight.delete(cacheKey);
    }
  };

  return {
    async handle(request) {
      try {
        return await answering(request);
      } finally {
        persist();
      }
    },

    async completeSession(id) {
      const session = sessions.get(id);
      const sessionTerms = terms.get(id);
      if (session === undefined || sessionTerms === undefined) {
        return { ok: false, error: "no_such_session" };
      }
      lapseSession(session);
      persist();
      if (session.status !== "open") return { ok: false, error: "session_not_open" };
      if (
        session.mode === "subscription" &&
        (session.customer === null || !customers.has(session.customer))
      ) {
        return { ok: false, error: "customer_deleted" };
      }
      session.status = "complete";
      session.url = null;
      if (session.mode === "subscription") {
        const { created, invoice } = subscribe(session, sessionTerms);
        session.payment_status = invoice === null ? "no_payment_required" : "paid";
        session.subscription = created.id;
        persist();
        const completed = await send("checkout.session.completed", structuredClone(session));
        const started = await send("customer.subscription.created", structuredClone(created));
        if (invoice === null) return { ok: true, deliveries: [completed, started] };
        const paid = await send("invoice.paid", structuredClone(invoice));
        return { ok: true, deliveries: [completed, started, paid] };
      }
      const intent: PaymentIntent = {
        id: nextId("pi"),
        object: "payment_intent",
        amount: session.amount_total ?? 0,
        currency: session.currency,
        status: "succeeded",
        metadata: sessionTerms.intentMetadata,
        latest_charge: { id: nextId("ch"), object: "charge", amount_refunded: 0 },
      };
      intents.set(intent.id, intent);
      session.payment_status = "paid";
      session.payment_intent = intent.id;
      persist();
      return {
        ok: true,
        deliveries: [await send("checkout.session.completed", structuredClone(session))],
      };
    },

    async expireSession(id) {
      const expired = expireOpen(id);
      persist();
      if (typeof expired === "string") return { ok: false, error: expired };
      return {
        ok: true,
        deliveries: [await send("checkout.session.expired", structuredClone(expired))],
      };
    },

    expireSessionQuietly(id) {
      const expired = expireOpen(id);
      persist();
      if (typeof expired === "string") return { ok: false, error: expired };
      return { ok: true, deliveries: [] };
    },

    returnsOf(id) {
      const session = sessions.get(id);
      return session === undefined
        ? null
        : { successUrl: session.success_url, cancelUrl: session.cancel_url };
    },

    async cancelSubscription(id) {
      const subscription = subscriptions.get(id);
      if (subscription === undefined) return { ok: false, error: "no_such_subscription" };
      if (subscription.status === "canceled") return { ok: false, error: "subscription_canceled" };
      lapseSubscription(subscription);
      cancel(subscription);
      persist();
      return {
        ok: true,
        deliveries: [await send("customer.subscription.deleted", structuredClone(subscription))],
      };
    },

    sweep() {
      for (const session of sessions.values()) lapseSession(session);
      for (const subscription of subscriptions.values()) lapseSubscription(subscription);
      persist();
    },

    idle,

    close() {
      closed = true;
      for (const stop of cancels) stop();
      persist();
    },
  };
}
