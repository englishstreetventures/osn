import { type Accessor, createSignal } from "solid-js";

import {
  type AuthFetch,
  fetchListing,
  type ListingPhoto,
  needsAdmin,
  photoApi,
  refusedAs,
} from "./vendor-store";

/** The most photos a listing holds. */
export const MAX_PHOTOS = 12;

/** The longest description of a photo, in characters. */
export const MAX_PHOTO_ALT = 200;

const MAX_BYTES = 5 * 1024 * 1024;

/** What a vendor at the limit reads, under the picker or after choosing too many. */
export const PHOTOS_FULL = "You can have 12 photos. Remove one to add another.";

const MONTH_SPENT =
  "We can't take more photos this month. Everything else on your listing still saves.";
const CHANGED = "Someone else at your organisation changed the photos.";
const TOO_FAST = "Too many requests. Wait a minute, then try again.";
const NOT_AN_ADMIN = "Only an admin of this organisation can change the photos.";

/** What the vendor has to know: what was refused, or that a colleague changed the photos. */
export interface PhotoNotice {
  tone: "danger" | "warn";
  lines: readonly string[];
}

/** A listing's photos as they are on screen, and the four ways to change them. */
export interface ListingPhotos {
  /** In the order the vendor last chose, saved or on its way. */
  readonly photos: Accessor<readonly ListingPhoto[]>;
  /** How many chosen files are still to land. */
  readonly waiting: Accessor<number>;
  readonly notice: Accessor<PhotoNotice | null>;
  /** The photo being removed, or `null`. */
  readonly removing: Accessor<string | null>;
  readonly add: (files: readonly File[]) => Promise<void>;
  /** Put a photo in another place. False when that could not be saved, and it was put back. */
  readonly move: (from: number, to: number) => Promise<boolean>;
  /** A photo's description as its field shows it: what is typed, or else what is saved. */
  readonly words: (photo: ListingPhoto) => string;
  readonly type: (id: string, text: string) => void;
  /** Save what was typed for a photo. False when it could not be, and what is saved shows again. */
  readonly describe: (photo: ListingPhoto) => Promise<boolean>;
  readonly remove: (id: string) => Promise<boolean>;
  /** Where the photos stand as a save of the listing goes out, for {@link ListingPhotos.take}. */
  readonly mark: () => number;
  /** Take the photos a save answered with, unless one changed since that mark. */
  readonly take: (answer: readonly ListingPhoto[], mark: number) => void;
}

interface ListingPhotosOptions {
  authFetch: AuthFetch;
  orgId: string;
  listingId: string;
  photos: readonly ListingPhoto[];
  /** The API holds this listing no more. */
  onGone: () => void;
}

const quoted = (name: string) => `“${name}”`;

function notAdded(files: readonly File[]): string {
  const names = files.slice(0, 3).map(({ name }) => quoted(name));
  const more = files.length - names.length;
  const all = more > 0 ? [...names, `${more} more`] : names;
  const listed = all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0];
  return `${listed} ${files.length === 1 ? "wasn't" : "weren't"} added.`;
}

const stopWords = (err: unknown): string | null => {
  if (refusedAs(err, "photo_limit")) return PHOTOS_FULL;
  if (refusedAs(err, "photo_budget_spent")) return MONTH_SPENT;
  if (refusedAs(err, "Too many requests")) return TOO_FAST;
  if (needsAdmin(err)) return NOT_AN_ADMIN;
  return null;
};

const fileWords = (err: unknown, name: string): string => {
  if (refusedAs(err, "image_too_large"))
    return `${quoted(name)} is over 5 MB. Choose a smaller photo.`;
  if (refusedAs(err, "unsupported_image_type")) {
    return `${quoted(name)} isn't a JPEG, PNG or WebP photo.`;
  }
  return `We couldn't add ${quoted(name)} just now. Please try again shortly.`;
};

const inOrder = (photos: readonly ListingPhoto[], ids: readonly string[] | null) => {
  if (ids === null) return photos;
  const place = new Map(ids.map((id, at) => [id, at]));
  return photos.toSorted(
    (a, b) => (place.get(a.id) ?? ids.length) - (place.get(b.id) ?? ids.length),
  );
};

/**
 * One listing's photos. Every write waits for the one before it, and each
 * answers with all of the photos, so the last answer is what the API holds.
 * An order shows at once; the newest one waiting is the only one sent, and one
 * that fails gives way to the order the API holds.
 */
export function createListingPhotos(options: ListingPhotosOptions): ListingPhotos {
  const { authFetch, orgId, listingId } = options;
  const [saved, setSaved] = createSignal<readonly ListingPhoto[]>(options.photos);
  const [wanted, setWanted] = createSignal<readonly string[] | null>(null);
  const [waiting, setWaiting] = createSignal(0);
  const [notice, setNotice] = createSignal<PhotoNotice | null>(null);
  const [removing, setRemoving] = createSignal<string | null>(null);

  const [typed, setTyped] = createSignal<ReadonlyMap<string, string>>(new Map());

  let known: readonly ListingPhoto[] = options.photos;
  let order: readonly string[] | null = null;
  let changes = 0;
  let writing = 0;
  let last: Promise<unknown> = Promise.resolve();

  const photos = () => inOrder(saved(), wanted());
  const hold = (next: readonly ListingPhoto[]) => {
    known = next;
    changes++;
    setSaved(next);
  };
  const want = (ids: readonly string[] | null) => {
    order = ids;
    setWanted(ids);
  };
  let noticeOf: "files" | "change" = "change";
  const say = (tone: PhotoNotice["tone"], ...lines: string[]) => {
    noticeOf = "change";
    setNotice({ tone, lines });
  };

  function inTurn<T>(write: () => Promise<T>): Promise<T> {
    writing++;
    const done = last.then(write);
    last = done
      .catch(() => {})
      .then(() => {
        writing--;
      });
    return done;
  }

  async function readAgain() {
    want(null);
    try {
      const { listing } = await fetchListing(authFetch, orgId);
      if (listing?.id !== listingId) return options.onGone();
      hold(listing.photos ?? []);
      say("warn", `${CHANGED} Here they are now.`);
    } catch {
      say("danger", `${CHANGED} Reload the page to see them.`);
    }
  }

  async function change(
    write: () => Promise<readonly ListingPhoto[]>,
    failed: () => string | null,
  ): Promise<boolean> {
    try {
      hold(await write());
      if (noticeOf === "change") setNotice(null);
      return true;
    } catch (err) {
      const words = failed();
      const why = stopWords(err);
      if (refusedAs(err, "listing_not_found")) options.onGone();
      else if (refusedAs(err, "photos_changed") || refusedAs(err, "photo_not_found")) {
        await readAgain();
      } else if (words !== null) say("danger", ...(why === null ? [words] : [words, why]));
      return false;
    }
  }

  async function add(files: readonly File[]) {
    if (files.length === 0) return;
    const refused: string[] = [];
    const small = files.filter((file) => {
      if (file.size <= MAX_BYTES) return true;
      refused.push(fileWords(new Error("image_too_large"), file.name));
      return false;
    });
    const room = Math.max(0, MAX_PHOTOS - known.length - waiting());
    const sending = small.slice(0, room);
    let left = sending.length;
    let stopped: { words: string; files: File[] } | null =
      small.length > room ? { words: PHOTOS_FULL, files: small.slice(room) } : null;
    const tell = () => {
      noticeOf = "files";
      const lines = stopped ? [...refused, stopped.words, notAdded(stopped.files)] : refused;
      setNotice(lines.length > 0 ? { tone: "danger", lines: [...lines] } : null);
    };
    tell();
    setWaiting((now) => now + sending.length);

    let over = false;
    await Promise.all(
      sending.map((file) =>
        inTurn(async () => {
          left--;
          if (over) return;
          try {
            hold(await photoApi.add(authFetch, orgId, file));
          } catch (err) {
            const words = stopWords(err);
            if (refusedAs(err, "listing_not_found")) {
              over = true;
              options.onGone();
            } else if (words === null) refused.push(fileWords(err, file.name));
            else {
              over = true;
              stopped = {
                words,
                files: [...sending.slice(sending.length - left - 1), ...small.slice(room)],
              };
            }
            tell();
          }
          setWaiting((now) => now - (over ? left + 1 : 1));
        }),
      ),
    );
  }

  let orderWaits = false;
  let sent: Promise<boolean> = Promise.resolve(true);
  function move(from: number, to: number) {
    const ids = inOrder(known, order).map(({ id }) => id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    want(ids);
    if (orderWaits) return sent;
    orderWaits = true;
    sent = inTurn(async () => {
      orderWaits = false;
      const sending = order;
      if (sending === null) return true;
      const now = inOrder(known, sending).map(({ id }) => id);
      const ok = await change(
        () => photoApi.order(authFetch, orgId, now),
        () => (order === sending ? "Couldn't save the new order. It has been put back." : null),
      );
      if (order === sending) want(null);
      return ok;
    });
    return sent;
  }

  return {
    photos,
    waiting,
    notice,
    removing,
    add,
    move,
    words: ({ id, altText }) => typed().get(id) ?? altText,
    type: (id, text) => setTyped((now) => new Map(now).set(id, text)),
    describe: async ({ id, altText }) => {
      const text = typed().get(id);
      const letGo = () =>
        setTyped((now) => {
          if (now.get(id) !== text) return now;
          const next = new Map(now);
          next.delete(id);
          return next;
        });
      if (text === undefined || text.trim() === altText) {
        letGo();
        return true;
      }
      const ok = await inTurn(() =>
        change(
          () => photoApi.describe(authFetch, orgId, id, text.trim()),
          () => {
            letGo();
            return "Couldn't save that description. It has been put back.";
          },
        ),
      );
      if (ok) letGo();
      return ok;
    },
    remove: async (id) => {
      setRemoving(id);
      const place = photos().findIndex((photo) => photo.id === id) + 1;
      const ok = await inTurn(() =>
        change(
          () => photoApi.remove(authFetch, orgId, id),
          () => `Couldn't remove photo ${place}. It is still on your listing.`,
        ),
      );
      setRemoving(null);
      return ok;
    },
    mark: () => (writing === 0 ? changes : -1),
    take: (answer, mark) => {
      if (writing === 0 && mark === changes) hold(answer);
    },
  };
}
