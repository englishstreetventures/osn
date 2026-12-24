import { isDotSegment, isModule, type Module } from "./dashboard-route";

/** A return from Stripe's page, read from the address. */
export type UpgradeReturn = { weddingId: string } & (
  | { purchaseId: string; module: Module | "setup" | null }
  | { purchaseId: null; module: "setup" }
);

const SETUP_CHECKOUT_KEY = "cire.setup.checkout";
const SAID_KEY = "cire.upgrades.said";

/** Keeps, for this tab, the wedding whose checkout setup has just begun. */
export function rememberSetupCheckout(weddingId: string): void {
  try {
    window.sessionStorage.setItem(SETUP_CHECKOUT_KEY, weddingId);
  } catch {}
}

/** Forgets it: a checkout began elsewhere, or a return has been read. */
export function forgetSetupCheckout(): void {
  try {
    window.sessionStorage.removeItem(SETUP_CHECKOUT_KEY);
  } catch {}
}

/** The wedding whose checkout setup last began in this tab, or null. */
export function setupCheckout(): string | null {
  try {
    return window.sessionStorage.getItem(SETUP_CHECKOUT_KEY);
  } catch {
    return null;
  }
}

/** What tells one return from another. */
export const keyOf = ({ weddingId, purchaseId }: UpgradeReturn) =>
  `${weddingId}:${purchaseId ?? ""}`;

function saidInThisTab(): string[] {
  const kept: unknown = JSON.parse(window.sessionStorage.getItem(SAID_KEY) ?? "[]");
  return Array.isArray(kept) ? kept.filter((key) => typeof key === "string") : [];
}

/** Keeps, for this tab, that this purchase's outcome has been said. A cancel is
 *  not kept: the next one names no purchase either. */
export function rememberSaid(found: UpgradeReturn): void {
  if (found.purchaseId === null) return;
  try {
    const keys = new Set([...saidInThisTab(), keyOf(found)]);
    window.sessionStorage.setItem(SAID_KEY, JSON.stringify([...keys]));
  } catch {}
}

/** Whether this purchase's outcome has been said in this tab. */
export function wasSaid(found: UpgradeReturn): boolean {
  try {
    return saidInThisTab().includes(keyOf(found));
  } catch {
    return false;
  }
}

/**
 * Read the receipt out of a URL's query, or `null` when there isn't one.
 *
 * `m` is where the organiser left for Stripe from. `setup` opens setup at its
 * plan page, which says how the payment ended. A module's name is only checked
 * against the real list, and an unknown one reads as `null`: either way a toast
 * says it, over the list of weddings.
 *
 * `begunInSetup` is the wedding {@link setupCheckout} remembers. A return for it
 * is setup's whatever `m` says, since a checkout begun on the dashboard and
 * taken up again in setup keeps the address it was made with.
 *
 * A `null` purchase means the organiser cancelled at Stripe. Only a return to
 * setup reads that way; one to a module with no purchase is not a receipt.
 */
export function readUpgradeReturn(
  search: string,
  begunInSetup: string | null = null,
): UpgradeReturn | null {
  const params = new URLSearchParams(search);
  const purchaseId = params.get("upgrade");
  const weddingId = params.get("w");
  if (!weddingId || isDotSegment(weddingId)) return null;
  const from = weddingId === begunInSetup ? "setup" : params.get("m");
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
 * `pathname + search + hash` on EVERY hash write, so an unstripped `?upgrade=`
 * would be copied into every entry pushed after it. `lib/entry-state.ts` holds
 * the receipt instead, in the one history entry it came back on.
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
