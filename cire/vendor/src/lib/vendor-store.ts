import { apiUrl } from "./api";

type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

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
}

async function safeJson<T>(res: Response): Promise<(T & { error?: string }) | null> {
  try {
    return (await res.json()) as T & { error?: string };
  } catch {
    return null;
  }
}

async function ensureOk(res: Response): Promise<void> {
  if (res.ok) return;
  const body = await safeJson<{ error?: string }>(res);
  const msg =
    typeof body?.error === "string" && body.error.length > 0
      ? body.error
      : `Request failed: ${res.status}`;
  throw new Error(msg.length > 200 ? `${msg.slice(0, 200)}…` : msg);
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
  if (!body?.listing) throw new Error("Invalid response saving listing");
  return body.listing;
}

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
