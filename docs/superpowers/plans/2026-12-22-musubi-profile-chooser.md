# Phase 3: the sign-in chooser and Musubi's apps list

Status: outline

**Goal** — A person picks the profile an app will know, and sees in Musubi which apps each profile has.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md` §Signing in through `/authorize`. #2778 §The sign-in chooser and §Musubi's apps list. Part of #2778.

**Place in the order** — third, after phase 2, which answers the rules this phase draws.

## Scope

- `/authorize`'s chooser: the main profile ticked for a first-party app with none enabled, none ticked for a third-party one; the profiles already enabled when there are two or more, with "Add another profile" showing the rest; "Use another account" as today. It also answers `prompt=consent`, and a third-party app with no profile on, which phase 2 leaves on today's consent screen (`reason=consent`). States 4 and 5 in `wiki/musubi/authorize-ui.md` are rewritten.
- Settings' connected apps become each profile's apps, grouped by profile, the main one first. Turning a first-party app off here is still a plain revoke; its seven days come in phase 4. Musubi itself is not listed.
- Cire is for the main profile alone (phase 2): its sign-in draws one profile and no chooser, and `prompt=select_account` shows which account is signed in and offers another account.
- The builder is `designer`.

## Files

`musubi/social/src/pages/AuthorizePage.tsx`, `musubi/social/src/components/ConnectedAppsSection.tsx`, `musubi/social/DESIGN.md`; the authorize context in `osn/client` and `osn/api/src/services/auth/oidc.ts` where a screen needs a field it does not get; a Pulse web sign-in flow in `tools/e2e`; `wiki/musubi/authorize-ui.md`.

## Global Constraints

- Continuing with a profile turns the app on for that profile only.
- The words are "Main profile" and "Add another profile".
- A new E2E section joins an existing sign-in: organiser sign-ins are capped at seven (`tools/e2e/tests/flows.test.ts`).
- No step reads a production database; each migration settles the rows itself (`AGENTS.md` §Standing rules, Production data).
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page. A mock of a client returns every field of its type.

## Prove

- End to end: signing in to Pulse web as a second profile turns Pulse on for it alone, and Musubi's list shows Pulse under it and not under the main profile.
- One personal profile: no chooser. Two and none enabled, two and one enabled, two and two enabled, for both kinds of client.
