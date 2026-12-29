import { apiUrl } from "./api";

/** Where a live listing's photo is read from, at the size of a card. */
export const listingPhotoUrl = (photoId: string): string =>
  apiUrl(`/api/vendor/photos/${encodeURIComponent(photoId)}?size=card`);
