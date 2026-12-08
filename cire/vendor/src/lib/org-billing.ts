// One organisation's billing read, shared by its listing view and its billing
// view: the org view reads it once as it opens, so switching between the two
// costs no second request against the per-profile limit of ten a minute
// cire-api keeps across every organisation (`vendor-billing.ts`).
import { type Accessor, createSignal, onCleanup } from "solid-js";

import { redirectToLogin } from "./api";
import {
  type BillingProblem,
  type BillingRead,
  billingError,
  fetchBilling,
  heldSubscription,
  type PollOutcome,
  pollUntilActive,
} from "./billing-store";

type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** How the vendor came back from Stripe: `?billing=` on the return URL. */
export type Returning = "done" | "cancelled" | "return";

const RETURNING: ReadonlySet<string> = new Set(["done", "cancelled", "return"]);
export const isReturning = (value: string | null): value is Returning =>
  value !== null && RETURNING.has(value);

/**
 * A first read that failed in one of these ways starts no poll: the routes
 * are not there, the session has ended, or the vendor is not a member.
 */
const NO_POLL: ReadonlySet<string> = new Set(["not_mounted", "auth", "not_org_member"]);

/** The confirmation after Checkout: running, or how it ended. */
export type PollState = "polling" | PollOutcome;

export interface OrgBilling {
  /** The last read that answered; `undefined` before the first. */
  readonly read: Accessor<BillingRead | undefined>;
  readonly loading: Accessor<boolean>;
  /** Why the last read failed, or `null` once one answers. */
  readonly problem: Accessor<BillingProblem | null>;
  readonly poll: Accessor<PollState | null>;
  /** How the vendor came back from Stripe, until they refresh. */
  readonly returning: Accessor<Returning | null>;
  /** Read again, once, and forget the return. */
  readonly refresh: () => void;
}

/**
 * Read `orgId`'s billing now, inside the caller's owner, which stops every
 * request when it is disposed. Back from Checkout (`returning` `done`), a read
 * that finds no subscription held yet starts the poll (`pollUntilActive`),
 * whose every read replaces the shared one. An expired session signs the
 * vendor in again from wherever it surfaces.
 */
export function createOrgBilling(
  authFetch: AuthFetch,
  orgId: string,
  returning: Returning | null,
): OrgBilling {
  const [read, setRead] = createSignal<BillingRead>();
  const [loading, setLoading] = createSignal(true);
  const [problem, setProblem] = createSignal<BillingProblem | null>(null);
  const [poll, setPoll] = createSignal<PollState | null>(null);
  const [back, setBack] = createSignal(returning);
  const abort = new AbortController();
  onCleanup(() => abort.abort());
  const { signal } = abort;

  const fail = (err: unknown): BillingProblem => {
    const found = billingError(err);
    if (found.kind === "auth") redirectToLogin();
    return found;
  };

  const take = (value: BillingRead) => {
    setRead(value);
    setProblem(null);
  };

  async function load(): Promise<BillingRead | undefined> {
    setLoading(true);
    try {
      const value = await fetchBilling(authFetch, orgId, signal);
      take(value);
      return value;
    } catch (err) {
      if (!signal.aborted) setProblem(fail(err));
      return undefined;
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }

  // The poll's own abort, chained to the organisation's, so a refresh stops
  // it rather than reading beside it.
  let stopPoll: () => void = () => {};

  async function confirm(first: BillingRead | undefined) {
    if (first && heldSubscription(first)) return setPoll("active");
    const kind = problem()?.kind;
    if (kind === "rate_limited") return setPoll("rate_limited");
    if (kind !== undefined && NO_POLL.has(kind)) return;
    const own = new AbortController();
    const stop = () => own.abort();
    signal.addEventListener("abort", stop, { once: true });
    stopPoll = stop;
    setPoll("polling");
    try {
      const outcome = await pollUntilActive(authFetch, orgId, { signal: own.signal, onRead: take });
      if (!own.signal.aborted) setPoll(outcome);
    } catch (err) {
      fail(err);
      if (!own.signal.aborted) setPoll(null);
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  void (async () => {
    const first = await load();
    if (returning === "done" && !signal.aborted) await confirm(first);
  })();

  return {
    read,
    loading,
    problem,
    poll,
    returning: back,
    refresh: () => {
      stopPoll();
      setPoll(null);
      setBack(null);
      void load();
    },
  };
}
