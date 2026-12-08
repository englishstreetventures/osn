// Which organisation this tab sent to Stripe, so the way back can open it.
//
// Checkout and the customer portal send the vendor back to
// `/?billing=done|cancelled|return`, which names no organisation: Stripe
// keeps return URLs on its sessions, and an address anyone can write must not
// be able to open the "confirming your subscription" state. So before the
// page leaves for Stripe it writes `{ orgId, startedAt }` here. sessionStorage
// survives the same-tab trip to Stripe and a sign-in on the way back, and no
// other origin, and no other tab, can write it.
//
// The dashboard takes the record only on a return (`?billing=` in the
// address), and deletes it whatever it holds: a return is honoured only with a
// record younger than a day, Stripe Checkout's own expiry (the billing Worker
// sets none). A load with no `?billing=` leaves it, so a vendor who goes Back
// from Stripe and then Forward to pay still lands on their organisation.
//
// Best-effort: where sessionStorage throws (blocked site data), nothing is
// written, nothing is read, and a return opens nothing.

const BILLING_TRIP_KEY = "cire.vendor.billing-trip";

/** How long a trip to Stripe is honoured: a day, as long as a Checkout session lives. */
export const BILLING_TRIP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Note that this tab is leaving for Stripe on `orgId`'s behalf, at `now`. */
export function rememberBillingTrip(orgId: string, now: number = Date.now()): void {
  try {
    sessionStorage.setItem(BILLING_TRIP_KEY, JSON.stringify({ orgId, startedAt: now }));
  } catch {
    // No record: the return opens nothing, and the vendor reopens billing.
  }
}

/** A parsed record, each field still `unknown`. */
interface TripCandidate {
  orgId?: unknown;
  startedAt?: unknown;
}

function isTripCandidate(value: unknown): value is TripCandidate {
  return typeof value === "object" && value !== null;
}

/**
 * Take the record of this tab's last trip to Stripe off storage, and answer
 * its organisation when the record is whole and no more than a day old at
 * `now`. The record is deleted whether or not it is usable.
 */
export function takeBillingTrip(now: number = Date.now()): { orgId: string } | null {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(BILLING_TRIP_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(BILLING_TRIP_KEY);
  } catch {
    return null;
  }
  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isTripCandidate(record)) return null;
  const { orgId, startedAt } = record;
  if (typeof orgId !== "string" || orgId === "" || typeof startedAt !== "number") return null;
  const age = now - startedAt;
  return age >= 0 && age <= BILLING_TRIP_MAX_AGE_MS ? { orgId } : null;
}
