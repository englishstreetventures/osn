import { ORIGINS } from "./config";

/** One call the billing Worker's bridge passed on. `ref` and `feature` are `""` where the call had none. */
export interface BillingCall {
  readonly method: string;
  readonly ref: string;
  readonly feature: string;
}

interface Subscription {
  readonly subscriptionId: string;
  readonly status: string;
}

/** The two addresses cire-api gave a purchase page: after a payment, and after none. */
export interface CheckoutReturns {
  readonly successUrl: string;
  readonly cancelUrl: string;
}

interface Answer {
  readonly ok: boolean;
  readonly url?: string;
  readonly allowed?: boolean;
  readonly subscriptions?: readonly Subscription[];
  readonly deliveries?: ReadonlyArray<{ readonly delivered: boolean }>;
}

const CALL_LIMIT_MS = 30_000;

async function post(path: string, body?: readonly unknown[]): Promise<Answer> {
  const response = await fetch(`${ORIGINS.billing}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(CALL_LIMIT_MS),
  }).catch((cause: unknown) => {
    throw new Error(`billing ${path} gave no answer`, { cause });
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`billing ${path} answered ${response.status}: ${text}`);
  const answer = JSON.parse(text) as Answer;
  if (!answer.ok) throw new Error(`billing ${path} refused: ${text}`);
  return answer;
}

async function stripe(path: string): Promise<void> {
  const { deliveries = [] } = await post(`/__local/stripe/${path}`);
  if (deliveries.length === 0 || deliveries.some((delivery) => !delivery.delivered)) {
    throw new Error(`billing ${path}: an event was not delivered: ${JSON.stringify(deliveries)}`);
  }
}

async function subscriptions(ref: string): Promise<readonly Subscription[]> {
  return (await post("/status", [ref])).subscriptions ?? [];
}

const ENDED = "canceled";

/** Every call cire-api, osn-api and this module have made to the Worker, oldest first. */
export async function billingCalls(): Promise<readonly BillingCall[]> {
  const answer = await fetch(`${ORIGINS.billing}/__local/calls`, {
    signal: AbortSignal.timeout(CALL_LIMIT_MS),
  });
  return (await answer.json()) as readonly BillingCall[];
}

/** Whether the Worker lets `ref` use `vendor_pro`, through the `check` cire-api makes; it counts in {@link billingCalls}. */
export async function holdsVendorPro(ref: string): Promise<boolean> {
  return (await post("/check", [ref, "vendor_pro"])).allowed === true;
}

/**
 * Subscribes `ref` as a vendor does: a Checkout session, paid at local Stripe,
 * whose signed events the Worker has taken by the time this resolves. Answers
 * the new subscription's status: `trialing` the first time, `active` once the
 * customer has had its trial. Makes no `check` call.
 */
export async function subscribe(ref: string): Promise<string> {
  const { url = "" } = await post("/checkout", [
    {
      ref,
      plan: "vendor_pro_monthly",
      currency: "AUD",
      successUrl: `${ORIGINS.cireVendor}/billing/done`,
      cancelUrl: `${ORIGINS.cireVendor}/billing`,
    },
  ]);
  const session = new URL(url).pathname.split("/").at(-1) ?? "";
  await stripe(`sessions/${encodeURIComponent(session)}/complete`);
  const live = (await subscriptions(ref)).filter(({ status }) => status !== ENDED);
  return live.map(({ status }) => status).join(" ");
}

/** Cancels the one live subscription `ref` holds and answers its status after. Makes no `check` call. */
export async function endSubscription(ref: string): Promise<string> {
  const live = (await subscriptions(ref)).filter(({ status }) => status !== ENDED);
  const [only] = live;
  if (only === undefined || live.length > 1) {
    throw new Error(`billing: ${live.length} live subscriptions to end, not one`);
  }
  await stripe(`subscriptions/${encodeURIComponent(only.subscriptionId)}/cancel`);
  const after = await subscriptions(ref);
  return after.find((sub) => sub.subscriptionId === only.subscriptionId)?.status ?? "gone";
}

/** One purchase change the local Worker posted to cire-api, as `/__local/events` lists it. */
export interface PurchaseEvent {
  readonly id: string;
  readonly attempt: number;
  readonly reference: string;
  readonly status: string;
  /** cire-api's answer, or `null` when it gave none. */
  readonly answer: number | null;
}

/** Every purchase change the local Worker has posted, oldest first. */
export async function purchaseEvents(): Promise<readonly PurchaseEvent[]> {
  const answer = await fetch(`${ORIGINS.billing}/__local/events`, {
    signal: AbortSignal.timeout(CALL_LIMIT_MS),
  });
  return (await answer.json()) as readonly PurchaseEvent[];
}

/** Pays an open purchase page at local Stripe; the Worker has taken the signed event by the time this resolves. */
export async function payCheckout(sessionId: string): Promise<void> {
  await stripe(`sessions/${encodeURIComponent(sessionId)}/complete`);
}

/** Where a purchase page at local Stripe sends its buyer, read from the session itself. */
export async function checkoutReturns(sessionId: string): Promise<CheckoutReturns> {
  const answer = await fetch(
    `${ORIGINS.billing}/__local/stripe/sessions/${encodeURIComponent(sessionId)}`,
    { signal: AbortSignal.timeout(CALL_LIMIT_MS) },
  );
  if (!answer.ok) throw new Error(`billing: no session ${sessionId}: ${answer.status}`);
  return (await answer.json()) as CheckoutReturns;
}

/** Closes an open page at local Stripe without telling the Worker, so only a read finds it expired. */
export async function expireCheckoutQuietly(sessionId: string): Promise<void> {
  await post(`/__local/stripe/sessions/${encodeURIComponent(sessionId)}/expire-quietly`);
}

/** Where the Worker holds a purchase, and what cire-api last acknowledged of it. */
export async function workerPurchase(
  reference: string,
): Promise<{ readonly status: string; readonly acknowledgedStatus: string | null }> {
  const answer = (await post("/purchaseStatus", [{ reference }])) as Answer & {
    readonly status?: string;
    readonly acknowledgedStatus?: string | null;
  };
  return { status: answer.status ?? "none", acknowledgedStatus: answer.acknowledgedStatus ?? null };
}

/** What the Worker sells a product for now, in its currency's smallest unit. */
export async function productPrice(productId: string): Promise<number> {
  const { products = [] } = (await post("/products", [])) as Answer & {
    readonly products?: ReadonlyArray<{ productId: string; unitAmount: number | null }>;
  };
  const amount = products.find((product) => product.productId === productId)?.unitAmount;
  if (typeof amount !== "number") throw new Error(`billing sells no ${productId}`);
  return amount;
}
