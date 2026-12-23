# Phase 2: one record per profile and app

Status: outline

**Goal** — osn-api holds one record of which app is on for which profile, and `/authorize`, the code exchange and Musubi's revoke read and write it per profile.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md` §The record, §Signing in through `/authorize`. Part of #2778.

**Place in the order** — second, after phase 1 has merged: the migration turns apps on for the main profile, which phase 1 fixes. Every later phase reads this record.

## Scope

- `profile_apps` and `oauth_clients.app`, with the migration in the spec's three steps. Seeds set `app` for Cire's client and for the E2E Pulse client.
- `prepareAuthorization`, `completeAuthorization`, `recordConsent`, `revokeConsent`, `listConsents` and `exchangeAuthorizationCode` follow the spec's table, `account_selection_required` included. The existing authorize page draws the chooser as it draws `select_account` today; its new states are phase 3.
- `GET` and revoke of connections carry the profile: `revoke({ clientId, profileId })`. Revoking deletes that profile's unspent codes for the client.
- `deleteProfile`, the hard delete and the account export use the new table. The export lists apps per profile.
- Phase 1 has Cire end the sign-ins of every profile on an account when the one deleted held the account's only Cire consent. With a row per profile that is no longer needed: remove it, and `deleteProfile`'s report of the consents it took.
- `revokeCireOrganiserSessions` finds out whether an account has used Cire from `profile_apps`, off rows included, and still ends the sessions of every live profile.
- `oauth_consents` gets an index that starts with `profile_id`.
- `oauth_consents` and `app_enrollments` stay in the database. Nothing in osn-api reads `oauth_consents` after this phase. `app_enrollments` and the `/internal/app-enrollment` routes stay as they are for Pulse until phase 8.

## Files

`osn/db/src/schema/index.ts`, a new migration and its test; `osn/api/src/services/auth/oidc.ts`, `services/profile.ts`, `services/account-erasure.ts`, `services/account-export.ts`, `services/cire-organiser-revoke.ts`; the connections route; `osn/client/src/connections.ts`; `musubi/social/src/components/ConnectedAppsSection.tsx` (the call only); `musubi/infra/src/seeds.ts`; `tools/e2e/src/seed.ts`; `wiki/osn/oidc-provider.md`, `wiki/osn/identity-model.md`, `wiki/osn/sessions.md`, `wiki/compliance/data-map.md`.

## Global Constraints

- Unique on (`profile_id`, `app`). `app` is `pulse`, `zap`, `cire` or a third-party client id.
- The migration turns apps on for the main profile and for no other.
- The Worker being replaced must keep working on the new schema: no column or index of `oauth_consents` or `app_enrollments` changes here, beyond the index §Scope adds.
- Third-party clients keep today's `sub` and today's consent screen.
- No step reads a production database; each migration settles the rows itself (`AGENTS.md` §Standing rules, Production data).
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page. A mock of a client returns every field of its type.

## Prove

- The migration over accounts with several profiles, a live consent, a revoked one, an open enrolment, both for one app, and an account inside its deletion window.
- Every row of the spec's `/authorize` table, for both kinds of client.
- Two profiles of one account hold the same app; revoking one leaves the other's codes and sign-ins.
