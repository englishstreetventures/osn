import { apiUrl } from "./api";

/** Where a live listing's photo is read from: at most 800 pixels wide, or 1,600 for `full`. */
export const listingPhotoUrl = (photoId: string, size: "card" | "full" = "card"): string =>
  apiUrl(`/api/vendor/photos/${encodeURIComponent(photoId)}?size=${size}`);
