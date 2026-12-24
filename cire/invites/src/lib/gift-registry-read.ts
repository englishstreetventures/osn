/** Mirrors `RegistryItemKind` in `cire/api/src/services/registry.ts`. */
export type GiftRegistryItemKind = "product" | "cash_fund";

/** Mirrors `PublicRegistryItemDto`. Carries counts only — never a claimant. */
export interface GiftRegistryItem {
  id: string;
  kind: GiftRegistryItemKind;
  title: string;
  description: string | null;
  /** LAST SEGMENT of the R2 key (`registry-<uuid>`), not a URL. */
  imageName: string | null;
  /** Serialized crop as stored; not parsed here. */
  imageCrop: string | null;
  externalUrl: string | null;
  priceMinor: number | null;
  quantityWanted: number;
  quantityClaimed: number;
  category: string | null;
  sortOrder: number;
}

/**
 * Mirrors `PublicRegistryFundDto` — one of the couple's cash funds. Its name,
 * picture and the couple's words about it, and whether it is a group gift, and
 * nothing else: a fund's goal or a group gift's target, and how much has come
 * in, are the couple's alone.
 */
export interface GiftRegistryFund {
  id: string;
  title: string;
  description: string | null;
  /** LAST SEGMENT of the R2 key (`registry-<uuid>`), not a URL. */
  imageName: string | null;
  imageCrop: string | null;
  sortOrder: number;
  /**
   * One item several households give money towards, which the couple buy
   * themselves. Optional because this site can reach production before the
   * API that sends it; absent reads as a plain fund.
   */
  groupGift?: boolean;
}

/** Mirrors `PublicRegistryDto`. One primary currency for the whole list. */
export interface GiftRegistry {
  headline: string | null;
  message: string | null;
  /**
   * The gift section's intro from the invite's copy, shown in place of
   * `message` when the couple wrote one. Only the signed-in reads carry it.
   * Optional because this site can reach production before the API that sends
   * it; absent reads as none.
   */
  intro?: string | null;
  cashGiftsEnabled: boolean;
  currency: string;
  /** The gifts to reserve. Never a cash fund. */
  items: GiftRegistryItem[];
  /**
   * The cash funds a guest may give to, present only while the couple take
   * money. Optional because this site can reach production before the API
   * that sends it; absent reads as none.
   */
  funds?: GiftRegistryFund[];
}

/** Mirrors `PublicRegistrySummaryDto`: what the invitation's gift band shows of the list. */
export interface GiftRegistrySummary {
  headline: string | null;
  message: string | null;
  /** As on {@link GiftRegistry}. */
  intro: string | null;
  /** Up to four gift pictures, in list order, each named as an item's `imageName` is. */
  previewImageNames: string[];
}

/**
 * What a signed-in gift read answers when it holds nothing to show.
 *
 * `signed-out` is the 401 a visitor with no `cire_session` gets: a gift list
 * names what a couple want and what it costs, and they only ever showed it to
 * the people they invited, so it sits behind the same claim the rest of the
 * invitation does.
 *
 * `hidden` is the API's single 404 `registry_not_found`, which covers unknown
 * slug, unentitled wedding, a registry that exists but is not published, and a
 * household of ANOTHER wedding — one code on purpose, so no caller can probe
 * which. The band on the invite renders NOTHING on either `hidden` or
 * `signed-out`; that is a different thing from a published registry with no
 * items, which renders its heading and an empty note.
 */
export type GiftRefusal = { kind: "signed-out" } | { kind: "hidden" } | { kind: "error" };

/** A signed-in gift read: its body, under the name the caller gave it, or why there is none. */
export type GiftRead<Name extends string, Body> =
  | ({ kind: "ok" } & Record<Name, Body>)
  | GiftRefusal;

/**
 * How every signed-in gift read is sent. Credentialed: the session cookie lives
 * on the API origin, so without `credentials: "include"` each answers "signed
 * out". `no-store` matches the routes' own header: a stale list shows a claimed
 * gift as available.
 */
export const GIFT_READ = { credentials: "include", cache: "no-store" } as const;

/** The gift list's routes on cire-api, for this wedding. */
export function giftRegistryBase(apiUrl: string, slug: string): string {
  return `${apiUrl}/api/invite/${encodeURIComponent(slug)}/registry`;
}

/** Reads the answer to a request already sent as {@link GIFT_READ} says. */
export async function readGiftAnswer<Name extends string, Body>(
  name: Name,
  sent: Promise<Response>,
): Promise<GiftRead<Name, Body>> {
  try {
    const res = await sent;
    if (res.status === 401) return { kind: "signed-out" };
    if (res.status === 404) return { kind: "hidden" };
    if (!res.ok) return { kind: "error" };
    return { kind: "ok", [name]: await res.json() } as { kind: "ok" } & Record<Name, Body>;
  } catch {
    return { kind: "error" };
  }
}

/** The band's read: the list in brief, with no item rows. */
export function fetchGiftRegistrySummary(
  apiUrl: string,
  slug: string,
): Promise<GiftRead<"summary", GiftRegistrySummary>> {
  return readGiftAnswer<"summary", GiftRegistrySummary>(
    "summary",
    fetch(`${giftRegistryBase(apiUrl, slug)}/summary`, GIFT_READ),
  );
}
