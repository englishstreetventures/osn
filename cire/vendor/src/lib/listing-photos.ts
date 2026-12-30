import { hasHiddenCharacter } from "@cire/dietary";
import { type Accessor, createSignal } from "solid-js";

import {
  AnswerLostError,
  type AuthFetch,
  claimIsWaiting,
  deleteListing,
  fetchListing,
  type ListingPhoto,
  mayBeStored,
  mayStillLand,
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
const CHANGED_BY_ANYONE = "The photos had changed.";
const NOT_STORABLE =
  "That description has characters we can't store, so it has been put back. Please type it again.";
const TOO_FAST = "Too many requests. Wait a minute, then try again.";
const NOT_AN_ADMIN = "Only an admin of this organisation can change the photos.";
const CLAIM_WAITS = "You can't change the photos until we confirm your claim on this listing.";
const GONE_WHILE_AWAY = "Someone at your organisation deleted this listing while you were away.";

/**
 * How a listing ended: deleted here, by a colleague before a delete here, or
 * by a colleague and found gone by any other request.
 */
export type ListingEnd = "deleted" | "deletedFirst" | "gone";

/**
 * A listing's photos as they are on screen, the four ways to change them, and
 * the listing's end. Once it has ended, nothing still queued is sent.
 */
export interface ListingPhotos {
  readonly listingId: string;
  /** In the order the vendor last chose, saved or on its way. */
  readonly photos: Accessor<readonly ListingPhoto[]>;
  /** How many chosen files are still to land. */
  readonly waiting: Accessor<number>;
  /**
   * What could not be done, a line each. The files refused come first, and
   * stay until the vendor picks again with none on its way. A change that
   * failed stays until the vendor starts another, or that same change is saved
   * after all.
   */
  readonly problems: Accessor<readonly string[]>;
  /** That a colleague changed the photos, until the vendor starts a change. */
  readonly news: Accessor<string | null>;
  /** The photo being removed, or `null`. */
  readonly removing: Accessor<string | null>;
  /** How many of the files were added. */
  readonly add: (files: readonly File[]) => Promise<number>;
  /** Put a photo in another place. False when that could not be saved, and it was put back. */
  readonly move: (from: number, to: number) => Promise<boolean>;
  /** A photo's description as its field shows it: what is typed, or else what is saved. */
  readonly words: (photo: ListingPhoto) => string;
  readonly type: (id: string, text: string) => void;
  /**
   * Save what was typed for a photo. False when it could not be, and what is
   * saved shows again; or when nobody can tell, and what was typed stays. Words
   * that are saved already are not sent, unless what is saved is in doubt.
   */
  readonly describe: (photo: ListingPhoto) => Promise<boolean>;
  readonly remove: (id: string) => Promise<boolean>;
  /** Where the photos stand as a request that answers with them goes out, for {@link ListingPhotos.take}. */
  readonly mark: () => number;
  /** Take the photos a request answered with, unless one changed since that mark. */
  readonly take: (answer: readonly ListingPhoto[], mark: number) => void;
  /**
   * Delete the listing. What is queued waits for the answer, and goes out only
   * if the listing is still there. False when a colleague had deleted it.
   */
  readonly deleteListing: () => Promise<boolean>;
  /** Whether the vendor's own delete is on its way or done, so nobody else is to blame. */
  readonly deletedHere: () => boolean;
  /** A request found the listing gone. While a delete here is on its way, its answer decides. */
  readonly foundGone: () => void;
  readonly hasEnded: () => boolean;
  /** Who is on screen to be told of the listing, in place of whoever was before, or `null`. */
  readonly tell: (screen: ListingScreen | null) => void;
  /** That a colleague's delete ended the listing with nobody on screen, and which files it cost. Said once. */
  readonly takeUnsaid: () => string | null;
  /** The last write, when one may have reached a listing made after this one ended, or `null`. */
  readonly stray: () => Promise<boolean> | null;
}

/** The page a listing is open on. */
export interface ListingScreen {
  ended: (how: ListingEnd) => void;
  /** The listing's claim waits for confirmation, so what the page shows is old. */
  claimWaits: () => void;
}

interface ListingPhotosOptions {
  authFetch: AuthFetch;
  orgId: string;
  listingId: string;
  photos: readonly ListingPhoto[];
  /** What to say of a colleague from the start, as {@link ListingPhotos.news} does. */
  news: string | null;
  /** The photos of the listing this one took the place of. */
  before: ListingPhotos | undefined;
}

const quoted = (name: string) => `“${name}”`;

function namesOf(files: readonly File[]): string {
  const names = files.slice(0, 3).map(({ name }) => quoted(name));
  const more = files.length - names.length;
  const all = more > 0 ? [...names, `${more} more`] : names;
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0]!;
}

const notAdded = (files: readonly File[]) =>
  `${namesOf(files)} ${files.length === 1 ? "wasn't" : "weren't"} added.`;

const cannotTell = (what: string) => `We can't tell whether ${what}. Reload the page to see.`;

const stopWords = (err: unknown): string | null => {
  if (refusedAs(err, "photo_limit")) return PHOTOS_FULL;
  if (refusedAs(err, "photo_budget_spent")) return MONTH_SPENT;
  if (refusedAs(err, "Too many requests")) return TOO_FAST;
  if (needsAdmin(err)) return NOT_AN_ADMIN;
  if (claimIsWaiting(err)) return CLAIM_WAITS;
  return null;
};

const unsendable = ({ name, size }: File): string | null => {
  if (size === 0) return `${quoted(name)} is empty. Choose another photo.`;
  return size > MAX_BYTES ? `${quoted(name)} is over 5 MB. Choose a smaller photo.` : null;
};

const fileWords = (err: unknown, name: string): string => {
  if (refusedAs(err, "image_too_large")) {
    return `${quoted(name)} is too large. Choose a smaller photo.`;
  }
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

const idsOf = (photos: readonly ListingPhoto[]) => photos.map(({ id }) => id);
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, at) => id === b[at]);

interface Change {
  what: string;
  send: () => Promise<readonly ListingPhoto[]>;
  landed: () => boolean | null;
  failed: () => string | null;
  unsure: () => string | null;
}

/**
 * One listing's photos. Every write waits for the one before it, and each
 * answers with all of the photos, so the last answer is what the API holds.
 * An order shows at once; the newest one waiting is the only one sent, and one
 * that fails gives way to the order the API holds.
 *
 * A write whose answer is lost may have been stored, so the photos are read
 * before anything is said of it, and finding the change decides. Not finding it
 * does too, after a fault: the API has finished. When no answer came the write
 * may still be on its way, and then, as when the photos cannot be read, the
 * words say that nobody can tell, and a change found later is put down to
 * nobody.
 *
 * An upload names the organisation, not the listing, so one on its way as this
 * listing ended may land on the next: the photos that take this one's place
 * wait for it and read again.
 */
export function createListingPhotos(options: ListingPhotosOptions): ListingPhotos {
  const { authFetch, orgId, listingId } = options;
  const [saved, setSaved] = createSignal<readonly ListingPhoto[]>(options.photos);
  const [wanted, setWanted] = createSignal<readonly string[] | null>(null);
  const [waiting, setWaiting] = createSignal<readonly File[]>([]);
  const [refusals, setRefusals] = createSignal<readonly string[]>([]);
  const [failures, setFailures] = createSignal<ReadonlyMap<string, readonly string[]>>(new Map());
  const [news, setNews] = createSignal(options.news);
  const [removing, setRemoving] = createSignal<string | null>(null);
  const [typed, setTyped] = createSignal<ReadonlyMap<string, string>>(new Map());

  let known: readonly ListingPhoto[] = options.photos;
  let order: readonly string[] | null = null;
  let changes = 0;
  let writing = 0;
  let last = Promise.resolve(true);
  let pending: readonly File[] = [];
  let screen: ListingScreen | null = null;
  let ended: ListingEnd | null = null;
  let unsaid = false;
  let strayed = false;
  let deletion: Promise<boolean> | null = null;
  let goneMeanwhile = false;
  let deleteUnsure = false;
  let isUnsure = false;
  let unsureUploads = 0;
  let deleteOnItsWay = false;
  let isOnItsWay = false;
  let uploadsOnTheirWay = 0;

  const photos = () => inOrder(saved(), wanted());
  const hold = (next: readonly ListingPhoto[]) => {
    known = next;
    isUnsure = false;
    unsureUploads = 0;
    changes++;
    setSaved(next);
  };
  const want = (ids: readonly string[] | null) => {
    order = ids;
    setWanted(ids);
  };

  const wait = (files: readonly File[]) => {
    pending = files;
    setWaiting(files);
  };

  const end = (how: ListingEnd) => {
    if (ended !== null) return;
    ended = how;
    if (screen !== null) screen.ended(how);
    else unsaid = how !== "deleted";
  };
  const mayBeOurs = () => deleteUnsure || deleteOnItsWay;
  const foundGone = () => {
    if (deletion === null) end(mayBeOurs() ? "deleted" : "gone");
    else goneMeanwhile = true;
  };

  async function isGone() {
    try {
      return (await fetchListing(authFetch, orgId)).listing?.id !== listingId;
    } catch {
      return goneMeanwhile ? true : null;
    }
  }

  async function deleteHere() {
    let how: ListingEnd | null = null;
    try {
      await deleteListing(authFetch, orgId, listingId);
      how = "deleted";
      return true;
    } catch (err) {
      if (refusedAs(err, "listing_not_found")) {
        how = mayBeOurs() ? "deleted" : "deletedFirst";
        return mayBeOurs();
      }
      if (mayBeStored(err)) {
        const gone = await isGone();
        if (gone) {
          how = "deleted";
          return true;
        }
        deleteUnsure = gone === null;
        deleteOnItsWay ||= mayStillLand(err);
        if (gone === null || mayStillLand(err)) throw new AnswerLostError();
      }
      if (goneMeanwhile) how = mayBeOurs() ? "deleted" : "gone";
      throw err;
    } finally {
      deletion = null;
      if (how !== null) end(how);
    }
  }

  const failed = (what: string, lines: readonly string[] | null) =>
    setFailures((now) => {
      const next = new Map(now);
      next.delete(what);
      return lines === null ? next : next.set(what, lines);
    });
  const startChange = () => {
    setFailures(new Map());
    setNews(null);
  };

  function inTurn(write: () => Promise<boolean>): Promise<boolean> {
    writing++;
    const done = last.then(async () => {
      await deletion?.catch(() => {});
      return ended === null && (await write());
    });
    last = done
      .catch(() => false)
      .then((ok) => {
        writing--;
        return ok;
      });
    return done;
  }

  async function read() {
    const { listing } = await fetchListing(authFetch, orgId);
    if (listing?.id !== listingId) {
      foundGone();
      return false;
    }
    hold(listing.photos ?? []);
    return true;
  }

  const isInDoubt = () => isUnsure || isOnItsWay;
  const changedWords = () => (isInDoubt() ? CHANGED_BY_ANYONE : CHANGED);
  async function readAgain() {
    const changed = changedWords();
    try {
      if (!(await read())) return;
      failed("read", null);
      setNews(`${changed} Here they are now.`);
    } catch {
      failed("read", [`${changed} Reload the page to see them.`]);
    }
  }

  const stray = options.before?.stray() ?? null;
  if (stray !== null) void inTurn(() => stray.then(read)).catch(() => {});

  async function settle(
    { what, landed, failed: whyNot, unsure }: Change,
    err: unknown,
  ): Promise<boolean> {
    const changed = changedWords();
    const tell = (words: string | null) => {
      if (words !== null) failed(what, [words]);
    };
    try {
      if (!(await read())) return false;
    } catch {
      isUnsure = true;
      isOnItsWay ||= mayStillLand(err);
      tell(unsure());
      return false;
    }
    const isThere = landed();
    if (isThere === true) {
      failed(what, null);
      return true;
    }
    isOnItsWay ||= mayStillLand(err);
    if (isThere === false) tell(mayStillLand(err) ? unsure() : whyNot());
    else {
      want(null);
      setNews(`${changed} Here they are now.`);
    }
    return false;
  }

  async function change(one: Change): Promise<boolean> {
    const { what } = one;
    try {
      hold(await one.send());
      failed(what, null);
      return true;
    } catch (err) {
      if (mayBeStored(err)) return settle(one, err);
      const words = one.failed();
      const why = stopWords(err);
      if (refusedAs(err, "listing_not_found")) foundGone();
      else if (refusedAs(err, "photos_changed") || refusedAs(err, "photo_not_found")) {
        want(null);
        await readAgain();
      } else if (words !== null) failed(what, why === null ? [words] : [words, why]);
      if (claimIsWaiting(err)) screen?.claimWaits();
      return false;
    }
  }

  let refused: string[] = [];
  let stops = new Map<string, readonly File[]>();
  let doubtful: readonly File[] = [];
  const tellRefused = () =>
    setRefusals([
      ...refused,
      ...[...stops].flatMap(([words, files]) => [words, notAdded(files)]),
      ...(doubtful.length === 0
        ? []
        : [cannotTell(`${namesOf(doubtful)} ${doubtful.length === 1 ? "was" : "were"} added`)]),
    ]);
  const stop = (words: string, files: readonly File[]) =>
    stops.set(words, [...(stops.get(words) ?? []), ...files]);

  async function hasArrived(err: unknown): Promise<boolean | null | undefined> {
    const before = new Set(idsOf(known));
    const others = unsureUploads + uploadsOnTheirWay;
    const keepInMind = () => {
      if (!mayStillLand(err)) return false;
      isOnItsWay = true;
      uploadsOnTheirWay++;
      return true;
    };
    try {
      if (!(await read())) return undefined;
    } catch {
      isUnsure = true;
      if (!keepInMind()) unsureUploads++;
      return null;
    }
    const arrived = known.filter(({ id }) => !before.has(id)).length;
    if (arrived > others) return true;
    return keepInMind() || arrived > 0 ? null : false;
  }

  async function add(files: readonly File[]) {
    if (files.length === 0) return 0;
    startChange();
    if (pending.length === 0) {
      refused = [];
      stops = new Map();
      doubtful = [];
    }
    const sendable = files.filter((file) => {
      const words = unsendable(file);
      if (words !== null) refused.push(words);
      return words === null;
    });
    const room = Math.max(0, MAX_PHOTOS - known.length - pending.length);
    const sending = sendable.slice(0, room);
    if (sendable.length > room) stop(PHOTOS_FULL, sendable.slice(room));
    tellRefused();
    wait([...pending, ...sending]);

    let landed = 0;
    await Promise.all(
      sending.map((file) =>
        inTurn(async () => {
          if (!pending.includes(file)) return false;
          let done: readonly File[] = [file];
          try {
            hold(await photoApi.add(authFetch, orgId, file));
            landed++;
          } catch (err) {
            if (refusedAs(err, "listing_not_found")) {
              foundGone();
              return false;
            }
            const words = stopWords(err);
            if (mayBeStored(err)) {
              const isThere = await hasArrived(err);
              if (isThere === undefined) return false;
              if (isThere === true) landed++;
              else if (isThere === false) refused.push(fileWords(err, file.name));
              else doubtful = [...doubtful, file];
            } else if (words === null) refused.push(fileWords(err, file.name));
            else {
              done = claimIsWaiting(err) ? pending : pending.filter((one) => sending.includes(one));
              stop(words, done);
            }
            if (words === PHOTOS_FULL && known.length < MAX_PHOTOS) await readAgain();
            tellRefused();
            if (claimIsWaiting(err)) screen?.claimWaits();
          }
          strayed ||= ended !== null;
          wait(pending.filter((one) => !done.includes(one)));
          return true;
        }),
      ),
    );
    return landed;
  }

  let orderWaits = false;
  let sent: Promise<boolean> = Promise.resolve(true);
  function move(from: number, to: number) {
    startChange();
    const ids = idsOf(inOrder(known, order));
    ids.splice(to, 0, ...ids.splice(from, 1));
    want(ids);
    if (orderWaits) return sent;
    orderWaits = true;
    sent = inTurn(async () => {
      orderWaits = false;
      const sending = order;
      if (sending === null) return false;
      const now = idsOf(inOrder(known, sending));
      const unlessNewer = (words: string) => {
        if (order !== sending) return null;
        want(null);
        return words;
      };
      const ok = await change({
        what: "order",
        send: () => photoApi.order(authFetch, orgId, now),
        landed: () => {
          const there = idsOf(known);
          if (sameIds(there, now)) return true;
          return sameIds(there.toSorted(), now.toSorted()) ? false : null;
        },
        failed: () => unlessNewer("Couldn't save the new order. It has been put back."),
        unsure: () => unlessNewer(cannotTell("the new order was saved")),
      });
      if (order === sending) want(null);
      return ok;
    });
    return sent;
  }

  const describing = new Map<string, { text: string; done: Promise<boolean> }>();
  async function describe({ id, altText }: ListingPhoto) {
    const text = typed().get(id);
    const letGo = () =>
      setTyped((now) => {
        if (now.get(id) !== text) return now;
        const next = new Map(now);
        next.delete(id);
        return next;
      });
    if (text === undefined) return true;
    const words = text.trim();
    const out = describing.get(id);
    if (out?.text === words) return out.done;
    if (out === undefined && words === altText && !isInDoubt()) {
      letGo();
      return true;
    }
    startChange();
    if (hasHiddenCharacter(words)) {
      failed(`unstorable:${id}`, [NOT_STORABLE]);
      letGo();
      return false;
    }
    let keepsTyped = false;
    const done = inTurn(() =>
      change({
        what: `describe:${id}`,
        send: () => photoApi.describe(authFetch, orgId, id, words),
        landed: () => {
          const now = known.find((photo) => photo.id === id);
          return now === undefined ? null : now.altText === words;
        },
        failed: () => {
          letGo();
          return "Couldn't save that description. It has been put back.";
        },
        unsure: () => {
          keepsTyped = true;
          return cannotTell("that description was saved");
        },
      }),
    );
    const sending = { text: words, done };
    describing.set(id, sending);
    const ok = await done;
    if (describing.get(id) === sending) describing.delete(id);
    if (!keepsTyped) letGo();
    return ok;
  }

  async function remove(id: string) {
    startChange();
    setRemoving(id);
    const place = photos().findIndex((photo) => photo.id === id) + 1;
    const ok = await inTurn(() =>
      change({
        what: `remove:${id}`,
        send: () => photoApi.remove(authFetch, orgId, id),
        landed: () => !idsOf(known).includes(id),
        failed: () => `Couldn't remove photo ${place}. It is still on your listing.`,
        unsure: () => cannotTell(`photo ${place} was removed`),
      }),
    );
    setRemoving(null);
    if (ok && stops.delete(PHOTOS_FULL)) tellRefused();
    return ok;
  }

  return {
    listingId,
    photos,
    waiting: () => waiting().length,
    problems: () => [...new Set([...refusals(), ...[...failures().values()].flat()])],
    news,
    removing,
    add,
    move,
    words: ({ id, altText }) => typed().get(id) ?? altText,
    type: (id, text) => setTyped((now) => new Map(now).set(id, text)),
    describe,
    remove,
    mark: () => (writing === 0 ? changes : -1),
    take: (answer, mark) => {
      if (writing === 0 && mark === changes) hold(answer);
    },
    deleteListing: () => (deletion ??= deleteHere()),
    deletedHere: () => deletion !== null || ended === "deleted",
    foundGone,
    hasEnded: () => ended !== null,
    tell: (to) => {
      screen = to;
    },
    takeUnsaid: () => {
      if (!unsaid) return null;
      unsaid = false;
      return pending.length > 0 ? `${GONE_WHILE_AWAY} ${notAdded(pending)}` : GONE_WHILE_AWAY;
    },
    stray: () => (writing > 0 || strayed ? last : null),
  };
}
