import type { Listing } from "../../src/lib/vendor-store";
import { LISTING } from "./dashboard";

interface Photo {
  id: string;
  altText: string;
}

interface Package {
  name: string;
  description: string | null;
  price: { amountMinor: number; currency: string; kind: string } | null;
}

export type StoredListing = Omit<Listing, "photos" | "packages"> & {
  photos: Photo[];
  packages: (Package & { id: string })[];
};

interface Refusal {
  on: "PUT /listing" | "DELETE /listing" | "POST /photos" | "PUT /photos" | "PATCH /photos";
  status: number;
  error: string;
}

const MAX_PHOTOS = 12;
const MAX_BYTES = 5 * 1024 * 1024;

const START = {
  listing: () => null as StoredListing | null,
  refusals: () => [] as Refusal[],
  sent: () => [] as { route: string; body: unknown }[],
};

/**
 * cire-api's listing routes for one organisation, held in memory with the
 * refusals a colleague's work brings about. `older` answers as an API from
 * before photos and packages: it leaves both out of every answer.
 */
export const api = {
  listing: START.listing(),
  canEdit: true,
  older: false,
  /** The next answers to give in place of doing what was asked, each once. */
  refusals: START.refusals(),
  sent: START.sent(),
  /** Uploads under way, and the most there have been at once. */
  uploading: 0,
  uploadsAtOnce: 0,
  /** Held open, an upload waits on it. */
  hold: null as Promise<void> | null,
};

let made = 0;

export function resetApi(): void {
  api.listing = START.listing();
  api.canEdit = true;
  api.older = false;
  api.refusals = START.refusals();
  api.sent = START.sent();
  api.uploading = 0;
  api.uploadsAtOnce = 0;
  api.hold = null;
  made = 0;
}

export const photo = (name: string, altText = ""): Photo => ({ id: `dvp_${name}`, altText });

export const aPackage = (over: Partial<Package> = {}): Package & { id: string } => ({
  id: `dvk_${++made}`,
  name: "Barn day hire",
  description: null,
  price: null,
  ...over,
});

export const stored = (over: Partial<StoredListing> = {}): StoredListing => ({
  ...LISTING,
  photos: [],
  packages: [],
  ...over,
});

/** The bodies sent to one route, in order. */
export const sentTo = (route: string): unknown[] =>
  api.sent.filter((call) => call.route === route).map((call) => call.body);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const refuse = (status: number, error: string) => json({ error }, status);

function shown(listing: StoredListing | null) {
  if (listing === null || !api.older) return listing;
  const { photos: _photos, packages: _packages, ...rest } = listing;
  return rest;
}

function save(body: Partial<StoredListing> & { listingId?: string | null }) {
  const { listingId, packages, ...fields } = body;
  const now = api.listing;
  if (typeof listingId === "string" && now?.id !== listingId) return refuse(409, "listing_gone");
  if (listingId === null && now !== null) return refuse(409, "listing_exists");
  api.listing = {
    ...(now ?? stored({ id: `dv_made_${++made}` })),
    ...fields,
    packages: (packages ?? now?.packages ?? []).map((sent) =>
      Object.assign({}, sent, { id: `dvk_${++made}` }),
    ),
  };
  return json({ listing: shown(api.listing) });
}

async function upload(listing: StoredListing, file: File) {
  api.uploading++;
  api.uploadsAtOnce = Math.max(api.uploadsAtOnce, api.uploading);
  await api.hold;
  await Promise.resolve();
  api.uploading--;
  if (file.size > MAX_BYTES) return refuse(413, "image_too_large");
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    return refuse(415, "unsupported_image_type");
  }
  if (listing.photos.length >= MAX_PHOTOS) return refuse(409, "photo_limit");
  listing.photos = [...listing.photos, photo(`${file.name}_${++made}`)];
  return json({ photos: listing.photos }, 201);
}

function order(listing: StoredListing, ids: string[]) {
  const held = new Map(listing.photos.map((one) => [one.id, one]));
  if (ids.length !== held.size || !ids.every((id) => held.has(id))) {
    return refuse(409, "photos_changed");
  }
  listing.photos = ids.map((id) => held.get(id)!);
  return json({ photos: listing.photos });
}

/** Answers `/api/vendor/orgs/:orgId/listing` and every route under it. */
export async function listingFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const { pathname } = new URL(String(input));
  const method = init?.method ?? "GET";
  const [, under = ""] = pathname.split(/\/orgs\/[^/]+\/listing/);
  const [, part = "", id = ""] = under.split("/");
  const isPhotos = part === "photos";
  const route = `${method} ${isPhotos ? "/photos" : "/listing"}`;
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
  api.sent.push({ route, body: method === "DELETE" ? decodeURIComponent(id || part) : body });

  const at = api.refusals.findIndex((refusal) => refusal.on === route);
  if (at !== -1) {
    const [{ status, error }] = api.refusals.splice(at, 1) as [Refusal];
    return refuse(status, error);
  }
  if (route === "GET /listing") return json({ listing: shown(api.listing), canEdit: api.canEdit });
  if (route === "PUT /listing") return save(body as Parameters<typeof save>[0]);
  const listing = api.listing;
  if (listing === null) return refuse(404, "listing_not_found");
  if (route === "DELETE /listing") {
    if (listing.id !== part) return refuse(404, "listing_not_found");
    api.listing = null;
    return json({ deleted: true });
  }
  if (route === "POST /photos") return upload(listing, body as File);
  if (route === "PUT /photos") return order(listing, (body as { photoIds: string[] }).photoIds);
  if (!listing.photos.some((one) => one.id === id)) return refuse(404, "photo_not_found");
  listing.photos =
    method === "DELETE"
      ? listing.photos.filter((one) => one.id !== id)
      : listing.photos.map((one) =>
          one.id === id ? { ...one, ...(body as Partial<Photo>) } : one,
        );
  return json({ photos: listing.photos });
}
