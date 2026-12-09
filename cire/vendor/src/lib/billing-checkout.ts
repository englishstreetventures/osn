import { apiUrl } from "./api";
import {
  type AuthFetch,
  BadRedirectError,
  type BillingRead,
  billingPath,
  ensureOk,
  heldSubscription,
  safeJson,
} from "./billing-store";
import { rememberBillingTrip } from "./billing-trip";

const STRIPE_ORIGINS: ReadonlySet<string> = new Set([
  "https://checkout.stripe.com",
  "https://billing.stripe.com",
]);

function stripeUrl(value: unknown): string {
  if (typeof value !== "string") throw new BadRedirectError();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRedirectError();
  }
  if (!STRIPE_ORIGINS.has(url.origin)) throw new BadRedirectError();
  return url.href;
}

const leaveFor = (url: string) => window.location.assign(url);

async function leaveWith(res: Response, orgId: string, go: (url: string) => void): Promise<void> {
  await ensureOk(res);
  const body = await safeJson<{ url: unknown }>(res);
  const url = stripeUrl(body?.url);
  rememberBillingTrip(orgId);
  go(url);
}

/**
 * Open Stripe Checkout for `plan` in `currency`, exactly as the catalogue
 * names it. Nothing is followed unless cire-api answers a Stripe URL.
 */
export async function startCheckout(
  authFetch: AuthFetch,
  orgId: string,
  plan: string,
  currency: string,
  go: (url: string) => void = leaveFor,
): Promise<void> {
  const res = await authFetch(apiUrl(`${billingPath(orgId)}/checkout`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan, currency }),
  });
  await leaveWith(res, orgId, go);
}

/** Open Stripe's customer portal for the organisation. */
export async function openPortal(
  authFetch: AuthFetch,
  orgId: string,
  go: (url: string) => void = leaveFor,
): Promise<void> {
  const res = await authFetch(apiUrl(`${billingPath(orgId)}/portal`), { method: "POST" });
  await leaveWith(res, orgId, go);
}

/**
 * The currency a lapsed organisation must subscribe in again: Stripe keeps one
 * currency per customer, so every past subscription's agrees. `null` while
 * one is still held (no checkout then) or before any.
 */
export function lockedCurrency(read: BillingRead): string | null {
  const { subscriptions } = read.status;
  if (subscriptions.length === 0 || heldSubscription(read)) return null;
  return subscriptions[0]!.currency;
}
