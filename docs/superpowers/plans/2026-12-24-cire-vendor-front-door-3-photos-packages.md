# Cire vendor front door 3: photos, packages and deleting a listing

**Goal:** an admin of a vendor organisation adds up to 12 photos and 6 packages to its listing and can delete the listing; couples see the cover photo on the directory card, and the photos and packages when they open it.

**Spec:** `docs/superpowers/specs/2026-12-24-cire-vendor-front-door-design.md`, section 3, except the public page (`page_slug`, `page_published_at` and every signed-out route are phase 4).

**Written against** `origin/main` 8e97e9430.

## Global Constraints

- 12 photos of up to 5 MB each, JPEG, PNG or WebP, with the type read from the file's own bytes. 6 packages. Photos and packages are free.
- An admin alone changes them.
- `asset-reconcile.ts` reads the photo keys in the same pull request that first stores one. Without that, the daily run deletes every vendor photo.
- Deleting a listing removes its photos, packages, categories and claims. Couples keep their own vendor rows and past enquiries.
- The screens go to a `designer`, and the owner sees them rendered.

Rules of this repository every task obeys: no code comments but TSDoc on exports, `// WARNING:` and `// DEFER:`; tests under `tests/`, in new files, so they can be locked; no `console.*`; TypeBox or Effect Schema as the file already uses (cire-api decodes JSON with Effect Schema); `credentials` through the portals' `authFetch`. Commit messages, test names and the changeset state the rule the code keeps, never what the released service does.

## Premises, checked on 8e97e9430

| Claim | Where |
|---|---|
| `directory_vendor_categories`, `vendor_availability` and `vendor_claims` cascade from `directory_vendors`; `vendors.directory_vendor_id`, `vendor_enquiries.directory_vendor_id` and `vendor_enquiry_sends.directory_vendor_id` have no foreign key | `cire/db/src/schema.ts:530`, `:556`, `:586`, `:613`; `cire/api/src/db/setup.ts:499-580` |
| Nothing in `cire/api/src` deletes a listing | `git grep -n "delete(directoryVendors)" -- cire/api/src` prints nothing |
| Nothing writes the enquiry status `closed`; `quote` refuses one, the hand-off and the sweep take only `open` rows, and the sweep inner-joins the listing | `cire/api/src/services/enquiries.ts:2050`, `claim-review.ts:182`, `:540` |
| `move` answers `by_email` or `moved` once the listing's row is gone | `cire/api/src/services/enquiries.ts` `move` |
| The vendor's enquiry routes join the listing, so its threads answer 404 once it is gone | `cire/api/src/routes/vendor-enquiries.ts` `ownedEnquiry` |
| The reconciler reads keys from three tables with a `UNION ALL` | `cire/api/src/services/asset-reconcile.ts:63-73` |
| `storeAsset(weddingId, slot, bytes, contentType)` files the object at `assets/<weddingId>/<slot>-<uuid>`; listing ids start `dv_`, so an object filed under one never sits in a wedding's folder | `cire/api/src/services/invite-assets.ts:49`, `:72`; `directory.ts` `upsertListingForOrg` |
| `browse` reads one page of at most 50 listings, then their categories and availability by id | `cire/api/src/services/directory.ts:835` |
| `GET …/directory/:directoryVendorId/contact` answers one listing's email and phone, and the host portal asks for it when a couple opens a listing | `cire/api/src/routes/vendor-directory.ts`, `cire/host/src/lib/directory-store.ts` `readListingContact` |
| `vendorPortalLimiter` counts 20 requests a minute per IP address, over every vendor portal route on its instance | `cire/api/src/app.ts:154-207`, `routes/vendor-portal.ts` |
| Rate limiter bindings take namespace ids 1101 to 1106 on dev and 1001 to 1006 on production, the second derived from the first | `cire/infra/src/declaration.ts:233`, `:395`; `cire/api/wrangler.toml:250-316`, `:500-533` |
| The vendor portal's CSP allows images from `'self'`, `data:` and `https://api.cireweddings.com`, and not `blob:` | `cire/vendor/public/_headers:7` |
| A deletion request writes its record before its database write, and an unwritten record refuses the request with 503 | `wiki/compliance/backup-dr.md:128`, `cire/api/src/routes/organiser-wedding-lifecycle.ts` |
| The kinds a replay takes are listed in three places | `shared/db-utils/src/deletion-records.ts`, `cire/api/src/services/deletion-replay.ts:84`, `scripts/production-operator.ts:1306` |
| `serveTransformedImage` answers the untouched original when a transform fails or the binding is absent, and stores that answer in the edge cache | `cire/api/src/services/invite-image-transform.ts:399-447` |
| Cloudflare Images gives 5,000 unique transformations a month to the account; the gift picker may spend 2,500, counted in `link_thumb_transforms`, and guests' invite images spend the rest. Past the allowance on the free plan a new transformation fails with error 9422; the paid plan costs $0.50 a thousand | `cire/api/src/services/link-thumbnail.ts` `MONTHLY_THUMB_TRANSFORMS`; developers.cloudflare.com/images/pricing, read 29 December 2026 |
| D1 takes at most five arms in a compound `SELECT`, and `bun:sqlite` 500; `loadReferencedKeys` has three | `wiki/shared/d1-limits.md:42`, `cire/api/src/services/asset-reconcile.ts:63` |
| By default a transformation keeps C2PA data and the EXIF copyright tag, drops all other EXIF, XMP and IPTC data, applies the orientation first and never enlarges | developers.cloudflare.com/images/optimization/features, read 29 December 2026 |
| `reply` refuses with `conversation_ended`, whose words in the host portal say the person who wrote deleted their account; on that refusal the portal empties the thread | `cire/host/src/lib/enquiries-api.ts:303`, `EnquiriesView.tsx:159`, `EnquiryThread.tsx:231` |
| `claimed_by_profile_id` is read by `vendor-invitable.ts:9`, `directory.ts:96`, `:110`, `:119` and `:1031`, and cleared by `account-erasure.ts:690`; only `scripts/cire-vendor-claim-review.ts:130` writes it | `git grep -n "claimedByProfileId\|claimed_by_profile_id"` |

## Decided

Each is this plan's, unless it names the owner. The owner settled 8 and 9 (a deleted listing's conversations are read only), 17 (two resized copies, never the vendor's file) and 18 (1,000 transformations a month, 72 for one organisation) on 29 December 2026.

1. A photo is stored the moment it is added, and its order, alt text and removal save at once. Packages are part of the form and save with "Save listing". An upload cannot wait in a form, and one button saves everything typed.
2. Photos need a saved listing. Before the first save the portal says so.
3. The cover is the first photo. There is no separate cover flag (the spec: "first photo is the cover").
4. Alt text is optional, at most 200 characters. Without it a screen reader hears "Photo from <business name>".
5. One image route serves both portals, to anyone signed in to Cire, for a listing that is live. The directory is open to every signed-in couple already, and phase 4 opens the same photos to everyone.
6. The page of listings carries the cover alone. The photos and packages of one listing come with its contact details, in the read the host portal already makes when a couple opens it, so opening a listing makes no new request.
7. A package's price is an amount, a currency and one of `from`, `per_person` and `fixed`, or no price at all. The portal offers one currency for all of a listing's packages; the table holds it per package, as the spec says.
8. Deleting a listing sets its enquiries to `closed`. From this change `closed` means "the vendor deleted its listing", and the guards that already refuse a closed enquiry then stop hand-offs, emails and quotes for it.
9. A couple reads a closed enquiry's messages and cannot write to it.
10. `vendor_enquiry_sends` rows stay when a listing goes. The 24-hour limits count them, they hold no content, and they go with the wedding or after 24 hours.
11. `vendors.directory_vendor_id` keeps the deleted listing's id. It tells the couple's list that this vendor left, and keeps "List in directory" and "Send invite again" away from a business that chose to leave.
12. A listing whose claim waits for an operator cannot be deleted, as it cannot be edited: the claimant does not own it yet.
13. The delete is recorded like every other erasure request, under a new kind `vendor_listing_deleted` that holds the listing's id and nothing else, and a replay after a restore deletes that listing again.
14. The delete has no undo and asks once, in the portal, naming what goes.
15. Deleting a listing does not cancel a Vendor Pro subscription. The confirmation says so.
16. `claimed_by_profile_id` stays as the record of who claimed a listing. The reads in `directory.ts`, which decide nothing, go. The one in `vendor-invitable.ts` refuses an invitation and has a test, so it stays.
17. **The vendor's own file is never stored or served.** An upload is turned into two WebP pictures, at most 1,600 and 800 pixels wide, and only those are kept. This is unlike every other picture in Cire, whose original is kept and resized as it is asked for. It is so because a listing's photos are shown to people the vendor does not know, a photo file can say where it was taken, and pictures made as they are asked for would spend an allowance that guests' invitations share. A view costs no transformation at all.
18. Photos may spend 1,000 transformations a month across every vendor, 500 photos, and 72 for one organisation, 36 photos: three full sets. The gift picker keeps its 2,500 and invitations 1,500. When either share is spent, adding a photo is refused until the month turns and nothing else changes. Both numbers are constants.
19. No part of the vendor portal loads on demand for this. The owner has turned down splits that can fail in view, so the first-load budget goes up by what the screens weigh.
20. A vendor row that an enquiry leaves behind when it loses the race with a delete stays, and reads "No longer on Cire", which is true.
21. While a restore's stop is set, the daily run hands over and emails no enquiry, as it sends no RSVP digest: the replay may still have deletes to run. The rest of that sweep, which writes to operators and to nobody else, goes on.
22. `email_unsure` covers every email that was tried and not accepted, an email the mail service refused and one the run claimed and never sent among them. It says less than Cire may know, and never too much.

## Files

| File | What changes |
|---|---|
| `cire/db/src/schema.ts`, two migrations, `cire/api/src/db/setup.ts` | three tables, `vendor_photo_transforms` among them, and the triggers that hold a listing's state and an enquiry's status |
| `cire/api/src/services/invite-assets.ts` | the `photo` label; `storeAsset` takes an owner id |
| `cire/api/src/services/link-thumbnail.ts` | `isInputRejection` moves beside `transformAsset`, for both |
| `cire/api/src/services/invite-image-transform.ts` | `transformAsset` can be asked for a still picture |
| `cire/api/src/lib/webp-metadata.ts` (new) | drops the metadata chunks of a WebP file |
| `cire/api/package.json` | the new D1 test in the `test:d1` list |
| `cire/api/src/services/asset-reconcile.ts` | reads the photo keys |
| `cire/api/src/services/vendor-photos.ts` (new) | add, describe, order, remove and read a listing's photos |
| `cire/api/src/routes/vendor-photos.ts` (new) | the photo writes and the image route |
| `cire/api/src/lib/vendor-limiters.ts` (new), `app.ts`, `worker-app.ts`, `cire/api/wrangler.toml`, `cire/infra/src/declaration.ts` | the upload limiter |
| `cire/api/src/lib/webhook-body.ts` | `readBoundedBytes`, which `readBoundedText` is then written over |
| `cire/api/src/schemas/vendors.ts` | packages and the listing's id in `UpsertListingBody`; the photo bodies |
| `cire/api/src/services/directory.ts`, `routes/vendor-directory.ts`, `routes/vendor-portal.ts` | packages, covers, one listing's photos and packages, the delete |
| `cire/api/src/services/enquiries.ts`, `enquiry-limit.ts`, `claim-review.ts`, `routes/organiser-enquiries.ts` | closed enquiries |
| `cire/api/src/services/vendors.ts` | `listingGone` |
| `shared/db-utils/src/deletion-records.ts`, `cire/api/src/services/deletion-replay.ts`, `scripts/production-operator.ts` | `vendor_listing_deleted` |
| `cire/vendor/src/components/ListingEditor.tsx`, new components beside it, `lib/vendor-store.ts`, `package.json`, `bun.lock` | the vendor's screens |
| `cire/ui` (`src/reorder-controls.tsx`, `package.json`), and the `@source not` lines of `cire/landing` and `cire/invites` | the up and down buttons both portals use |
| `cire/host/src/components/DirectoryBrowseView.tsx`, `ListingContact.tsx`, `EnquiryThread.tsx`, `EnquiriesView.tsx`, `VendorsView.tsx`, `VendorDetails.tsx`, `lib/directory-store.ts`, `lib/enquiries-api.ts`, `lib/vendors-store.ts` | the couple's screens |
| `tools/e2e/tests/flows/cire-vendor-listing.flow.ts` (new) | the feature's proof |
| `wiki/cire/cire-vendors.md`, `wiki/cire/cire.md`, `wiki/shared/free-tier-limits.md`, `wiki/compliance/data-map.md`, `retention.md`, `dsar.md`, `scope-matrix.md`, `access-control.md`, `backup-dr.md`, `subprocessors.md`, `wiki/shared/dev-environment.md` (the limiter ids), `wiki/cire/cire-registry.md` (the shared allowance), `cire/vendor/DESIGN.md`, `cire/host/DESIGN.md`, `wiki/shared/drag-and-drop.md` | made stale by this work |
| `cire/landing/src/pages/privacy/vendors.astro` | what a listing holds, and that the portal deletes it |
| `cire/api/src/routes/internal-operator-erasure.ts` and `lib/listing-delete.ts`, `cire/vendor/laws/package-price/`, `cire/ui/src/photo-box.tsx` and `instant-badge.tsx`, `cire/vendor/src/lib/first-save.ts` | added after Task 8: the operator's delete of a listing, the laws of a package's price, the parts both portals draw, and a first save whose answer is lost |
| `.changeset/*.md` | `@cire/db`, `@cire/api`, `@cire/vendor`, `@cire/host`, `@cire/landing`, `@cire/infra`, `@cire/ui`, `@shared/db-utils`, and any other workspace the branch touches, each by the exact `name` in its `package.json` |

## Not covered by the spec

| Input or failure | Answer | Task |
|---|---|---|
| Two uploads land at once on the 12th place | One is stored; the other gets 409 `photo_limit` and its object is deleted | 2 |
| An upload finishes after the listing was deleted | 404 `listing_not_found`, and its object is deleted | 2, 5 |
| A colleague added or removed a photo while an admin was ordering them | 409 `photos_changed`; the portal reads the photos again | 2, 6 |
| Two admins order the same photos at once | The later order stands, and no description is touched: each is saved on its own | 2 |
| A transformation fails, or the binding is missing in a deployed tier | 503 `photo_unavailable`; nothing is stored and the original is not a fallback | 2, 6 |
| The month's transformations are spent | 429 `photo_budget_spent`; nothing is stored | 2, 6 |
| An admin saves the form of a listing a colleague has just deleted | 409 `listing_gone`; no new listing appears with the details that were deleted, and one the colleague has made since is not touched | 5, 6 |
| Two colleagues each make the first save | The second gets 409 `listing_exists` | 5, 6 |
| An old tab deletes a listing that has been replaced | 404; the new listing stays | 5, 6 |
| An animated picture is uploaded | Its first frame is kept: a card in the directory does not move | 2 |
| A file named `.png` that is not one | 415 `unsupported_image_type`; the portal names the file | 2, 6 |
| An older portal saves a listing without `packages` | The packages stay as they are | 3 |
| A couple sends an enquiry as the vendor deletes the listing | 404, and no enquiry is stored | 5 |
| A couple replies in a thread left open in a tab after the delete | 409 `listing_gone`; the messages stay on the screen and the thread turns to its closed words | 5, 7 |
| The listing goes while an email about an enquiry, or its hand-off to Zap, is in flight | What was sent is recorded on the closed enquiry | 5 |
| A quote is being taken back as the listing goes | The enquiry stays `closed`, at the amount it had before | 5 |
| The vendor makes a new listing after deleting one | It is a new listing with a new id; the closed enquiries stay closed, and couples can write to the new one | 5 |
| The restore copy of the database still holds the listing | The replay deletes it again | 5 |

## State the delete writes

| State | Writer | Takes a row that is | Against the delete |
|---|---|---|---|
| `vendor_enquiries.status` | `openingStatements` (insert) | not there | Task 5 adds "the listing's row exists" to its guard |
| | `quote` | not `closed` | nothing to do (`enquiries.ts:2050`) |
| | `quote`'s `takeBack` | at the new amount and `updated_at = now` | can undo `closed` inside one second, and misses the row after it. Task 5: it matches the amount and either `updated_at = now` or `closed`, puts the amount back, and on a `closed` row changes nothing else, its times included |
| | the delete (new) | any, for that listing | the one writer of `closed` |
| `email_due_at` | `openByEmail` settles | at its own claim | the delete clears the claim, so an email already accepted would go unrecorded. Task 5: the settling write also takes a `closed` row whose `emailed_at` is NULL |
| | the sweep records an accepted email (`claim-review.ts:505-520`) | at its own claim | the same, the same fix |
| | the sweep's claims, `reopen` | `open` | nothing to do. `claimStands` reads `email_due_at` and not `status`, which is why the delete must clear it |
| | the sweep gives up | at its claim, or `open` | lost, harmlessly |
| `handoff_until`, `zap_chat_id` | `flushOnce` stores the chat | `open` | a chat opened in flight would be lost. Task 5: the write also takes a `closed` row with no chat, keeps the id and does nothing else: no email is recorded or sent |
| | `reopen`, the sweep | `open`, claim lapsed | nothing to do |
| `directory_vendors` | `upsertListingForOrg` | none, or the org's own | would bring the listing back from a stale form. Task 5: a save says which listing it edits, or that it believes there is none, and both the insert and `saveable`, which guards the categories and packages, hold it to that |
| | `consumeClaim`, the operator's confirm and reject | nobody's, or under review | nothing to do: the delete needs an owner and no waiting claim |
| photo `position` | `addPhoto`, `orderPhotos`, the cascade | under 12; the same ids; any | the guards of Task 2 |

## Observability

- Spans `cire.vendor_photos.add`, `.describe`, `.order`, `.remove`, `.serve`; `cire.directory.deleteListingForOrg`; none carries an id.
- One counter, `cire.vendor.photo.count`, attributes `action: "add" | "describe" | "order" | "remove"` and `result: "ok" | "refused" | "budget_spent" | "error"`; one, `cire.vendor.listing_deleted.count`, attribute `result: "ok" | "refused" | "error"`. Both in `cire/api/src/metrics.ts`, in the shape of `enquiryRefused` there.
- `Effect.logError` on an R2 failure and on a database defect, with no file name, alt text or package text. A refusal logs nothing.
- The deletion record's own counter and lines come with `instrumentDeletionRecords`.

## What the tests prove

One E2E flow proves the feature (Task 8). The isolated tests are one per row of each task's **Fails if** list, committed before the code. Nothing else is written, and no test after the code.

## Tasks

Order: 1, 2, 3, 4, 5, 6, 7, 8. One builder at a time in the worktree.

### Task 1: the tables and the clean-up

**Files:** `cire/db/src/schema.ts`; a migration from `bun run --cwd cire/db db:generate --name vendor_photos_packages`; `cire/api/src/db/setup.ts`; `cire/api/src/services/invite-assets.ts`; `cire/api/src/services/asset-reconcile.ts`; `cire/api/package.json` (the `test:d1` list); new tests `cire/api/tests/services/asset-reconcile-vendor-photos.test.ts`, `cire/api/tests/db/migration-vendor-photos-packages.test.ts` (on `bun:sqlite`, as `migration-vendor-enquiry-sends.test.ts` is) and `cire/api/tests/db/vendor-photos-packages-d1.test.ts` (on Miniflare's D1, guarded by `CIRE_D1_TIER` as `instant-columns-planning.test.ts` is).

**Produces**

```ts
export const PACKAGE_PRICE_KINDS = ["from", "per_person", "fixed"] as const;
export type PackagePriceKind = (typeof PACKAGE_PRICE_KINDS)[number];

directoryVendorPhotos   // directory_vendor_photos
  id                 text primary key            // dvp_<uuid>
  directoryVendorId  text not null, FK directory_vendors on delete cascade
  imageKey           text not null               // the 1,600-pixel picture, unique
  cardImageKey       text not null               // the 800-pixel one, unique; card_image_key in SQL, since the reconciler's own test
                                                 // finds every picture column by that ending
  altText            text not null default ''
  position           integer not null
  createdAt          instant not null
  // index (directory_vendor_id, position, id)

directoryVendorPackages // directory_vendor_packages
  id                 text primary key            // dvk_<uuid>
  directoryVendorId  text not null, FK directory_vendors on delete cascade
  name               text not null
  description        text
  priceMinor         integer
  currency           text
  priceKind          text, enum PACKAGE_PRICE_KINDS
  position           integer not null
  // unique index (directory_vendor_id, position)
  // check: the three price columns are all null, or each IS NOT NULL with price_minor >= 0 and price_kind in the three.
  // Written with IS NOT NULL, since SQLite lets a CHECK that comes to NULL through

vendorPhotoTransforms   // vendor_photo_transforms
  period             text not null               // YYYY-MM, UTC
  orgId              text not null
  used               integer not null
  // primary key (period, org_id). Each charge deletes the rows of earlier months
```

`AssetSlotLabel` gains `"photo"`. `storeAsset`'s first parameter becomes `ownerId` ("the wedding or, for `photo`, the directory listing the object belongs to"); its TSDoc says so.

**Fails if** (one test each)

- the daily clean-up deletes either old object a photo row names;
- the clean-up keeps an old vendor photo object that no row names;
- deleting a `directory_vendors` row leaves a photo or a package behind (the D1 test, on the migrated schema);
- the database takes a package with one or two of the three price columns set, whichever they are, or a price kind outside the three (the migration test).

**Steps**

- [ ] Write the tests; run them; see them fail; commit them.
- [ ] Add the tables to `schema.ts`, generate the migration, add the same DDL to `setup.ts`; `ddl-lockstep.test.ts` compares them.
- [ ] Add one arm to `loadReferencedKeys`' `UNION ALL` that puts both photo keys in the first two of its slot columns, so a photo counts as one row and the query stays inside D1's five arms, in the same commit that adds the `photo` label.
- [ ] Run, see them pass, commit.

**Check:** `bun run --cwd cire/api test`, `bun run --cwd cire/db test` and `HOME=<empty folder under $TMPDIR> bun run --cwd cire/api test:d1` exit 0, and the last one's output names `vendor-photos-packages-d1.test.ts` with no test in it skipped. (`cire/api` and `cire/db` have no `test:run`.)

### Task 2: photos in the API

**Files:** new `cire/api/src/services/vendor-photos.ts`, `routes/vendor-photos.ts`, `lib/vendor-limiters.ts`, `lib/webp-metadata.ts`; `services/invite-image-transform.ts`; `services/link-thumbnail.ts` (loses `isInputRejection` to it); `routes/vendor-portal.ts` (the shared gate); `lib/webhook-body.ts`; `schemas/vendors.ts`; `services/directory.ts` (`toDto`, `getListingByOrg`, `upsertListingForOrg`); `app.ts`; `worker-app.ts`; `metrics.ts`; `cire/api/wrangler.toml`; `cire/infra/src/declaration.ts`; new tests `cire/api/tests/routes/vendor-photos.test.ts`, `cire/api/tests/lib/bounded-bytes.test.ts`, `cire/api/tests/lib/webp-metadata.test.ts`.

**Consumes:** Task 1's tables and label; `detectImageType`, `MAX_IMAGE_BYTES`, `storeAsset`, `fetchAssetStream`; `transformAsset` with its `card` (800) and `hero` (1,600) widths; `isInputRejection` in `link-thumbnail.ts`; `chargeTransform` there as the model for the count; `reapR2Objects`; the after-response pattern `reapAfterResponse` in `routes/registry.ts`.

**Produces**

```ts
export const MAX_LISTING_PHOTOS = 12;
export const MAX_PHOTO_ALT = 200;
export const MONTHLY_PHOTO_TRANSFORMS = 1_000;      // two a photo, every organisation together
export const MONTHLY_ORG_PHOTO_TRANSFORMS = 72;
export interface ListingPhotoDto { id: string; altText: string }

photosColumn                                                                    // a column of a statement on directory_vendors; by position, then id
addPhoto(orgId, bytes, deps): Effect<ListingPhotoDto[], ListingNotFound | ListingAwaitingConfirmation | PhotoLimitReached | UnsupportedImageType | PhotoBudgetSpent | PhotoUnavailable, DbService | AssetsR2Service>
describePhoto(orgId, photoId, altText): Effect<ListingPhotoDto[], ListingNotFound | ListingAwaitingConfirmation | PhotoNotFound, DbService>
orderPhotos(orgId, photoIds): Effect<ListingPhotoDto[], ListingNotFound | ListingAwaitingConfirmation | PhotosChanged, DbService>
removePhoto(orgId, photoId): Effect<{ photos: ListingPhotoDto[]; keys: string[] }, ListingNotFound | ListingAwaitingConfirmation | PhotoNotFound, DbService>
livePhotoKey(photoId, size: "card" | "full"): Effect<string | null, never, DbService>

withoutWebpMetadata(bytes: ArrayBuffer): ArrayBuffer | null                      // null when the bytes are not a whole WebP file
readBoundedBytes(request: Request, max: number): Promise<ArrayBuffer | null>      // null when longer
createVendorPhotoWriteRoutes(db, deps: { orgMembership, limiter, assets, images, requireTransform }, osnAuthOptions)
createVendorPhotoServeRoutes(db, osnAuthOptions, deps: { assets })
```

`ListingDto` gains `photos: ListingPhotoDto[]`; `GET` and `PUT …/listing` answer it. `consumeClaim` answers `[]`.

| Route | Body | Answers, beside 404 `listing_not_found` and 409 `listing_awaiting_confirmation` on every write |
|---|---|---|
| `POST /api/vendor/orgs/:orgId/listing/photos` | the file's bytes | 201 `{ photos }`; 400 on no bytes; 413 `image_too_large`; 415 `unsupported_image_type`; 409 `photo_limit`; 429 `photo_budget_spent`; 503 `photo_unavailable` |
| `PUT /api/vendor/orgs/:orgId/listing/photos` | `{ photoIds }`, in order, 1 to 12, none twice | 200 `{ photos }`; 409 `photos_changed` |
| `PATCH /api/vendor/orgs/:orgId/listing/photos/:photoId` | `{ altText }` | 200 `{ photos }`; 404 `photo_not_found` |
| `DELETE /api/vendor/orgs/:orgId/listing/photos/:photoId` | none | 200 `{ photos }`; 404 `photo_not_found` |
| `GET /api/vendor/photos/:photoId?size=card\|full` | | the picture, `card` unless `full` is asked for; 404 when no live listing has it |

- **The gate** on the four writes runs in this order: `osnAuth` (401), the limiter by profile id (429), membership of the organisation (403 `not_org_member`), admin (403 `forbidden`), then the body. That is the order of `routes/vendor-enquiries.ts:245`, and it keeps a stranger from making membership calls without a limit. One helper holds the organisation part, and `vendor-portal.ts` uses it too.
- **`addPhoto`**, in order: read the type from the bytes; read the listing, the waiting claim, the count and the month's budget, and refuse on any; charge two transformations with one conditional upsert, whose guards are `used + 2 <= 72` for the organisation and the month's sum plus two at most 1,000, and which deletes earlier months' rows in the same batch; make the 1,600-pixel and the 800-pixel WebP pictures with `transformAsset`, still ones; drop their metadata chunks; store both under the listing's id; insert the row in one statement whose own `WHERE` holds that the org owns the listing, no claim of the org waits and it has fewer than 12 photos, one position past the highest. When nothing was inserted it deletes both objects and reads why. When the second object cannot be stored the first is deleted. When the insert ends in a database error nobody knows whether the row was stored, so both objects stay, and the daily clean-up takes them if no row names them.
- **When the binding refuses**, by its error code, each checked against Cloudflare's list before it is written: not a picture (9412, 9520, 9523), 415; too many pixels (9413), 413; the account's own allowance spent (9422), 429 `photo_budget_spent`; anything else, 503 `photo_unavailable`, with the code in the log. A transformation that failed is given back unless the file is, or may be, at fault: 9522 and 9529 name very large files and a busy server in one breath, so they answer 503 and keep the charge. One that was made is never given back.
- **A still picture:** `transformAsset` gets an optional argument for it that every other caller leaves out. The builder takes the option's name from the binding's own types.
- **`withoutWebpMetadata`** keeps exactly the chunks `VP8X`, `VP8 `, `VP8L`, `ALPH` and `ICCP`, with each odd chunk's padding byte; clears the EXIF and XMP bits of `VP8X` and no other; and rewrites the RIFF size. `null` answers 503.
- **Without the binding**, a deployed tier answers 503 `photo_unavailable`. Only local development and the E2E stack, which have none, store the file as it came, as both sizes; the picture route sends the type the object was stored with and never assumes WebP.
- **`orderPhotos`** updates every position from `json_each` in one statement whose `WHERE` holds that the listing's photo ids are exactly the ones sent. No row changed means refused.
- **`removePhoto`** deletes the row and returns its keys; the route deletes the objects after the response.
- **The limiter** is `VENDOR_PHOTO_RATE_LIMITER`: 30 a minute per person, so 12 uploads, their descriptions and an order fit. Namespace id 1107 in `declaration.ts` (production derives 1007), `"1007"` in both `wrangler.toml` blocks, and the type in `worker-app.ts:73`. `lib/vendor-limiters.ts` copies `lib/registry-limiters.ts`: bound, the native limiter; missing in a deployed tier, 503 on these routes alone; missing locally, the in-memory default in `app.ts`.
- **The picture route** is its own instance with no limiter, after `osnAuth`: one row read by primary key and one stream from R2. It answers `private, max-age=3600`, an `ETag` from the key and 304 on a match, `nosniff` and the sandboxing policy the other image routes send. It puts nothing in the edge cache, so nothing of a deleted photo stays there.

**Fails if**

- a member who is not an admin adds, describes, orders or removes a photo; someone outside the organisation does; someone signed out does;
- a person past the limiter still causes a membership call;
- a file whose bytes are not JPEG, PNG or WebP is stored, whatever its `Content-Type` says;
- a file over 5 MB is read past its limit or stored, with a true `Content-Length`, a false one, or none;
- the bytes of the uploaded file reach the bucket when the binding is there, or when it is missing in a deployed tier;
- a row's insert ends in an error and the objects it may name are deleted;
- a transformation fails and a photo or an object is left, or the original is stored in its place; a unit is given back for a transformation that was made, or kept for one that failed through no fault of the file;
- a stored picture carries a metadata chunk the binding left in, or loses its colour profile or transparency; a lossy, a lossless, a transparent, an animated and a cut-short file each go through `withoutWebpMetadata`;
- the organisation's month or the shared one is spent and an upload still calls the binding; two uploads both spend the last units; one organisation's spent month stops another's upload;
- files that are no pictures, sent one after another, spend more than the organisation's own share;
- a 13th photo is stored, or its objects are left in the bucket, or a listing already at 12 costs a transformation;
- a photo is added, described, ordered or removed while a claim of the organisation waits;
- one organisation describes, orders or removes another's photo by its id;
- an order that leaves out a photo, or names one that has gone, changes any row; an order changes a description;
- removing a photo leaves either of its objects;
- the picture route answers without a session, for a listing that is not live, or with a header that lets a shared cache keep it;
- the upload limiter's binding is missing in a deployed tier and the routes still answer.

**Steps:** tests first, commit; `readBoundedBytes` and `withoutWebpMetadata`; service; routes; limiter and bindings; run; commit. The parity test in `cire/infra` compares the bindings and needs the sandbox off.

**Check:** `bun run --cwd cire/api test` with the three new files in its output, `bun run --cwd cire/infra test:run`, and `bun run --cwd cire/api typecheck` exit 0.

### Task 3: packages in the API

**Files:** `schemas/vendors.ts`, `services/directory.ts`, `routes/vendor-portal.ts`; new test `cire/api/tests/routes/vendor-packages.test.ts`.

**Consumes:** Task 1's `directoryVendorPackages`; `Currency` from `schemas/settings.ts`; `OptMinor`'s bounds in `schemas/vendors.ts`.

**Produces**

```ts
export const MAX_LISTING_PACKAGES = 6;
export interface PackageDto {
  id: string;
  name: string;                       // 1 to 100 characters
  description: string | null;         // at most 1,000
  price: { amountMinor: number; currency: string; kind: PackagePriceKind } | null;
}
```

`UpsertListingBody` gains `packages: Schema.optional(…)`, an array of at most 6 of the same shape without `id`. `ListingDto` gains `packages: PackageDto[]`. `PUT …/listing` with `packages` replaces them all in the batch that saves the listing, under the same `saveable` guard, with a fresh id each; without the field it leaves them alone.

**Fails if**

- a seventh package, an empty name, a negative amount, a price with no currency or an unknown kind is stored: each is a 400 and changes nothing, the listing's name included;
- a save without `packages` removes them;
- a save with `[]` keeps them;
- the packages read back are in another order, or a package without a price comes back with one;
- a member who is not an admin changes them;
- a save while a claim waits changes them.

**Check:** `bun run --cwd cire/api test` exits 0 with the new file in its output.

### Task 4: what a couple reads

**Files:** `services/directory.ts` (`browse`, `getLiveContact` becomes `getLiveDetails`), `routes/vendor-directory.ts`, `services/vendors.ts`; new test `cire/api/tests/routes/vendor-directory-photos.test.ts`.

**Consumes:** `ListingPhotoDto`, `PackageDto`, `photosColumn`, `packagesColumn`.

**Produces**

- `BrowseListingDto.cover: ListingPhotoDto | null`, read for the page's ids beside its categories, one row a listing.
- `GET …/directory/:directoryVendorId/contact` answers `{ contact: { email, phone }, photos: ListingPhotoDto[], packages: PackageDto[] }`. The path stays: the host portal and the API deploy apart.
- `VendorListItemDto`, which `GET …/vendors` alone answers, gains `listingGone: boolean`, true when `directory_vendor_id` is set and the join finds no listing. It is not on `VendorDto`: a write answers that with no join, and the portal lays a write's answer over its row (`VendorsView.tsx:297`).
- `ListingReach`, `DirectoryVendorRow` and `directoryVendorColumns` stop reading `claimed_by_profile_id`, and the fixtures typed as `DirectoryVendorRow` lose it (`tests/services/enquiries.test.ts:141`, `:152`, `:1609`). `invitable`, the `account-erasure.ts` clear and the operator script stay.

**Fails if**

- the cover is not the first photo after a new order;
- a listing with no photo has a cover;
- a listing that is not live answers its photos or packages;
- a helper reads them;
- a vendor whose listing was deleted has `listingGone: false`, or one with no listing at all has `true`;
- `browse` reads photos listing by listing rather than once a page (the query budget the existing browse tests count).

**Existing tests that change:** `tests/routes/vendor-directory.test.ts:440` and `:452-454` compare the whole contact answer and gain `photos: []` and `packages: []`. No other expectation changes.

**Check:** `bun run --cwd cire/api test` exits 0 with the new file in its output.

### Task 5: deleting a listing

**Files:** `shared/db-utils/src/deletion-records.ts`; `services/directory.ts`; `routes/vendor-portal.ts`; `app.ts` (the portal routes get `deletionRecords` and `assets`); `schemas/vendors.ts` (`listingId`); `services/enquiries.ts`; `services/enquiry-limit.ts`; `services/claim-review.ts`; `routes/organiser-enquiries.ts`; `services/deletion-replay.ts`; `scripts/production-operator.ts`; `metrics.ts`; new tests `cire/api/tests/routes/vendor-listing-delete.test.ts`, `cire/api/tests/services/deletion-replay-listing.test.ts`, `shared/db-utils/tests/deletion-records-listing.test.ts`.

**Consumes:** `withDeletionRecord`, `instrumentDeletionRecords`, `missingDeletionRecordStore`; `reapR2Objects`; `commitBatchResults`. Copy the route shape from `createOrganiserWeddingDeleteRoute` and the service shape from `weddingLifecycleService.softDelete`.

**Produces**

```ts
// shared/db-utils
{ v: 1, kind: "vendor_listing_deleted", at, listingId: Id }          // not a tagged kind, not kept when late

// services/directory.ts
closeAndDeleteListing(db, listingId, now, ownerOrgId?)               // two statements: close the enquiries, delete the row. Shared with the replay
deleteListingForOrg<E>(orgId, listingId, options: { beforeWrite?: (d: { at: number; listingId: string }) => Effect<void, E> }):
  Effect<{ listingId: string; imageKeys: string[] }, ListingNotFound | ListingAwaitingConfirmation | E, DbService>

// UpsertListingBody
listingId?: string | null     // the listing this save edits; null: this portal believes there is none; absent: an older portal, which saves as today

// CoupleEnquiryDto: what became of a closed enquiry's message, null on any other
closedAfter: "conversation" | "conversation_and_email" | "email_with_address" | "email" | "email_unsure" | "nothing" | null
```

`closedAfter` is decided in `forCouple` alone, first match first: a chat id with `emailed_at` and `email_carries_address`, `conversation_and_email`; a chat id, `conversation`; `emailed_at` with `email_carries_address`, `email_with_address`; `emailed_at` or `unclaimed_emailed_at`, `email`; `email_attempts` above 0, `email_unsure`, since a send nobody could answer for may have arrived (`EmailOutcome`, `enquiries.ts:447`); else `nothing`.

`DELETE /api/vendor/orgs/:orgId/listing/:listingId`: admin only, on the vendor portal's instance and limiter. 200 `{ deleted: true }`; 404 `listing_not_found`, also when the organisation's listing is another one; 409 `listing_awaiting_confirmation`; 503 when the record cannot be written, in the words the wedding's delete uses.

- The service reads the org's own listing, fails 409 when the org's claim waits and 404 when it has none, runs `beforeWrite`, then one batch: read the listing's image keys, both of each photo; set every enquiry of that listing to `closed` with `email_due_at` and `handoff_until` NULL and `updated_at` now; delete the `directory_vendors` row, returning its id. Each statement holds that the row exists and that the org owns it. The cascade takes the photos, packages, categories, calendar and claims.
- The route deletes the image objects after the response with `reapR2Objects`.
- `openingStatements` stores an enquiry only while the listing's row exists. When nothing was stored, nothing refuses it and the listing is gone, `insertUnlessStored` fails `EnquiryNotFound`, which the route answers 404, in place of the defect it raises today.
- A `PUT …/listing` with a `listingId` saves only while the org's listing has that id, else 409 `listing_gone`; with `null`, only while the org has none, else 409 `listing_exists`; without the field, as today. The condition is in the insert's own `WHERE` **and** in `saveable`, since the categories and packages are written by later statements of the batch, which would otherwise land on a listing made since. An insert that stored nothing has several causes now, so the service reads which.
- `reply` fails a new `ListingGone` on a `closed` enquiry before it calls Zap: 409 `listing_gone`. `ended` keeps its one meaning, that Zap no longer has the chat, so `threadOf` answers a closed enquiry's messages as any other's. `move` on a closed enquiry answers it as it is.
- The writes that record what was already sent still land after the delete, as the state table says: both that record an accepted email, and the one that stores a new chat's id. That last one returns the row's status: on a `closed` row it keeps the id, records no email and answers `emailAt: null`, so none of its three callers (`open`, `reopen`, the daily run) writes to a vendor that has left, and `open` answers the row's own status. `takeBack` puts the amount back and leaves `closed`.
- The replay: subject `listing:<id>`; live cost 2, the two statements of `closeAndDeleteListing`, and dry cost 1, in `CIRE_REPLAY_COST`, `CIRE_REPLAY_DRY_COST` and the check on `CIRE_REPLAY_BUDGET_FLOOR`; its branch in `apply` (`deletion-replay.ts:1421`) goes above the fall-through to `applyAccount`, which the compiler does not guard. It deletes that listing by id whoever owns it on the restored rows and closes its enquiries. Deleted counts `applied`, not there counts `unchanged`; it never goes to the operator. It touches no object: the live delete took them, and the daily clean-up takes any left.

**Fails if**

- a member who is not an admin, or someone outside the organisation, deletes a listing;
- a claimant whose claim waits deletes the listing;
- a photo, package, category, calendar day or claim row of the listing is left;
- a photo's object is left in the bucket;
- a couple's vendor row or enquiry goes, or an enquiry of another listing closes;
- the daily run hands over or emails an enquiry of the deleted listing;
- a couple's reply to a closed enquiry reaches Zap;
- a closed enquiry's messages stop showing to the couple, or answer `ended: true` while Zap has them;
- a quote taken back after the delete, in the same second or a later one, reopens the enquiry or leaves the amount nobody received;
- an email accepted while the listing is deleted leaves `emailed_at` empty, from `openByEmail` or from the daily run; an email not yet sent still goes;
- a chat Zap opened while the listing is deleted loses its id;
- a vendor is emailed about a chat opened while its listing was deleted, from `open`, `reopen` or the daily run;
- any of the six `closedAfter` values is another, an enquiry emailed while nobody owned the listing, one emailed and then re-opened, and one whose send nobody could answer for among them;
- a save that names a deleted listing makes a new one, or changes the name, categories or packages of one made since; a `null` save overwrites a listing; a save without the field stops working;
- a delete that names an old listing removes the one that replaced it;
- an enquiry is stored for a listing that has gone, or answers 500;
- the delete goes ahead when its record cannot be written, or a refused delete leaves a record;
- the record holds anything but the kind, the time and the listing's id;
- a replay leaves the listing on the restored rows, touches another listing, or counts a second run as applied;
- `scripts/production-operator.ts` refuses the kind in a replay's answer (its own test lists the kinds);
- an email accepted for one enquiry marks another as emailed;
- `open` answers `open` for an enquiry the delete closed while its email or its hand-off failed;
- a save refused because a listing was there says that a claim waits;
- the daily run hands over or emails an enquiry while a restore's stop is set, or stops writing to operators then.

**Existing tests that change:** the lists of every kind in `tests/routes/internal-deletion-replay.test.ts:310` and `scripts/tests/production-operator.test.ts:1990` gain the new one.

**Check:** `bun run --cwd cire/api test`, `HOME=<empty folder> bun run --cwd cire/api test:d1`, `bun run --cwd shared/db-utils test:run` and `bun run test:scripts` exit 0.

### Task 6: the vendor's screens — `designer`

**Files:** `cire/vendor/src/components/ListingEditor.tsx` and new components beside it (`ListingPhotos.tsx`, `ListingPackages.tsx`, `DeleteListing.tsx`); `cire/vendor/src/lib/vendor-store.ts`, `lib/api.ts`; `package.json` and `bun.lock` (`bun add @shared/sortable@workspace:* @cire/places@workspace:* --cwd cire/vendor`, as `cire/host` declares them); `cire/ui/src/reorder-controls.tsx`, its `exports` entry and `@shared/sortable` in `cire/ui/package.json`; `cire/host/src/components/ReorderControls.tsx`, which goes, and what imports it (`QuestionsView.tsx`, `RegistryView.tsx`, `SeatingView.tsx`, `invite/FaqEditor.tsx`, and its two browser tests, which move with it); an `@source not` line for it in `cire/landing/src/styles/global.css` and `cire/invites/src/styles/global.css`; `OrgView.tsx` (a deleted listing reads the calendar again); `cire/vendor/DESIGN.md`; `scripts/bundle-size-budgets.txt`; new tests `cire/vendor/tests/components/ListingPhotos.dom.test.tsx`, `ListingPackages.dom.test.tsx`, `DeleteListing.dom.test.tsx`, and a browser test for the layout.

**Consumes:** the routes and DTOs of Tasks 2, 3 and 5 (`ListingPhotoDto` is in `cire/api/src/services/listing-photos.ts`, the limits in `schemas/vendors.ts`); `@cire/ui/file-input`; `@shared/sortable` with the up and down buttons, moved from the host portal to `@cire/ui` and written to that package's contract (`cire/ui/README.md`: `ui-*` utilities with the `base:` prefix), looking as they do now; `Field`, `Notice`, `Card`, `Button`, `Select`; `@cire/places` for currencies. New fields on `Listing` are optional, since the portal can deploy before the API.

**What it does**

- **Photos**, for an admin with a saved listing: add one or several files, sent one at a time; see each with its place; move one earlier or later by drag and by button; type a description, saved on leaving the field; remove one. The first is marked as the cover. Orders are sent one at a time, the latest last. The pictures come from `GET /api/vendor/photos/:photoId`, as `<img src>`: the CSP allows no `blob:`. One that does not load leaves a plain box, not a broken picture.
- **Packages**, in the form: add up to six, reorder, remove; each with a name, a description, and either no price or an amount and its kind ("From", "Per person", "Fixed price"). One "Prices in" currency for all: the saved packages' currency, else the one of the browser's region, else AUD. Amounts go through `parseMinor` in `lib/money.ts`, which knows a currency's decimals, and what it refuses is refused beside its field. The form takes the listing's id, photos and packages from what it read and from **every save's answer**, and sends that id, or `null` when there is none. After `listing_gone` it lets the id go, so the next save makes a new listing with what is typed.
- **Delete listing**, last on the page, apart from the form, for an admin with a saved listing. It asks once before it deletes.
- A member sees the photos and packages read-only among the listing's details. While a claim waits, none of the three shows.
- After a delete the editor is the empty form a new organisation sees, and says "Listing deleted".

**Words**

| Where | Words |
|---|---|
| Before the first save | "Save your listing first, then add photos." |
| Too large | "“<file>” is over 5 MB. Choose a smaller photo." |
| Wrong type | "“<file>” isn't a JPEG, PNG or WebP photo." |
| At 12 | "You can have 12 photos. Remove one to add another." |
| The month's share is spent | "We can't take more photos this month. Everything else on your listing still saves." |
| Could not be made | "We couldn't add “<file>” just now. Please try again shortly." |
| Saving a listing that has gone | "Someone at your organisation deleted this listing, so nothing was saved. Save again to make a new one." |
| A first save when a colleague made one first | "Someone at your organisation has already made this listing. Reload the page to see it before you save." |
| Changed elsewhere | "Someone else at your organisation changed the photos. Here they are now." |
| Alt text label and hint | "Describe this photo" / "For people who can't see it." |
| Delete, title | "Delete this listing?" |
| Delete, body | "Your photos, packages, calendar and details go for good, and couples won't find you in the directory. You won't be able to read or answer your enquiries here. Couples keep their messages and their own copy of your contact details." |
| Delete, on billing | "This doesn't cancel Cire Vendor Pro. You can do that in Billing." |
| Delete, buttons | "Delete listing" / "Keep listing" |

**Fails if** (dom tests)

- a refused file's message does not name the file, or the files after it are not sent;
- a failed reorder or alt text save leaves the screen showing what was not saved;
- `photos_changed` does not show the photos as they now are;
- a save drops the packages of a listing whose answer carried none (an older API);
- an amount typed as `1,200.50`, left empty, or in yen saves a wrong price;
- a save after a colleague's delete clears what was typed, says it saved, or cannot be saved as a new listing after the message; the same when the form itself made the first save;
- the delete goes out on the first press, or a refused delete clears the form;
- a member is offered any of the three.

**Check:** `test:run` and `typecheck` in `cire/vendor`, `cire/ui` and `cire/host`; `bun run build` in `cire/landing` and `cire/invites` inside their stylesheet budgets; the browser tier of `cire/vendor` and `cire/host` outside the sandbox; the screens rendered at 390, 834 and 1440 px, light and dark, saved for the pull request: photos at none, three and twelve; packages; the delete question; a member's view.

### Task 7: the couple's screens — `designer`

**Files:** `cire/host/src/components/DirectoryBrowseView.tsx`, `ListingContact.tsx`, a new `ListingShowcase.tsx`, `EnquiryThread.tsx`, `EnquiriesView.tsx`, `VendorsView.tsx`, `VendorDetails.tsx`; `lib/directory-store.ts`, `lib/enquiries-api.ts`, `lib/vendors-store.ts`; `cire/host/DESIGN.md`; `scripts/bundle-size-budgets.txt`; new tests `cire/host/tests/components/ListingShowcase.dom.test.tsx`, `EnquiryThread.closed.dom.test.tsx`, and a browser test for the card.

**Consumes:** Task 4's answers, Task 5's `closed`, `closedAfter` and 409 `listing_gone`. `cover`, `photos`, `packages`, `listingGone` and `closedAfter` are optional in the host's types; absent reads as none.

**What it does**

- A directory card shows the cover when there is one. A page that mixes cards with and without a photo still reads as one grid.
- The opened listing shows the photos, and the packages with their prices in words: "From A$1,200.00", "A$95.00 per person", "A$2,400.00", or no price line.
- A photo that does not load leaves no broken picture.
- A closed enquiry's thread shows its messages, no reply box and no offer to move it, and one line that says what happened, chosen by `closedAfter` alone. Delete stays. The line wins over the ended one when Zap has lost the chat too. A reply refused with `listing_gone` keeps the messages and sets the row to `closed` and `conversation` in the portal's own cache, with no new read: a reply box only ever stands under a chat. The reply box goes, and what was typed with it.
- A vendor in "My vendors" whose listing has gone offers no "Enquire" and says "No longer on Cire" where its directory state shows.

| `closedAfter` | Says |
|---|---|
| `conversation` | "<Vendor> has left Cire, so you can't write to them here any more." |
| `conversation_and_email` | "<Vendor> has left Cire, so you can't write to them here any more. They can still reply to the email we sent them." |
| `email_with_address` | "We emailed your message to <Vendor>. They have since left Cire, but can still reply to that email." |
| `email` | "We emailed your message to <Vendor>. They have since left Cire." |
| `email_unsure` | "We tried to email your message to <Vendor>, but we can't tell whether it arrived. They have since left Cire." |
| `nothing` | "<Vendor> left Cire before your message reached them." |

**Fails if** (dom tests)

- any of the six rows says another row's words, or a chat Zap has lost says that someone deleted an account;
- a thread left open in a tab loses its messages on the refusal, or says that someone deleted an account;
- a closed enquiry offers a reply, a move or "They can reply once they subscribe";
- a listing without photos or packages (an older API) shows an empty section or throws;
- a package without a price shows one, or its kind;
- a vendor whose listing has gone offers "Enquire".

**Check:** `bun run --cwd cire/host test:run`, `typecheck`; the browser tier outside the sandbox, once with `Verdana` first in `tests/test-support/fonts.ts`, then restored; the screens rendered at 390, 834 and 1440 px, light and dark, saved for the pull request: a grid with and without covers, an opened listing, the six closed threads.

### Task 8: the flow, the pages and the notice

**Files:** new `tools/e2e/tests/flows/cire-vendor-listing.flow.ts`; the wiki and notice files listed above; the changeset.

The flow holds its sessions with `holdOrganiserSession`, so it spends no sign-in, and writes its own organisation, membership and wedding as `cire-vendor-every-plan.flow.ts` does. It makes its photos in the test: two small PNGs of different colours and a text file named `third.png`.

| Step | Checks | Branch it reaches |
|---|---|---|
| The admin saves a first listing with one package at A$1,200 | 200; the photos section opens | insert, packages |
| Adds the two pictures and the text file | 201, 201, 415; the message names `third.png` | add, wrong type |
| Moves the second picture first and describes it, then saves the form | 200 three times; the save's answer and a fresh read both keep the order and the words | order, describe |
| The couple opens Browse | the card's picture has loaded and is the second one | cover, image route |
| Opens the listing | two photos; "From A$1,200.00" | showcase |
| Writes to the vendor, who answers | the thread holds both messages | |
| A member's own `DELETE` and `POST` | 403 `forbidden` twice | admin gate |
| The admin deletes the listing | one question; 200; no row of the listing in `directory_vendors` or the four tables that go with it; the enquiry is `closed`; the couple's vendor row stays | delete |
| A colleague's form, opened before the delete, is saved | 409 `listing_gone`; still no listing | stale save |
| The picture's address is asked for again, with `cache: "no-store"`, since a browser may keep a picture for an hour | 404 | image route |
| The couple, whose thread was open all along, replies; then opens it afresh | the messages stay, the words above, no reply box, both times | stale tab, closed thread |
| Browse again | the listing is not there | |

The E2E stack has no Images binding, so the flow proves the routes and the screens and never the transformation; Task 2's tests do that.

It writes `results.json` and one picture a step where the screen changed, as every flow does.

**Pages** (`write-wiki` first): `cire-vendors.md` gets the two tables, the routes, "Deleting a listing" and what `closed` means; `data-map.md` the photo, package, monthly count and object rows, the cached copies and the deletion record; `retention.md` the listing's row, which loses its TODO; `backup-dr.md` the new kind in its three lists and the runbook's kinds; `dsar.md`, `access-control.md`, `scope-matrix.md` where they name the listing or its routes; `free-tier-limits.md` what photos add to R2 and Images: two objects and at most 1,000 transformations a month, 72 for one organisation, beside the picker's 2,500, which leaves invitations 1,500 of 5,000; `cire-registry.md` the same split; `subprocessors.md` and `dev-environment.md` the new binding and its ids. `cire-vendors.md` also says that the clean-up holds and warns the operator when many pictures lose their rows in one day, which one deleted listing can cause while Cire holds few; and that it compares one total across every kind of picture. **The vendors' notice** gains the photos and packages under "Your listing", who sees them, that Cire keeps only a resized copy without the details a photo file can hold, such as where it was taken, that an admin can delete the listing in the portal and what that removes and leaves; its date moves to the day of the change. The hosts' notice changes only if a line in it is no longer true.

**Changeset:** what a vendor and a couple can now do, in two sentences.

**Check:** `lsof -nP -iTCP:4000 -sTCP:LISTEN` prints nothing, then `bun run test:mutation --changed` in `cire/api`, `cire/vendor`, `cire/host` and `cire/ui` leaves no surviving mutant unexplained; `bun run test:e2e` with only this flow and `cire-vendor-every-plan` selected passes; `bun run lint` and `bun run fmt:check` are clean; `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh` is satisfied.

## Deploy

Two migrations: three new tables, and triggers that hold a listing's state and an enquiry's status. Nothing to back-fill. One new rate limiter binding, declared by the cire stack on both tiers. No secret, no owner step before the release. The API answers old portals as before; a portal deployed first shows no photos until the API follows. The replay must run on an API that knows the new kind, as `backup-dr.md` already says of every kind.
