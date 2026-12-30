import { type Accessor, createSignal, onCleanup } from "solid-js";

import { apiUrl, type AuthFetch, isAuthExpired, redirectToLogin, weddingPath } from "./api";
import {
  freshOpenedListing,
  type ListingContact,
  type OpenedListing,
  readOpenedListing,
} from "./directory-store";
import { ensureOk, EnquiryApiError, listingNotFound } from "./enquiries-api";

/** One opened listing's read. */
export interface ListingRead {
  /** What it answered; `null` until it has. */
  opened: Accessor<OpenedListing | null>;
  failed: Accessor<boolean>;
  retry: () => void;
}

/**
 * Reads what a listing shows once it is opened: how to reach its vendor, its
 * photos and its packages, all in one answer. Asked as it is made, unless that
 * answer is held and fresh; an answer after its owner has gone lands nowhere.
 * `onGone` hears that the directory has no such listing any more, which is no
 * failure: there is nothing to try again.
 */
export function createListingRead(
  weddingId: string,
  listingId: string,
  authFetch: AuthFetch,
  onGone: () => void,
): ListingRead {
  const [opened, setOpened] = createSignal(freshOpenedListing(weddingId, listingId));
  const [failed, setFailed] = createSignal(false);
  let up = true;
  onCleanup(() => {
    up = false;
  });

  const ask = async (): Promise<OpenedListing> => {
    const res = await authFetch(
      apiUrl(weddingPath(weddingId, `/directory/${encodeURIComponent(listingId)}/contact`)),
    );
    await ensureOk(res);
    const { contact, photos, packages } = (await res.json()) as {
      contact: ListingContact;
    } & Pick<OpenedListing, "photos" | "packages">;
    return { ...contact, photos, packages };
  };
  const read = async () => {
    try {
      const answer = await readOpenedListing(weddingId, listingId, ask);
      if (up) setOpened(answer);
    } catch (err) {
      if (isAuthExpired(err) || (err instanceof EnquiryApiError && err.status === 401)) {
        return redirectToLogin();
      }
      if (listingNotFound(err)) return onGone();
      if (up) setFailed(true);
    }
  };
  if (freshOpenedListing(weddingId, listingId) === null) void read();

  return {
    opened,
    failed,
    retry: () => {
      setFailed(false);
      void read();
    },
  };
}
