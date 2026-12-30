# Customer support, phase 5: production

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-30-customer-support-design.md`. **After:** phases 1 to 3 merged; phase 4 when #2471 allows.

## Scope

- Production declarations: `musubi-support-production` and `musubi-support-db-prod`, their entries in `PRODUCTION_ADOPTIONS`, the surface's production job and smoke check, and the `SUPPORT` bindings on osn-api and cire-api.
- The inbox on `support.musubi.social`, behind Access on the production account.
- Both sending domains added to Cloudflare's email service. Before that, find out from Cloudflare's domain page whether it can share a domain with Resend and with the mailboxes' records; the pages read on 2026-12-30 do not say. A subdomain is the fallback.
- The privacy notices of Cire, its guest notice and Musubi, the terms where they name the support address, and a change notice to account holders if `wiki/osn/change-notices.md` calls for one.
- Compliance pages: data map, retention, sub-processors, access control, data requests, backups. A restore of the support database brings back tickets deleted since; say how they go again.
- The audit record of the owner's actions: before the first production release, an answer, a group's answer, a close, a delete and a cleared alert each write a row in the same batch as the change. It holds the action, the ticket's or limit's id, the time and the operator, and none of the ticket's words, and outlives a deleted ticket. The retention page says for how long.
- Production reads no secret's value when it deploys, so a badly shaped Access team shows only when the inbox is opened. The owner opens `support.musubi.social` and sees the inbox before `SUPPORT_ENABLED` goes on.
- The switch: `SUPPORT_ENABLED` to `"true"`, last, in a pull request of its own or a commit the owner can hold.

## Files it touches

`musubi/support/` (one table and its migration, and each of the owner's writes), `musubi/infra/{alchemy.run.ts,src/declaration.ts}`, `cire/infra/src/declaration.ts`, `shared/infra/src/{production-sites,secrets/inventory}.ts`, `osn/api/wrangler.toml`, `cire/api/wrangler.toml`, `.github/workflows/production-release.yml`, `scripts/{deploy-surfaces,smoke-check}.ts`; `cire/ui/src/guest-privacy-notice.astro`, `cire/landing/src/pages/`, `musubi/landing/src/pages/`, `musubi/social/src/pages/PrivacyPage.tsx`; `wiki/compliance/`, `wiki/shared/production-deploy.md`.

## Global Constraints

- The notice wording goes to the owner before it merges, and the pull request opens as a draft that waits for it.
- Help is not shown on production until the notices are live and the inbox opens for the owner alone.
- No agent reads the production database.
- The support address stays on the terms pages.
- No paid plan is bought. Sending uses the 3,000 emails a month that Workers Paid includes.

## Owner actions it needs

Turn on Zero Trust on the production account and make the Access application (free for up to 50 people); verify your address there; add the two sending domains; confirm that `support@` on both domains is a mailbox you read; create the Worker and database the release adopts, if the release still needs them made by hand; set the three inbox secrets; open the inbox and see it before support is switched on; approve the notices and the release.

## Place in the order

Last.
