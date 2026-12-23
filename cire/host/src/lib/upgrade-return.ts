import { isDotSegment, isModule, type Module } from "./dashboard-route";

type UpgradeReturn = { weddingId: string } & (
  | { purchaseId: string; module: Module | "setup" | null }
  | { purchaseId: null; module: "setup" }
);

/**
 * Read the receipt out of a URL's query, or `null` when there isn't one.
 *
 * `m` is validated against the real module list, and `setup`, rather than
 * trusted: it decides a route, and an unknown value would otherwise put the
 * shell into a state its parser cannot produce. An unknown one reads as a
 * `null` module.
 *
 * A `null` purchase means the organiser cancelled at Stripe. Only a link to
 * setup reads that way; one to a module with no purchase is not a receipt.
 */
export function readUpgradeReturn(search: string): UpgradeReturn | null {
  const params = new URLSearchParams(search);
  const purchaseId = params.get("upgrade");
  const weddingId = params.get("w");
  const from = params.get("m");
  if (!weddingId || isDotSegment(weddingId)) return null;
  if (!purchaseId) return from === "setup" ? { weddingId, purchaseId: null, module: from } : null;
  if (isDotSegment(purchaseId)) return null;
  return {
    purchaseId,
    weddingId,
    module: from !== null && (from === "setup" || isModule(from)) ? from : null,
  };
}

/**
 * Strip the receipt params, keeping everything else.
 *
 * Required, not tidiness: `OrganiserApp` rebuilds the URL as
 * `pathname + search + hash` on EVERY hash write, and the login bounce carries
 * `search` through too — so an unstripped `?upgrade=` survives every later
 * navigation, refresh and bookmark, and the handler re-polls and re-toasts each
 * time.
 */
export function clearUpgradeParams(url: URL): string {
  const next = new URL(url.href);
  for (const key of ["upgrade", "w", "m"]) next.searchParams.delete(key);
  return `${next.pathname}${next.search}${next.hash}`;
}

/** How long to keep asking before giving up on a webhook that has not landed. */
export const POLL_ATTEMPTS = 8;
/**
 * Gap between polls, growing.
 *
 * Stripe's delivery is usually inside a second, so the first few are quick;
 * after that the honest thing is to slow down rather than hammer an endpoint
 * that is waiting on somebody else's queue.
 */
export function pollDelayMs(attempt: number): number {
  return Math.min(500 * 2 ** attempt, 8_000);
}
