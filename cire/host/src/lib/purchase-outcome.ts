import type { PaidTier } from "./tiers";
import { fetchPurchase } from "./upgrade-api";
import { POLL_ATTEMPTS, pollDelayMs } from "./upgrade-return";

type PurchaseOutcome =
  | { outcome: "paid"; tier: PaidTier | null }
  | { outcome: "failed" | "refunding" | "refunded" | "pending" };

/**
 * Ask where a purchase has got to until it ends, or until the last of
 * `POLL_ATTEMPTS` reads, `pollDelayMs` apart.
 *
 * `paid` names the tier bought, or `null` for one this build does not know.
 * `failed` charged nothing. `refunding` is a payment Cire is giving back on its
 * own; `refunded` is one a person gave back. `pending` means no read found an
 * end; one that fails, or finds no such purchase, is asked again like one that
 * finds the payment still open.
 *
 * Aborting `signal` clears the timer and rejects at once with `signal.reason`,
 * and so does a call whose signal has already aborted. It is the only
 * rejection, so a caller that stopped can never take it for an outcome.
 */
export async function watchPurchase(
  authFetch: Parameters<typeof fetchPurchase>[0],
  weddingId: string,
  purchaseId: string,
  signal: AbortSignal,
): Promise<PurchaseOutcome> {
  signal.throwIfAborted();
  let stop = () => {};
  const stopped = new Promise<never>((_resolve, reject) => {
    stop = () => reject(signal.reason);
  });
  signal.addEventListener("abort", stop);
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    // oxlint-disable no-await-in-loop
    for (let attempt = 0; ; attempt += 1) {
      const state = await Promise.race([
        fetchPurchase(authFetch, weddingId, purchaseId).catch(() => null),
        stopped,
      ]);
      switch (state?.status) {
        case "succeeded":
          return { outcome: "paid", tier: state.tier };
        case "failed":
        case "expired":
          return { outcome: "failed" };
        case "refunding":
        case "auto_refunded":
        case "refund_failed":
          return { outcome: "refunding" };
        case "refunded":
          return { outcome: "refunded" };
      }
      if (attempt === POLL_ATTEMPTS - 1) return { outcome: "pending" };
      await Promise.race([
        new Promise((resolve) => {
          timer = setTimeout(resolve, pollDelayMs(attempt));
        }),
        stopped,
      ]);
    }
    // oxlint-enable no-await-in-loop
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}
