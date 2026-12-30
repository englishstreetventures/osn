import { samePackages } from "./same-packages";
import {
  AnswerLostError,
  type AuthFetch,
  fetchListing,
  type Listing,
  type ListingInput,
  mayBeStored,
  mayStillLand,
  putListing,
  refusedAs,
} from "./vendor-store";

type Typed = Omit<ListingInput, "listingId">;

const detailsOf = (one: Typed) =>
  JSON.stringify([
    one.name,
    one.categories.toSorted(),
    one.description ?? null,
    one.email ?? null,
    one.phone ?? null,
    one.website ?? null,
    one.instagram ?? null,
    one.locationText ?? null,
    one.priceBand ?? null,
    one.priceMinMinor ?? null,
    one.priceMaxMinor ?? null,
  ]);

const holds = (found: Listing, sent: Typed) =>
  detailsOf(found) === detailsOf(sent) && samePackages(found.packages ?? [], sent.packages ?? []);

/**
 * Save an organisation's first listing. An answer that is lost says nothing of
 * whether the listing was made, so the listing is read before anything is said:
 * one that holds what was sent is this save's, and any other is a colleague's.
 * When that read fails too, or finds no listing while the save may still be on
 * its way, the save throws {@link AnswerLostError}, and a later one that finds
 * the listing there changes it.
 */
export function createFirstSave(
  authFetch: AuthFetch,
  orgId: string,
): (typed: Typed) => Promise<Listing> {
  let unsure: readonly Typed[] = [];
  const put = async (typed: Typed, listingId: string | null) => {
    const saved = await putListing(authFetch, orgId, { ...typed, listingId });
    unsure = [];
    return saved;
  };

  return async (typed) => {
    try {
      return await put(typed, null);
    } catch (err) {
      const isLost = mayBeStored(err);
      if (!isLost && !(unsure.length > 0 && refusedAs(err, "listing_exists"))) throw err;
      const cannotTell = () => {
        if (isLost) unsure = [...unsure, typed];
        return new AnswerLostError();
      };
      const { listing } = await fetchListing(authFetch, orgId).catch(() => {
        throw cannotTell();
      });
      if (listing === null) throw mayStillLand(err) ? cannotTell() : err;
      if (listing.awaitingConfirmation)
        throw new Error("listing_awaiting_confirmation", { cause: err });
      if (isLost && holds(listing, typed)) return listing;
      if (!unsure.some((one) => holds(listing, one)))
        throw new Error("listing_exists", { cause: err });
      unsure = [...unsure, typed];
      return put(typed, listing.id);
    }
  };
}
