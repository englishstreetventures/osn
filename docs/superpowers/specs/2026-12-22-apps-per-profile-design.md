# Personal profiles and apps enabled per profile: what #2778 leaves open — design

Issue: englishstreetventures/osn#2778 (parent #2776) · Closes on the way: #2864, #2865 · Owner decisions 2026-12-22 · Size: eight pull requests, one session each

The approved design is the decision page `wiki/decisions/one-account-with-personal-and-managed-profiles.md` and the body of #2778. This file does not repeat them. It settles the points they leave to the plan, and it says in what order the work ships.

## Goal

A person with several personal profiles chooses, app by app, which of them each app knows. The people served are those who keep, say, a work profile and a private one: today an app joins the whole account, so turning it off, erasing its data or signing in as the other profile cannot be done for one profile alone.

## Out of scope

- Deleting one personal profile with a window (#2989), organisations as managed profiles (#2779), acting as one (#2780), sessions that hold several profiles (#2990), the shared switcher (#2782).
- Third-party OIDC clients' `sub`, which stays per client.
- iOS sign-up and the rest of iOS sign-in (#793, #806).

## Approach

One record in osn-api says which app is on for which profile. Everything else reads it: `/authorize`, the code exchange, `/token`, Musubi's apps list and the apps' own checks.

Two other shapes were weighed and dropped:

- **Keep `oauth_consents` and `app_enrollments`, each re-keyed by profile.** Pulse would still hold two records of one fact, and turning it off would have to write both.
- **Let each app keep its own list of profiles.** That is what Pulse does now with `pulse_profile_accounts`, the last-profile rule and the enrolment notices, and it lost track when one profile left (#2726).

## The record: `profile_apps`

| Column | Meaning |
|---|---|
| `id` | `pap_…`, primary key |
| `profile_id` | the profile, references `users.id` |
| `app` | `pulse`, `zap` or `cire` for a first-party app; the OIDC client id for a third-party one |
| `scope` | the scopes released through `/authorize`; NULL when the app was enabled with no `/authorize` |
| `enabled_at` | Unix seconds |
| `disabled_at` | Unix seconds; NULL while the app is on |

- Unique on (`profile_id`, `app`). Turning an app on again clears `disabled_at` on the same row.
- `oauth_clients` gains a nullable `app` column that maps a first-party client to its app: `cid_cire` is `cire`, and Pulse's web client is `pulse`. A client with no `app` is keyed by its own client id.
- Musubi has no row. It is always on.
- `profile_id` cascades on delete, so a profile's rows go with it, in `deleteProfile` and in the account's hard delete. The Worker being replaced deletes a profile and knows nothing of this table; without the cascade the foreign key would refuse that delete.

**Migration.** It reads no production row by hand and settles itself:

1. For each account, the main profile gets a row for every first-party client the account holds a live consent for, with that consent's scope and time, whichever profile the consent named. For a third-party client it gets one only when the consent already named the main profile. One the person connected as another profile gets no row, and the app asks again.
2. The main profile gets a row for every app the account has an open enrolment in, unless step 1 made it. An account inside its deletion window counts the enrolments its deletion closed, whose ids are in `deletion_jobs.restore` at `$.enrollments`, so cancelling the deletion brings the app back.
3. A revoked consent becomes a row that is off, unless a row exists: for a first-party client on the main profile, for a third-party one on the profile the consent named. osn-api sends Cire a sign-out only for an account that has used Cire, and a Cire session can outlive the consent by up to seven days.

No other profile gets a row that is on. `oauth_consents` and `app_enrollments` stay in the database, because the Worker being replaced still reads them for the minutes between the migration and the deploy. Phase 8 drops both. Its migration first turns off any row whose old consent was revoked after the copy, so a revoke made in those minutes is not lost.

## Signing in through `/authorize`

"Personal profiles" is every live profile of the account. "Enabled" counts those with the app on.

| Request | Enabled | First-party app | Third-party app |
|---|---|---|---|
| no `prompt` | none, one personal profile in all | turns the app on, answers a code | consent screen, nothing ticked |
| no `prompt` | none, two or more personal profiles | chooser, main profile ticked | chooser, nothing ticked |
| no `prompt` | one | a code for it | a code for it if its scopes cover the request, else consent |
| no `prompt` | two or more | chooser | chooser |
| `prompt=select_account` or `consent` | any | chooser | chooser |
| `prompt=none` | one | a code for it | a code if its scopes cover the request, else `consent_required` |
| `prompt=none` | none, one personal profile in all | turns the app on, answers a code | `consent_required` |
| `prompt=none` | none, two or more personal profiles | `account_selection_required` | `consent_required` |
| `prompt=none` | two or more | `account_selection_required` | `account_selection_required` |

- `prompt=login` and `prompt=create`, `max_age`, a pending deletion and a missing session behave as today and are checked first.
- A first-party app that asks for more scopes than its row holds gets them with no screen, as today.
- The code exchange refuses a code whose profile has the app off.
- A chooser answer turns the app on for the chosen profile only.
- Cire takes the main profile alone, so for Cire the table is read as if the main profile were the only one. `prompt=select_account` still shows which account is signed in and still offers another account; the profile is always the main one.

## Turning an app off

The owner chose seven days: OSN signs the profile out at once and has the app erase seven days later, only if the app is still off.

**OSN holds the timer.** Turning off is one batch in osn-api: `disabled_at` is set, the profile's unspent authorization codes for that app are deleted, and a row goes into `app_off_notices`:

| Column | Meaning |
|---|---|
| `profile_id`, `app` | primary key |
| `off_at` | when it was turned off |
| `signed_out_at` | when the app answered the sign-out; NULL until then |
| `erase_after` | `off_at` plus seven days |
| `erasing_at` | when OSN began asking for the erase; NULL until then |
| `failed_at` | the last failed try, for the log |

- **Two messages, one route.** Each app serves `POST /internal/app-off` under an ARC token with scope `app:off` and body `{ profileId, step }`, where `step` is `sign_out` or `erase`. It answers `{ ok: true }`, or 503 `not_finished` when more calls are needed, as `POST /internal/account-deleted` does. A second delivery changes nothing.
- **When they go.** `sign_out` goes at once in the background and again from osn-api's six-hourly cron until the app answers. `erase` goes from the cron once `erase_after` has passed, until the app answers; then the row is deleted. This follows `organisation_billing_forgets`.
- **Turning it back on inside the week** clears `disabled_at` and deletes the notice in one batch. Nothing was erased, so nothing is restored.
- **Turning it back on while an erase is under way** is refused with 409 `app_erasing` until the app has answered. The cron sets `erasing_at` in a guarded write before its first call, so an erase never lands on a profile that is on.
- **Musubi** shows the app as off with the date its data goes, and a "Turn back on" control until then.
- **A third-party app** gets no notice. Its row goes off and its codes go, as a revoke does today.
- **Account deletion** keeps its own fan-out. The hard delete removes the account's notices with its other rows.

**What each app does on `erase`:**

| App | Erases | Holds |
|---|---|---|
| Cire | what "Remove my Cire data" erases for the main profile, the only one Cire takes: its guest links, its co-host seats, its weddings with another owner left in charge | each live wedding the profile owns alone, with its seat. It is there when the person next signs in to Cire |
| Pulse | what its account erasure removes for that one profile, hosted events included | nothing |
| Zap | its places in chats of `type` `dm` and `group` with `class` `c2c` | event chats (`type` `event`) and enquiry chats (`class` `c2b`), which other apps made |

"Remove my Cire data" in Cire's own menu acts at once, as today, on the main profile's data, which is all an account has there.

## Cire

- **Cire is for the main profile alone.** No other personal profile can turn Cire on. Vendors become business profiles in #2779, which are managed profiles.
- **Guest links** stay unique on (`family_id`, `osn_account_id`), one per household and account, as today: an account has one profile in Cire.
- **Co-host invites.** The owner chose an invite inside Cire plus an email. It copies OSN's organisation invites (`wiki/osn/identity-model.md` §Organisation Invites): a `wedding_host_invites` row, unique on wedding and profile, live for 30 days. Adding a handle whose profile has Cire on seats it at once, as today. Any other handle gets the invite and an email to its account. The person signs in to Cire, which turns Cire on for their main profile, and accepts or declines in the host portal. The handle of a profile that is not the main one gets an invite too, held by account, and the person accepts it as their main profile. A pending invite ends when its sender loses the right to send it.
- **Who has Cire on** comes from a new ARC route on osn-api, `POST /internal/app-profiles` with `{ profileIds }`, at most 50. It answers the ids that have the calling app on. The app is taken from the ARC token's issuer, never from the body. Zap uses the same route.

## Tokens

**Audiences.** One per app, plus the two that exist for an account in trouble:

| Audience | Minted for | Accepted by |
|---|---|---|
| `osn-access` | Musubi | osn-api |
| `pulse-access` | Pulse | pulse-api |
| `zap-access` | Zap | zap-api |
| `cire-access` | Cire | cire-api |
| `osn-recovery`, `osn-pending-deletion` | Musubi alone | the osn-api routes that take them today |

- `osn-access` keeps its name and becomes Musubi's own, so no live Musubi session is affected.
- An app never gets a recovery or pending-deletion token. Those sessions can only recover, or keep or delete the account, and Musubi alone has screens for that.
- #2780 adds an acting audience beside each app's own (`pulse-acting` and so on), minted by its own path. Nothing here mints or accepts one.
- The three new names go in `RESERVED_OIDC_CLIENT_IDS`, so no OIDC client can hold one as its id.

**`POST /token` learns the app from a new body field, `app`**: `pulse`, `zap` or `cire`. With no `app` it is Musubi, as today. The field is a claim the caller makes, and that is safe: whoever holds the session cookie can already mint Musubi's token, which can do more. What the audience protects against is a Pulse token that leaks being used at Zap, at Cire or on the account routes.

| Request with an `app` | Answer |
|---|---|
| names a profile with the app on | a token for it |
| names no profile, exactly one has the app on | a token for that one |
| names no profile, none or several have it on | 409 `account_selection_required`, with the account's profiles and which have the app on |
| names a profile with the app off | 403 `app_not_enabled` |
| names a profile with the app off, and `enable: true` | turns the app on, then a token |
| a recovery or pending-deletion session | 403 `session_restricted` |

Every refusal comes before the session cookie is rotated, so a refused call leaves the cookie valid. An app sends `enable: true` only when the person has just pressed something: a profile in the chooser, or the sign-in button with one profile in all. Opening an app never turns it on.

**Order.** zap-api and cire-api move to their own audience at once, since no client mints an OSN token for them today. pulse-api accepts both `osn-access` and `pulse-access` until Pulse on iOS asks for its own, then drops `osn-access`.

## iOS

Musubi and Pulse on iOS share a cookie jar and one Keychain slot for the access token. After this work:

- Each app keeps its access token in a slot of its own, and stores the id of the profile it is signed in as.
- Every renewal sends the app's `app` and the stored `profile_id`. Musubi sends neither `app` nor `enable`.
- Pulse discards the access token that passkey sign-in returns, which is Musubi's, and asks `/token` for its own.
- On `account_selection_required` Pulse shows its chooser, and on `app_not_enabled` it signs out of that profile and shows the chooser.

osn-api refuses every POST that has no `Origin` header, and the Swift package sends none, so no iOS sign-in works on a deployed tier today. #2994 fixes that and comes before the iOS phase.

## Phases

Each is one pull request, one session, cut from `main` after the one before it has merged. Cire's work comes before the audiences and iOS, and Pulse and Zap come last, by the owner's choice.

| # | Phase | Ships |
|---|---|---|
| 1 | Fixed main profile | the oldest profile is main and nothing moves it; no instant profile delete; a deleted profile's Cire guest links go with it. Closes #2864 and #2865 |
| 2 | One record per profile and app | `profile_apps`, its migration, the `/authorize` rules, consent and revoke per profile |
| 3 | The screens | the sign-in chooser, and Musubi's apps list per profile |
| 4 | Turning an app off, with Cire | the notice and its seven days, and Cire's handler, for the main profile alone; guest links stay one per household and account |
| 5 | Cire co-host invites | the invite, its email, and the refusal to seat a profile without Cire |
| 6 | An audience per app | `/token`'s `app`, the three audiences, every verifier |
| 7 | Pulse on iOS | the chooser and a profile kept across renewals. Needs #2994 |
| 8 | Pulse and Zap per profile | both handlers, Pulse's onboarding per profile, Zap's refusal, and the old tables dropped. Closes #2778 |

## Errors a person can meet

| Code | Where | What the screen says |
|---|---|---|
| `profile_delete_unavailable` | `POST /profiles/delete` until #2989 | nothing: Musubi draws no Delete |
| `app_erasing` | turning an app back on while its erase runs | that its data is being removed, and to try again in a few minutes |
| `account_selection_required` | `/authorize` with `prompt=none`; `/token` | the app shows its chooser |
| `app_not_enabled` | `/token` | the app shows its chooser |

## Testing

- End to end: signing in to Pulse web as a second profile turns Pulse on for it alone and Musubi lists it there (phase 3); turning Cire off signs the profile out, and turning it on again inside the week keeps its seat (phase 4); an invited co-host signs in, accepts and is seated (phase 5).
- D1 tier: each migration over a seeded database with several profiles per account; `deleteProfile` with foreign keys on.
- In isolation: each row of the `/authorize` and `/token` tables, each refusal, and the notice's order of writes.

## Decisions

- Data goes seven days after an app is turned off — the owner, 2026-12-22, choosing "After seven days": "OSN signs the profile out at once and tells the app to erase seven days later, only if the app is still off."
- Co-hosts not on Cire get an invite — the owner, 2026-12-22, choosing "Invite in Cire, plus email".
- Eight pull requests, Cire before Pulse and iOS — the owner, 2026-12-22, choosing "Put Pulse and iOS last", told that "any app keeps accepting any OSN token for longer".
- The migration turns apps on for the main profile alone — the owner, 2026-12-22, told that an app last used as another profile then signs in as the main one.
- A third-party app the person connected as another profile is asked about again — the owner, 2026-12-23, choosing "Ask again".
- Of a person's own profiles, only the main one can use Cire; vendors still become business profiles in #2779 — the owner, 2026-12-23: "cire should be a main profile only thing", then choosing "Main, plus business".
- A co-host added by the handle of someone's other profile gets an invite, which they accept as their main profile — the owner, 2026-12-23, choosing "Send them an invite".
- No hand-over of guest links — the owner, 2026-12-22 (#2865).
- `/token` takes the app from the body and not from a client secret — this design: a secret shipped in an iOS app is public, and the cookie is what authorises the call.
- One table in place of two — this design: a turned-off app is then one write.
- The replay of deletion records may still delete a profile that a restored database holds as main — this design. A person could delete that profile before this rule existed, and a restore must not undo it. The oldest profile left becomes main. No live route can do this.
- Leaving Pulse is done in Musubi — this design: Pulse's own `DELETE /account` (step-up `pulse_app_delete`), which has no screen, goes in phase 8.
