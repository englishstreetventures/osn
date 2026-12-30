import type { AuthFetch } from "@shared/rp-auth";
import { epochMilliseconds } from "@shared/temporal/now";

const WEDDING_ROUTE = /\/api\/organiser\/weddings\/[^/?#]+\//;

const WEDDING_GONE = "wedding_not_found";

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

async function errorOf(res: Response): Promise<string | null> {
  try {
    const body: unknown = await res.clone().json();
    return body && typeof body === "object" && "error" in body && typeof body.error === "string"
      ? body.error
      : null;
  } catch {
    return null;
  }
}

/** True when a response is the API refusing the caller a wedding, or saying it is gone. */
export async function refusesWedding(input: RequestInfo | URL, res: Response): Promise<boolean> {
  if (!WEDDING_ROUTE.test(urlOf(input))) return false;
  if (res.status === 403) return true;
  return res.status === 404 && (await errorOf(res)) === WEDDING_GONE;
}

/**
 * Wrap `authFetch` so every refusal on a wedding-scoped route calls
 * `onRefused` with the time the refused request was sent. The response is
 * handed back untouched: the caller still shows its own error, and the refusal
 * is only a prompt to ask the API what the organiser may see now.
 */
export function watchForbidden(
  authFetch: AuthFetch,
  onRefused: (sentAt: number) => void,
): AuthFetch {
  return async (input, init) => {
    const sentAt = epochMilliseconds();
    const res = await authFetch(input, init);
    if (await refusesWedding(input, res)) onRefused(sentAt);
    return res;
  };
}
