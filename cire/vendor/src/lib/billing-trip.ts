import { epochMilliseconds } from "@shared/temporal/now";

const BILLING_TRIP_KEY = "cire.vendor.billing-trip";

/** How long a trip to Stripe is honoured: a day, as long as a Checkout session lives. */
export const BILLING_TRIP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Note that this tab is leaving for Stripe on `orgId`'s behalf, at `now`. */
export function rememberBillingTrip(orgId: string, now: number = epochMilliseconds()): void {
  try {
    sessionStorage.setItem(BILLING_TRIP_KEY, JSON.stringify({ orgId, startedAt: now }));
  } catch {}
}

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
export function takeBillingTrip(now: number = epochMilliseconds()): { orgId: string } | null {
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
