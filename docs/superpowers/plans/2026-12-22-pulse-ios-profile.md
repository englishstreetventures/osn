# Phase 7: Pulse on iOS keeps its profile

Status: outline

**Goal** — Pulse on iOS signs in as the profile the person chose and stays that profile when its token renews.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md` §iOS. Part of #2778.

**Place in the order** — seventh, after phase 6. **It needs #2994 first**: osn-api refuses the POSTs the Swift package sends, for want of an `Origin` header. Check #2994's state before planning; if it is open, take it as this phase's first task and close it here.

## Scope

- `OSNKit`: a Keychain slot and a stored profile id per app; `TokenRefresher` sends `app` and `profile_id`. A token left in the shared slot by an older build is deleted, not read.
- `OSNAuth` and `OSNAuthUI`: Pulse drops the token passkey sign-in returns and asks `/token` for its own; a chooser for `account_selection_required` and `app_not_enabled`; `enable: true` only on a press.
- pulse-api drops `osn-access`.

## Files

`shared/swift/OSNShared/Sources/OSNKit/TokenRefresher.swift`, `KeychainAccessTokenStore.swift`, `Environment.swift`; `Sources/OSNAuth/PasskeyLoginClient.swift`; `Sources/OSNAuthUI/`; `Sources/PulseFeature/PulseSession.swift`; `osn/ios` and `pulse/ios`; `Tests/OSNKitTests/TokenRefresherTests.swift`; `pulse/api/src/lib/caller.ts`.

## Global Constraints

- Musubi on iOS sends no `app`.
- Opening an app never turns it on.
- The two apps keep sharing the session cookie jar. Only the token slot and the profile id are split.
- #793 and #806 own the rest of iOS sign-in; do not build it here.
- No step reads a production database; each migration settles the rows itself (`AGENTS.md` §Standing rules, Production data).
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page. A mock of a client returns every field of its type.

## Prove

- Pulse signed in as a second profile keeps it across a renewal, and Musubi beside it keeps its own (Swift tests; `.github/workflows/ci-swift.yml`).
- pulse-api refuses an `osn-access` token.
