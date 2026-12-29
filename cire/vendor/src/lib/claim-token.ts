const CLAIM_TOKEN_KEY = "cire.vendor.claim-token";

/**
 * Keep a claim link's token in this tab, so the claim page finds it again after
 * the trip to sign in. Where the browser refuses the page its storage, the
 * token lasts as long as the page.
 */
export function keepClaimToken(token: string): void {
  try {
    sessionStorage.setItem(CLAIM_TOKEN_KEY, token);
  } catch {}
}

/** The token this tab holds, or `""`. */
export function keptClaimToken(): string {
  try {
    return sessionStorage.getItem(CLAIM_TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Drop it: the claim went through, its link is dead, or the person signed out. */
export function forgetClaimToken(): void {
  try {
    sessionStorage.removeItem(CLAIM_TOKEN_KEY);
  } catch {}
}
