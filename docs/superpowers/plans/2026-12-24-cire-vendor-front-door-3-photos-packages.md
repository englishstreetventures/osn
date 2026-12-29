# Cire vendor front door 3: photos, packages and deleting a listing

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-24-cire-vendor-front-door-design.md`, section 3, except the public page. **Order:** after phase 2, and after pull request #3106 merges, since both change how a listing is saved.

**Scope:** an admin adds up to 12 photos and 6 packages to a listing and can delete the listing. Directory cards show the cover photo.

**Files**

- `cire/db/src/schema.ts` and a migration: `directory_vendor_photos`, `directory_vendor_packages`
- `cire/api/src/services/directory.ts`, `invite-assets.ts` (`storeAsset` files keys by wedding today), `asset-reconcile.ts`, `routes/vendor-portal.ts`, a route that serves a listing's photos to signed-in couples
- `cire/vendor/src/components/ListingEditor.tsx`, the host portal's directory cards
- `wiki/cire/cire-vendors.md`, `wiki/compliance/data-map.md`, `retention.md`, `cire/landing/src/pages/privacy/vendors.astro`

**Global Constraints**

- 12 photos of up to 5 MB each, JPEG, PNG or WebP, with the type read from the file's own bytes. 6 packages. Photos and packages are free.
- An admin alone changes them.
- `asset-reconcile.ts` reads the photo keys in the same pull request that first stores one. Without that, the daily run deletes every vendor photo.
- Deleting a listing removes its photos, packages, categories and claims. Couples keep their own vendor rows and past enquiries.
- The screens go to a `designer`, and the owner sees them rendered.
