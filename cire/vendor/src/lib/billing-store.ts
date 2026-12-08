// Data layer for an organisation's Cire Vendor Pro billing. Pure async helpers
// over `authFetch`, as vendor-store.ts is, plus the pure reading of a billing
// answer into the one state the screen shows. Every call goes to cire-api's
// billing routes (`cire/api/src/routes/vendor-billing.ts`), which answer 404
// wherever they are not mounted.
import { isAuthExpired } from "@shared/rp-auth";

import { apiUrl } from "./api";
import { rememberBillingTrip } from "./billing-trip";

type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Why the organisation has Vendor Pro, or `none`. */
export type AccessReason = "subscription" | "trial" | "grace" | "grant" | "none";

/** One subscription as cire-api shows it: no Stripe ids, dates as ISO strings. */
export interface BillingSubscription {
  planId: string | null;
  /** Stripe's status, as stored: `trialing`, `active`, `past_due`, `canceled`… */
  status: string;
  interval: string | null;
  /** Upper case, as Stripe's answer is read: `AUD`, `INR`. */
  currency: string;
  currentPeriodEnd: string | null;
  trialEnd: string | null;
  cancelAtPeriodEnd: boolean;
  pastDueSince: string | null;
  currentPeriodPaid: boolean;
}

export interface BillingGrant {
  featureId: string;
  expiresAt: string | null;
}

/** Billing's answer for one feature. `until` is the grant's end when `reason` is `grant`. */
export interface FeatureAccess {
  allowed: boolean;
  reason: AccessReason;
  status: string | null;
  until: string | null;
}

export interface BillingPrice {
  currency: string;
  /** Minor units, or `null` when Stripe holds no amount for it. */
  unitAmount: number | null;
}

export interface BillingPlan {
  planId: string;
  name: string;
  interval: string | null;
  /** False when Stripe has no active price for it: never offered. */
  available: boolean;
  taxBehavior: string | null;
  defaultCurrency: string | null;
  prices: BillingPrice[];
}

/** `GET /api/vendor/orgs/:orgId/billing`. */
export interface BillingRead {
  status: {
    subscriptions: BillingSubscription[];
    grants: BillingGrant[];
    features: { vendor_pro?: FeatureAccess };
  };
  plans: BillingPlan[];
  /** The caller is an admin of the organisation: checkout and the portal are theirs. */
  canManage: boolean;
  /** `VENDOR_BILLING_ENFORCED`: enquiries to a free organisation go by email. */
  enforced: boolean;
}

/** A refused billing call: its HTTP status and cire-api's `error` code, when it sent one. */
export class BillingRequestError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(status: number, code: string | null) {
    super(code ?? `billing_${status}`);
    this.name = "BillingRequestError";
    this.status = status;
    this.code = code;
  }
}

/** An answered address that is not Stripe's own, refused before the page goes anywhere. */
export class BadRedirectError extends Error {
  constructor() {
    super("bad_redirect");
    this.name = "BadRedirectError";
  }
}

/** Read the response as JSON, or null if the body isn't JSON. */
async function safeJson<T>(res: Response): Promise<Partial<T> | null> {
  try {
    return (await res.json()) as Partial<T>;
  } catch {
    return null;
  }
}

async function ensureOk(res: Response): Promise<void> {
  if (res.ok) return;
  const body = await safeJson<{ error: unknown }>(res);
  throw new BillingRequestError(res.status, typeof body?.error === "string" ? body.error : null);
}

const billingPath = (orgId: string) => `/api/vendor/orgs/${encodeURIComponent(orgId)}/billing`;

/** The organisation's billing: its subscriptions, grants, access and the plans on offer. */
export async function fetchBilling(
  authFetch: AuthFetch,
  orgId: string,
  signal?: AbortSignal,
): Promise<BillingRead> {
  const res = await authFetch(apiUrl(billingPath(orgId)), { signal });
  await ensureOk(res);
  const body = await safeJson<BillingRead>(res);
  if (!body?.status || !Array.isArray(body.plans)) throw new BillingRequestError(res.status, null);
  return {
    status: body.status,
    plans: body.plans,
    canManage: body.canManage === true,
    enforced: body.enforced === true,
  };
}

/** The two origins Stripe serves Checkout and the customer portal from. */
const STRIPE_ORIGINS: ReadonlySet<string> = new Set([
  "https://checkout.stripe.com",
  "https://billing.stripe.com",
]);

/**
 * The answered URL when its parsed origin is one of Stripe's two exactly:
 * https, that host, the default port. Anything else is not followed.
 */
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

/** Leave for Stripe in this tab, so its return lands back here. */
const leaveFor = (url: string) => window.location.assign(url);

/**
 * Follow a session answer to Stripe: only a Stripe URL, and only after noting
 * which organisation this tab is leaving for (`billing-trip.ts`), since the
 * return URL does not name it.
 */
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

/** Stripe statuses that end a subscription for good (`@shared/billing`'s policy). */
const TERMINAL: ReadonlySet<string> = new Set(["canceled", "incomplete_expired"]);
export const isOver = (subscription: BillingSubscription) => TERMINAL.has(subscription.status);

/** The subscription the organisation still holds, if any: checkout is refused while one exists. */
export const heldSubscription = (read: BillingRead): BillingSubscription | undefined =>
  read.status.subscriptions.find((subscription) => !isOver(subscription));

export type PollOutcome = "active" | "processing" | "rate_limited";

/** After Checkout: 1s, 2s, 4s, 8s, 8s, five reads in about 23 seconds. */
export const POLL_DELAYS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 8_000];

/** Wait `ms`, or less if `signal` aborts first; true when it aborted. */
function wait(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(true);
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve(signal?.aborted === true);
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

export interface PollOptions {
  readonly delays?: readonly number[];
  readonly signal?: AbortSignal;
  /** Every read that answered, in order. */
  readonly onRead?: (read: BillingRead) => void;
}

/**
 * Read the organisation's billing after each delay until a subscription that
 * is not over appears (`active`), the delays run out (`processing`), or
 * cire-api says the caller has read too often (`rate_limited`, at once). A
 * read that fails otherwise is skipped; a grant alone never ends it, since it
 * says nothing about the Checkout just finished. Checkout is offered only
 * while the organisation holds no subscription, so one that appears is the
 * one this Checkout made. An expired session is thrown to the caller;
 * aborting stops it with no further read.
 */
export async function pollUntilActive(
  authFetch: AuthFetch,
  orgId: string,
  options: PollOptions = {},
): Promise<PollOutcome> {
  const { delays = POLL_DELAYS, signal, onRead } = options;
  for (const delay of delays) {
    // oxlint-disable-next-line no-await-in-loop -- each read waits out its delay first: spacing them is the point
    if (await wait(delay, signal)) return "processing";
    let read: BillingRead;
    try {
      // oxlint-disable-next-line no-await-in-loop -- the next read depends on whether this one found the subscription
      read = await fetchBilling(authFetch, orgId, signal);
    } catch (err) {
      const { kind } = billingError(err);
      if (kind === "auth") throw err;
      if (kind === "rate_limited") return "rate_limited";
      if (signal?.aborted) return "processing";
      continue;
    }
    onRead?.(read);
    if (heldSubscription(read)) return "active";
  }
  return "processing";
}

/** The one state the billing screen shows, with the dates it names. */
export type BillingState =
  | { kind: "free" }
  | { kind: "trial"; ends: Date | null; interval: string | null }
  | { kind: "active"; renews: Date | null; interval: string | null }
  | { kind: "cancelling"; ends: Date | null }
  | { kind: "past_due"; graceEnds: Date | null }
  | { kind: "needs_portal"; status: string }
  | { kind: "lapsed" }
  | { kind: "granted"; until: Date | null };

const date = (iso: string | null): Date | null => (iso === null ? null : new Date(iso));

/**
 * What the organisation's billing is, read from one answer at `now`.
 *
 * A subscription not yet over decides first: trial or active (cancelling when
 * set to end), past due within its grace, and otherwise a subscription that
 * needs Stripe's portal — unpaid, paused, incomplete, a status this portal
 * does not know, or any that leaves the organisation without access. Past
 * due names its grace end only when the access is the grace's: a grant
 * decides first, and its `until` is the grant's. With no such subscription, a
 * grant still running is `granted`, a past subscription `lapsed`, and
 * nothing `free`.
 */
export function billingState(read: BillingRead, now: Date): BillingState {
  const access = read.status.features.vendor_pro;
  const allowed = access?.allowed === true;
  const held = heldSubscription(read);
  if (held) {
    if (!allowed) return { kind: "needs_portal", status: held.status };
    switch (held.status) {
      case "trialing": {
        const ends = date(held.trialEnd ?? held.currentPeriodEnd);
        return held.cancelAtPeriodEnd
          ? { kind: "cancelling", ends }
          : { kind: "trial", ends, interval: held.interval };
      }
      case "active": {
        const end = date(held.currentPeriodEnd);
        return held.cancelAtPeriodEnd
          ? { kind: "cancelling", ends: end }
          : { kind: "active", renews: end, interval: held.interval };
      }
      case "past_due": {
        return {
          kind: "past_due",
          graceEnds: access?.reason === "grace" ? date(access.until) : null,
        };
      }
      default: {
        return { kind: "needs_portal", status: held.status };
      }
    }
  }
  if (allowed && access?.reason === "grant") {
    const until = date(access.until);
    if (until === null || until.getTime() > now.getTime()) return { kind: "granted", until };
  }
  return read.status.subscriptions.length > 0 ? { kind: "lapsed" } : { kind: "free" };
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

/** What went wrong with a billing call, as a kind the screen branches on and words it shows. */
export interface BillingProblem {
  readonly kind: string;
  readonly message: string;
}

// The key is a server-supplied code, so the contract is an index signature and
// the `??` below is the real miss handler.
interface BillingMessages {
  readonly [code: string]: string;
}

const MESSAGES: BillingMessages = {
  checkout_disabled: "Subscriptions aren't open yet. Try again later.",
  already_subscribed:
    "This organisation already has a subscription. Use Manage billing to change it.",
  checkout_in_flight: "A checkout for this organisation is already open. Try again in a minute.",
  no_billing_customer: "This organisation has no billing account yet. Choose a plan first.",
  forbidden: "Only an organisation admin can manage billing.",
  not_org_member: "You don't have access to that organisation.",
  currency_refused: "That currency isn't on offer. Choose another.",
  unknown_plan: "That plan isn't on offer any more. Refresh and choose again.",
  plan_unavailable: "That plan isn't available right now. Try again later.",
  return_url_refused: "Billing isn't set up for this portal yet. Try again later.",
  invalid_ref: "Billing isn't set up for this organisation yet. Try again later.",
  billing_unavailable: "Billing didn't answer in time. Try again.",
  rate_limiter_unavailable: "Billing is busy. Try again in a minute.",
} satisfies Record<string, string>;

const UNKNOWN = "Something went wrong with billing. Try again.";

/**
 * Map a caught billing error to its kind and plain words. `auth` means the
 * session has ended and the caller signs the vendor in again; `rate_limited`
 * is keyed on 429 alone, since that answer's body is prose; `not_mounted` is
 * the 404 of a tier where the billing routes do not exist.
 */
export function billingError(err: unknown): BillingProblem {
  if (isAuthExpired(err)) return { kind: "auth", message: "Your session has ended." };
  if (err instanceof BadRedirectError) {
    return {
      kind: "bad_redirect",
      message: "Billing answered with an address that isn't Stripe's, so nothing was opened.",
    };
  }
  if (err instanceof BillingRequestError) {
    if (err.status === 401) return { kind: "auth", message: "Your session has ended." };
    if (err.status === 429) {
      return { kind: "rate_limited", message: "Too many billing requests. Try again in a minute." };
    }
    if (err.status === 404)
      return { kind: "not_mounted", message: "Billing isn't available here yet." };
    const message = err.code === null ? undefined : MESSAGES[err.code];
    if (message !== undefined && err.code !== null) return { kind: err.code, message };
  }
  return { kind: "unknown", message: UNKNOWN };
}
