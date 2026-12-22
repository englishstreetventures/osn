import { Temporal } from "@shared/temporal";

import { instantOrNull } from "./clock";

/** Every subscription status Stripe documents for the pinned API version. */
export const KNOWN_STATUSES = [
  "incomplete",
  "incomplete_expired",
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "paused",
] as const;
export type KnownStatus = (typeof KNOWN_STATUSES)[number];

const KNOWN: ReadonlySet<string> = new Set(KNOWN_STATUSES);
export const isKnownStatus = (status: string): status is KnownStatus => KNOWN.has(status);

const TERMINAL: ReadonlySet<string> = new Set(["canceled", "incomplete_expired"]);
export const isTerminalStatus = (status: string): boolean => TERMINAL.has(status);

export type AccessReason = "subscription" | "trial" | "grace" | "grant" | "none";

export interface AccessPolicy {
  /** Days of access while `past_due`. */
  readonly graceDays: number;
  /** Hours past a period or trial end before access stops, for a late renewal webhook. */
  readonly periodLeewayHours: number;
  /** A customer gets one trial, ever. */
  readonly oneTrialPerCustomer: boolean;
}

export const DEFAULT_POLICY: AccessPolicy = {
  graceDays: 7,
  periodLeewayHours: 48,
  oneTrialPerCustomer: true,
};

/** The stored facts about one subscription that access depends on. */
export interface SubscriptionFacts {
  readonly status: string;
  /** Feature ids the subscription's plan includes. */
  readonly features: readonly string[];
  readonly currentPeriodEnd: Temporal.Instant | null;
  readonly trialEnd: Temporal.Instant | null;
  readonly pastDueSince: Temporal.Instant | null;
}

export interface GrantFacts {
  readonly featureId: string;
  /** `null` is a grant with no expiry. */
  readonly expiresAt: Temporal.Instant | null;
}

/** One feature's answer for one customer. */
export interface FeatureAccess {
  readonly allowed: boolean;
  readonly reason: AccessReason;
  /** The deciding subscription's status, or `null` when no subscription bears on it. */
  readonly status: string | null;
  /** When the access ends (exclusive); `null` when denied or open-ended. */
  readonly until: Temporal.Instant | null;
}

interface SubscriptionDecision {
  readonly allowed: boolean;
  readonly reason: Exclude<AccessReason, "grant">;
  readonly until: Temporal.Instant | null;
  readonly unknownStatus: boolean;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const plus = (at: Temporal.Instant | null, ms: number): Temporal.Instant | null =>
  at === null ? null : instantOrNull(at.epochMilliseconds + ms);

function accessEnd(facts: SubscriptionFacts, policy: AccessPolicy): Temporal.Instant | null {
  const leeway = policy.periodLeewayHours * HOUR_MS;
  switch (facts.status) {
    case "trialing": {
      return plus(facts.trialEnd, leeway);
    }
    case "active": {
      return plus(facts.currentPeriodEnd, leeway);
    }
    case "past_due": {
      return plus(facts.pastDueSince, policy.graceDays * DAY_MS);
    }
    default: {
      return null;
    }
  }
}

const reasonFor = (status: string): SubscriptionDecision["reason"] =>
  status === "trialing"
    ? "trial"
    : status === "active"
      ? "subscription"
      : status === "past_due"
        ? "grace"
        : "none";

export function decideSubscription(
  facts: SubscriptionFacts,
  policy: AccessPolicy,
  now: Temporal.Instant,
): SubscriptionDecision {
  const unknownStatus = !isKnownStatus(facts.status);
  const end = accessEnd(facts, policy);
  if (end === null || Temporal.Instant.compare(end, now) <= 0) {
    return { allowed: false, reason: "none", until: null, unknownStatus };
  }
  return {
    allowed: true,
    reason: reasonFor(facts.status),
    until: end,
    unknownStatus,
  };
}

const grantLive = (grant: GrantFacts, now: Temporal.Instant) =>
  grant.expiresAt === null || Temporal.Instant.compare(grant.expiresAt, now) > 0;

export function decideFeature(input: {
  readonly featureId: string;
  readonly subscriptions: readonly SubscriptionFacts[];
  readonly grants: readonly GrantFacts[];
  readonly policy: AccessPolicy;
  readonly now: Temporal.Instant;
}): FeatureAccess {
  const relevant = input.subscriptions.filter((s) => s.features.includes(input.featureId));
  const status = relevant[0]?.status ?? null;

  const grants = input.grants.filter(
    (g) => g.featureId === input.featureId && grantLive(g, input.now),
  );
  if (grants.length > 0) {
    const ends = grants.map((g) => g.expiresAt).filter((end) => end !== null);
    const open = ends.length < grants.length;
    const latest = ends.toSorted(Temporal.Instant.compare).at(-1) ?? null;
    return { allowed: true, reason: "grant", status, until: open ? null : latest };
  }

  let best: { decision: SubscriptionDecision; status: string } | null = null;
  for (const facts of relevant) {
    const decision = decideSubscription(facts, input.policy, input.now);
    if (!decision.allowed) continue;
    if (
      best === null ||
      (decision.until?.epochMilliseconds ?? 0) > (best.decision.until?.epochMilliseconds ?? 0)
    ) {
      best = { decision, status: facts.status };
    }
  }
  if (best === null) return { allowed: false, reason: "none", status, until: null };
  return {
    allowed: true,
    reason: best.decision.reason,
    status: best.status,
    until: best.decision.until,
  };
}

/**
 * The earliest future moment at which some decision for this customer changes
 * with no write: a grant expiring, grace running out, a period or trial ending.
 * `null` when nothing is pending.
 */
export function nextBoundary(input: {
  readonly subscriptions: readonly SubscriptionFacts[];
  readonly grants: readonly GrantFacts[];
  readonly policy: AccessPolicy;
  readonly now: Temporal.Instant;
}): Temporal.Instant | null {
  const candidates: Temporal.Instant[] = [];
  for (const facts of input.subscriptions) {
    const end = accessEnd(facts, input.policy);
    if (end !== null) candidates.push(end);
  }
  for (const grant of input.grants) {
    if (grant.expiresAt !== null) candidates.push(grant.expiresAt);
  }
  const future = candidates.filter((end) => Temporal.Instant.compare(end, input.now) > 0);
  return future.toSorted(Temporal.Instant.compare).at(0) ?? null;
}
