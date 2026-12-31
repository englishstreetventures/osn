import { apiUrl, weddingPath } from "./api";
import {
  hasCachedGuests,
  invalidateGuests,
  peekCachedGuests,
  setCachedGuests,
} from "./guests-store";
import {
  hasCachedHouseholds,
  invalidateHouseholds,
  markCachedHouseholdSent,
} from "./households-store";

/** What a host is told when the code they just copied has been replaced. */
export const CODE_CHANGED_MESSAGE =
  "This household has a new code, so the message you copied won't open the invite. Copy it again.";

/**
 * What the server made of a sent mark: `marked`; `code_changed`, the household
 * has another code by now; or `failed`, refused or never answered.
 */
export type MarkSharedOutcome = "marked" | "code_changed" | "failed";

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Tell the API a household's invite message was just copied, so Guests →
 * Households shows it as sent. Both copy actions — the per-household one in
 * `GuestTable` and the one beside the message in the invite builder — come
 * through here. The route admits an owner or an editor; callers skip it for
 * anyone else rather than send a request that can only be refused.
 *
 * The code that was copied goes with it: the server marks the household only
 * while it still has that code, and answers 409 once it has another. The cached
 * guest rows and households are stale then, and marked so; the caller reads its
 * list again and shows {@link CODE_CHANGED_MESSAGE}.
 *
 * Best-effort: it never throws — the copy has already happened.
 *
 * The cached guest rows follow the server's answer, and only a fresh list is
 * written. It is read after the POST answers, so a plus-one write made
 * meanwhile is kept, and every row of the household gets the server's time —
 * plus-ones too, since `GuestTable` takes a household's state from whichever of
 * its rows comes first. A fresh list whose answer carries no time is marked
 * stale instead. A list that is not loaded, or already stale, is left alone:
 * marking it again would throw away a load a mounted view is waiting on. The
 * cached households follow the same rules, but keep the server's time for a
 * read that is out, whose rows may be older than it
 * ({@link markCachedHouseholdSent}).
 */
export async function markHouseholdShared(
  authFetch: AuthFetch,
  weddingId: string,
  { familyId, publicId }: { readonly familyId: string; readonly publicId: string },
): Promise<MarkSharedOutcome> {
  let res: Response;
  try {
    res = await authFetch(
      apiUrl(weddingPath(weddingId, `/families/${encodeURIComponent(familyId)}/mark-shared`)),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicId }),
      },
    );
  } catch {
    return "failed";
  }
  if (res.status === 409) {
    if (hasCachedGuests(weddingId)) invalidateGuests(weddingId);
    if (hasCachedHouseholds(weddingId)) invalidateHouseholds(weddingId);
    return "code_changed";
  }
  if (!res.ok) return "failed";

  const body = (await res.json().catch(() => null)) as { codeSharedAt?: unknown } | null;
  const sharedAt = body?.codeSharedAt;
  if (typeof sharedAt === "number") {
    markCachedHouseholdSent(weddingId, { familyId, publicId, sharedAt });
  } else if (hasCachedHouseholds(weddingId)) invalidateHouseholds(weddingId);
  const rows = peekCachedGuests(weddingId);
  if (!rows || !hasCachedGuests(weddingId)) return "marked";
  if (typeof sharedAt === "number") {
    setCachedGuests(
      weddingId,
      rows.map((row) =>
        row.familyId === familyId ? Object.assign({}, row, { codeSharedAt: sharedAt }) : row,
      ),
    );
  } else {
    invalidateGuests(weddingId);
  }
  return "marked";
}
