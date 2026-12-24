# Cire vendor front door 4: the public page

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-24-cire-vendor-front-door-design.md`, section 3 (the page) and "Trader rules and privacy". **Order:** last; it shows what phase 3 stores.

**Scope:** an admin picks a name and publishes a page at `cireweddings.com/vendors/<name>`. A visitor signs up free and lands on the enquiry.

**Files**

- `cire/db/src/schema.ts` and a migration: `page_slug`, `page_published_at`, and old names with the day each is freed
- `cire/api`: `GET /api/vendors/:slug`, public photos for a published listing, publish and rename
- `cire/landing/astro.config.mjs` (fully static today), `src/pages/vendors/[slug].astro`, `cire/infra/src/declaration.ts`
- `cire/vendor/src/components/ListingEditor.tsx`; the host portal's sign-in return to one vendor
- `wiki/compliance/dpia/dsa-trader-traceability.md` (new), `wiki/compliance/scope-matrix.md`, `wiki/cire/cire-vendors.md`, `cire/landing/src/pages/privacy/vendors.astro`

**Global Constraints**

- The page is off until an admin publishes it, for listings that exist now too.
- The public route never returns the email or phone number. An unpublished, draft or unknown name answers the same 404.
- Cached for one minute. A changed name redirects for 90 days, then is free.
- The trader assessment is written before the pull request merges. If it finds the rules apply, publishing waits for the fields they need.
- The owner sees the page rendered, on a phone and a desktop, before it merges: the pull request opens as a draft.
