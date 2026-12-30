import type { PackagePrice } from "@cire/places";
import { isAuthExpired } from "@shared/rp-auth";

import { apiUrl } from "./api";

/** `useAuth().authFetch`: a request with the session on it. */
export type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface OrgSummary {
  id: string;
  handle: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

/** One photo of a listing. The first is its cover. */
export interface ListingPhoto {
  id: string;
  /** Empty when the vendor has not described it. */
  altText: string;
}

/** A package as a save sends it. */
export interface ListingPackage {
  name: string;
  description: string | null;
  price: PackagePrice | null;
}

export interface Listing {
  id: string;
  ownerOrgId: string | null;
  name: string;
  description: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  instagram: string | null;
  locationText: string | null;
  priceBand: string | null;
  priceMinMinor: number | null;
  priceMaxMinor: number | null;
  listed: string;
  /**
   * The listing is a claim waiting for an operator: not live, not editable,
   * and couples' enquiry threads do not reach the vendor yet. Optional because the portal can
   * deploy before the API that sends it; absent reads as false.
   */
  awaitingConfirmation?: boolean;
  categories: string[];
  /** In order. Absent from an API that knows no photos: the portal can deploy first. */
  photos?: ListingPhoto[];
  /** In order. Absent from an API that knows no packages. */
  packages?: ListingPackage[];
  createdAt: number;
  updatedAt: number;
}

export interface ClaimPreview {
  directoryVendorId: string;
  name: string;
}

export interface ListingInput {
  name: string;
  categories: string[];
  description?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  instagram?: string | null;
  locationText?: string | null;
  priceBand?: string | null;
  priceMinMinor?: number | null;
  priceMaxMinor?: number | null;
  /** All of them, in order. Left out, the API leaves the saved ones alone. */
  packages?: ListingPackage[];
  /** The listing this save is for, or `null` to make a new one. */
  listingId?: string | null;
}

async function safeJson<T>(res: Response): Promise<(T & { error?: string }) | null> {
  try {
    return (await res.json()) as T & { error?: string };
  } catch {
    return null;
  }
}

class RefusedError extends Error {
  readonly status: number;
  readonly isTheApis: boolean;
  constructor(message: string, status: number, isTheApis: boolean) {
    super(message);
    this.name = "RefusedError";
    this.status = status;
    this.isTheApis = isTheApis;
  }
}

class UnreadableAnswerError extends Error {}

/**
 * Whether a write that threw this may have been stored all the same: no answer
 * came, or none that could be read, or the API answered with a fault.
 */
export const mayBeStored = (err: unknown): boolean =>
  !isAuthExpired(err) && !(err instanceof RefusedError && err.status < 500);

/**
 * Whether the API may still be at work on a write that threw this: no answer of
 * its own came, not even a fault. A read that finds the change proves that it
 * was stored, and one that does not find it proves nothing.
 */
export const mayStillLand = (err: unknown): boolean =>
  mayBeStored(err) &&
  !(err instanceof UnreadableAnswerError) &&
  !(err instanceof RefusedError && err.isTheApis);

/**
 * A write's answer was lost, and no read has shown whether it was stored: none
 * could be made, or the write may still be on its way.
 */
export class AnswerLostError extends Error {
  constructor() {
    super("answer_lost");
    this.name = "AnswerLostError";
  }
}

async function ensureOk(res: Response): Promise<void> {
  if (res.ok) return;
  const body = await safeJson<{ error?: string }>(res);
  const isTheApis = typeof body?.error === "string" && body.error.length > 0;
  const msg = isTheApis ? body.error! : `Request failed: ${res.status}`;
  throw new RefusedError(msg.length > 200 ? `${msg.slice(0, 200)}…` : msg, res.status, isTheApis);
}

export async function listMyOrgs(authFetch: AuthFetch): Promise<OrgSummary[]> {
  const res = await authFetch(apiUrl("/api/vendor/orgs"));
  await ensureOk(res);
  const body = await safeJson<{ organisations: OrgSummary[] }>(res);
  return body?.organisations ?? [];
}

/** Whether the API refused a save or a claim because the reader is a member and not an admin. */
export const needsAdmin = (err: unknown): boolean =>
  err instanceof Error && err.message === "forbidden";

/** Whether the API said that a claim's link is spent, expired or unknown, so it will never work. */
export const claimIsDead = (err: unknown): boolean =>
  err instanceof Error && err.message === "claim_invalid";

/** Whether the API refused with this code. */
export const refusedAs = (err: unknown, code: string): boolean =>
  err instanceof Error && err.message === code;

/** Whether the API refused a write because a claim on the listing waits to be confirmed. */
export const claimIsWaiting = (err: unknown): boolean =>
  refusedAs(err, "listing_awaiting_confirmation");

/** An organisation's listing, if it has one, and whether the reader may change it. */
export interface OrgListing {
  listing: Listing | null;
  /** Only an admin of the organisation may. */
  canEdit: boolean;
}

export async function fetchListing(authFetch: AuthFetch, orgId: string): Promise<OrgListing> {
  const res = await authFetch(apiUrl(`/api/vendor/orgs/${encodeURIComponent(orgId)}/listing`));
  await ensureOk(res);
  const body = await safeJson<Partial<OrgListing>>(res);
  return { listing: body?.listing ?? null, canEdit: body?.canEdit === true };
}

export async function putListing(
  authFetch: AuthFetch,
  orgId: string,
  input: ListingInput,
): Promise<Listing> {
  const res = await authFetch(apiUrl(`/api/vendor/orgs/${encodeURIComponent(orgId)}/listing`), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  await ensureOk(res);
  const body = await safeJson<{ listing: Listing }>(res);
  if (!body?.listing) throw new UnreadableAnswerError("Invalid response saving listing");
  return body.listing;
}

const listingPath = (orgId: string, rest: string) =>
  apiUrl(`/api/vendor/orgs/${encodeURIComponent(orgId)}/listing/${rest}`);

/** Delete an organisation's listing: its photos, packages, calendar and details. */
export async function deleteListing(
  authFetch: AuthFetch,
  orgId: string,
  listingId: string,
): Promise<void> {
  const res = await authFetch(listingPath(orgId, encodeURIComponent(listingId)), {
    method: "DELETE",
  });
  await ensureOk(res);
}

/** Where a live listing's photo is read from, at the size of a card. */
export const photoUrl = (photoId: string): string =>
  apiUrl(`/api/vendor/photos/${encodeURIComponent(photoId)}?size=card`);

async function photosOf(res: Response): Promise<ListingPhoto[]> {
  await ensureOk(res);
  const body = await safeJson<{ photos: ListingPhoto[] }>(res);
  if (!Array.isArray(body?.photos))
    throw new UnreadableAnswerError("Invalid response changing photos");
  return body.photos;
}

const sendJson = (
  method: string,
  body: { photoIds: string[] } | { altText: string },
): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** The four ways to change a listing's photos. Each answers with all of them, as they now are. */
export const photoApi = {
  add: async (authFetch: AuthFetch, orgId: string, file: File) =>
    photosOf(
      await authFetch(listingPath(orgId, "photos"), {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      }),
    ),
  order: async (authFetch: AuthFetch, orgId: string, photoIds: string[]) =>
    photosOf(await authFetch(listingPath(orgId, "photos"), sendJson("PUT", { photoIds }))),
  describe: async (authFetch: AuthFetch, orgId: string, photoId: string, altText: string) =>
    photosOf(
      await authFetch(
        listingPath(orgId, `photos/${encodeURIComponent(photoId)}`),
        sendJson("PATCH", { altText }),
      ),
    ),
  remove: async (authFetch: AuthFetch, orgId: string, photoId: string) =>
    photosOf(
      await authFetch(listingPath(orgId, `photos/${encodeURIComponent(photoId)}`), {
        method: "DELETE",
      }),
    ),
};

/**
 * The listing an invite's link names, or `null` once the API says that it knows
 * no such claim. Any other failure throws: the link may still work.
 */
export async function fetchClaimPreview(token: string): Promise<ClaimPreview | null> {
  const res = await fetch(apiUrl(`/api/vendor/claims/${encodeURIComponent(token)}`));
  if (res.status === 404) {
    const refusal = await safeJson(res.clone());
    if (refusal?.error === "claim_not_found") return null;
  }
  await ensureOk(res);
  const body = await safeJson<{ listing: ClaimPreview }>(res);
  if (!body?.listing) throw new Error("Invalid response reading claim");
  return body.listing;
}

/**
 * The org picked for a claim already owns a directory listing; an org owns at
 * most one. The claim token is still live, so another org can take it.
 */
export class OrgHasListingError extends Error {
  constructor() {
    super("org_has_listing");
    this.name = "OrgHasListingError";
  }
}

/**
 * A claim went out and no answer to it could be read: the connection dropped,
 * or a yes was cut short. The API stores a claim before it answers, so this one
 * may be waiting for an operator already.
 */
export class ClaimAnswerLostError extends Error {
  constructor() {
    super("claim_answer_lost");
    this.name = "ClaimAnswerLostError";
  }
}

export async function consumeClaim(
  authFetch: AuthFetch,
  token: string,
  orgId: string,
): Promise<Listing> {
  let res: Response;
  try {
    res = await authFetch(apiUrl(`/api/vendor/claims/${encodeURIComponent(token)}/consume`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId }),
    });
  } catch (err) {
    throw err instanceof TypeError ? new ClaimAnswerLostError() : err;
  }
  if (res.status === 409) {
    const body = await safeJson<{ error?: string }>(res.clone());
    if (body?.error === "org_has_listing") throw new OrgHasListingError();
  }
  await ensureOk(res);
  const body = await safeJson<{ listing: Listing }>(res);
  if (!body?.listing) throw new ClaimAnswerLostError();
  return body.listing;
}

const CLAIMED_LISTING_KEY = "cire.vendor.claimed-listing";

interface ClaimedListingSeed {
  orgId: string;
  listing: Listing;
}

let heldSeed: ClaimedListingSeed | undefined;

interface SeedCandidate {
  orgId?: unknown;
  listing?: unknown;
}

function isSeedCandidate(value: unknown): value is SeedCandidate {
  return typeof value === "object" && value !== null;
}

interface ListingCandidate {
  id?: unknown;
  name?: unknown;
  listed?: unknown;
  categories?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

function isListingCandidate(value: unknown): value is ListingCandidate {
  return typeof value === "object" && value !== null;
}

function isValidListing(value: unknown): value is Listing {
  if (!isListingCandidate(value)) return false;
  const { id, name, listed, categories, createdAt, updatedAt } = value;
  return (
    typeof id === "string" &&
    typeof name === "string" &&
    typeof listed === "string" &&
    Array.isArray(categories) &&
    categories.every((entry) => typeof entry === "string") &&
    typeof createdAt === "number" &&
    typeof updatedAt === "number"
  );
}

/**
 * Stash the listing `consumeClaim` just returned, keyed to the org it
 * belongs to, so the editor can seed from it instead of re-fetching.
 * Best-effort: sessionStorage can throw (private mode, blocked site data);
 * a failure here just means the editor falls back to its normal fetch.
 */
export function seedClaimedListing(orgId: string, listing: Listing): void {
  try {
    sessionStorage.setItem(CLAIMED_LISTING_KEY, JSON.stringify({ orgId, listing }));
  } catch {}
}

/**
 * Move the seed a just-completed claim left in sessionStorage into page
 * memory, removing the storage key. Call once as the dashboard page loads.
 * Whatever was held before is dropped first, so afterwards the held seed is
 * exactly what storage held: nothing when the key is absent, the JSON is
 * unparseable, the shape is wrong, or sessionStorage throws.
 */
export function drainClaimedListing(): void {
  heldSeed = undefined;
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(CLAIMED_LISTING_KEY);
    if (raw === null) return;
    sessionStorage.removeItem(CLAIMED_LISTING_KEY);
  } catch {
    return;
  }
  let seed: unknown;
  try {
    seed = JSON.parse(raw);
  } catch {
    return;
  }
  if (!isSeedCandidate(seed)) return;
  const { orgId, listing } = seed;
  if (typeof orgId !== "string" || !isValidListing(listing)) return;
  heldSeed = { orgId, listing };
}

/**
 * Take the listing seeded by a just-completed claim, if any, for `orgId`.
 * Reads page memory only, never sessionStorage, so it sees a seed only after
 * {@link drainClaimedListing} has run. The held seed is dropped on every call,
 * matched or not, so it cannot wait for the org it names to be opened later.
 * Returns `undefined` when nothing is held or the org differs, so the caller
 * always has a clean fall-through to fetchListing. Only an admin can claim, so
 * whoever holds a seed may edit it.
 */
export function takeSeededListing(orgId: string): OrgListing | undefined {
  const seed = heldSeed;
  heldSeed = undefined;
  if (seed === undefined || seed.orgId !== orgId) return undefined;
  return { listing: seed.listing, canEdit: true };
}
