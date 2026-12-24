# Phase 4: turning an app off, with Cire

Status: outline

**Goal** — Turning Cire off for one profile signs it out at once and erases its Cire data seven days later, and leaves the account's other profiles alone.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md` §Turning an app off, §Cire (guest links). Part of #2778.

**Place in the order** — fourth, after phases 2 and 3. Phase 8 adds Pulse and Zap to the same notice.

## Scope

- osn-api: `app_off_notices`, the batch that turns an app off, the background send, the cron steps, `app_erasing`, and the batch that turns it back on. Only an app whose handler exists is sent anything: a flag on its entry in `services/deletion-apps.ts`, on for Cire alone in this phase. For Pulse and Zap, turning off stays a plain revoke until phase 8.
- Cire: `POST /internal/app-off` under an ARC token with scope `app:off`. `sign_out` ends the profile's sessions as `revokeAllForProfile` does. `erase` runs the removal behind "Remove my Cire data" for the one profile, skips each live wedding it owns alone, and writes the same deletion record that removal writes.
- Cire's guest links are unique on (`family_id`, `osn_profile_id`); the check in `services/account-link.ts` follows. The test DDL in `cire/api/src/db/setup.ts` follows too.
- "Remove my Cire data" takes the signed-in profile alone, which must be among the step-up answer's `profile_ids`.
- Musubi: an app that is off shows the date its data goes and "Turn back on".
- `connection_revoked` no longer goes through the shared-secret route for Cire. The other triggers there stay.

## Files

`osn/db` schema and migration; `osn/api/src/services/` (a new `app-off.ts`, `deletion-apps.ts`, `auth/oidc.ts`, `account-erasure.ts`), `osn/api/src/index.ts` (cron), `osn/api/src/metrics.ts`; `cire/db` schema and migration; `cire/api/src/routes/` (a new `internal-app-off.ts`, `organiser-account.ts`, `account-link.ts`), `cire/api/src/services/account-link.ts`, `account-erasure.ts`; `musubi/social/src/components/ConnectedAppsSection.tsx`; `cire/host/src/components/RemoveCireData.tsx`; `wiki/osn/account-deletion.md`, `wiki/cire/cire-auth.md`, the compliance pages for retention and data.

## Global Constraints

- Signed out at once; erased from seven days on, and only while the app is still off.
- `app` and `profileId` are the notice's key; a second delivery changes nothing.
- `erasing_at` is set by a guarded write before the first erase call, and turning the app on is refused with 409 `app_erasing` while it is set.
- No live wedding is left without an owner (`cire/api/laws/account-deletion/LAWS.bend`, unchanged).
- The cron stays inside the D1 query budget of its tier (`wiki/shared/d1-limits.md`).
- No step reads a production database; each migration settles the rows itself (`AGENTS.md` §Standing rules, Production data).
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page. A mock of a client returns every field of its type.

## Prove

- End to end: turning Cire off signs the profile out of the host portal; turning it on again inside the week keeps its seat.
- Two profiles of one account each link their own seat in one household; removing one profile's data leaves the other's.
- The erase holds a wedding the profile owns alone, and takes its seat on a shared one.
- A lost answer, a second delivery, a turn-on between the two steps, and a turn-on during an erase.
