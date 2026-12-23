# Phase 8: Pulse and Zap per profile

Status: outline

**Goal** — Pulse and Zap hold a profile's data for that profile alone, take the notice that they were turned off, and osn-api drops the account-keyed tables.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md` §Turning an app off, §The record (Migration). **Closes #2778**, so this phase checks each line of its Done when.

**Place in the order** — last, after phases 4 (the notice), 5 (`/internal/app-profiles`) and 7.

## Scope

- Pulse: `POST /internal/app-off`. `erase` removes one profile's data in calls that may answer 503 `not_finished`, since Pulse's sweeps run only on its local host (#644). Onboarding is keyed by profile; its migration copies an account's row to each profile the account has in `pulse_profile_accounts`. `pulse_profile_accounts`, `pulse_enrollment_notices`, the last-profile rule, the join and leave calls and `DELETE /account` go. #2764 is closed as no longer needed.
- Zap: `POST /internal/app-off`. `sign_out` answers `{ ok: true }`, since Zap holds no sessions. `erase` takes the profile out of `dm` and `group` chats of `class` `c2c`. Starting or adding to such a chat refuses a profile without Zap, through `/internal/app-profiles`.
- osn-api: Pulse and Zap take the notice; `/internal/app-enrollment/{join,leave}`, `services/app-enrollments.ts`, `$.enrollments` in the restore record, `app_enrollments` and `oauth_consents` go. The migration first turns off any `profile_apps` row whose old consent has `revoked_at >= enabled_at`. With `oauth_consents` go the export's `oidc_consents` section and the two deletes of the table, in `deleteProfile` and the hard delete.

## Files

`pulse/db` and `osn/db` schemas and migrations; `pulse/api/src/services/{enrollmentNotices,accountErasure,onboarding}.ts`, `lib/osn-bridge.ts`, `routes/{account,onboarding,internal}.ts`; Pulse web's `OnboardingGate.tsx`; `zap/api/src/services/{chats,consent}.ts`, `zap/api/src/routes/internal.ts`; `osn/api/src/services/{account-erasure,deletion-apps}.ts`, `osn/api/src/routes/internal-account.ts`; `tools/e2e/src/seed.ts`; `wiki/pulse/pulse.md`, `wiki/osn/account-deletion.md`, `wiki/osn/identity-model.md`, the compliance pages.

## Global Constraints

- The old tables are dropped only once a production release carrying phase 2 has run, or the Worker being replaced fails on every sign-in. Check the release before merging.
- A restore record that still holds `$.enrollments` is read without error.
- Zap leaves event chats (`type` `event`) and enquiry chats (`class` `c2b`) alone.
- #502 reads the interests stored with Pulse's onboarding.
- No step reads a production database; each migration settles the rows itself (`AGENTS.md` §Standing rules, Production data).
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page. A mock of a client returns every field of its type.

## Prove

- Turning Pulse off for one profile ends its sessions and codes and sends Pulse the notice; the account's other profile still signs in.
- A second profile goes through Pulse's onboarding.
- Turning Zap off leaves the profile's event and enquiry chats.
- Zap refuses to add a profile without Zap.
- Cancelling an account deletion that began before this phase brings its apps back.
