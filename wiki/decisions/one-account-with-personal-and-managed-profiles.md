---
title: "One account per person, with personal and managed profiles in OSN"
tags:
  - decision
  - osn
  - identity
  - social-graph
related:
  - "[[identity-model]]"
  - "[[social-graph]]"
  - "[[oidc-provider]]"
  - "[[authorize-ui]]"
  - "[[verified-identity]]"
  - "[[account-deletion]]"
  - "[[zap]]"
  - "[[pulse]]"
  - "[[decisions/README]]"
  - "[[deferred-decisions]]"
last-reviewed: 2026-12-23
---

# One account per person, with personal and managed profiles in OSN

**Decided by the owner on 2026-12-09; the rules for personal profiles decided on 2026-12-10 and 2026-12-11, and Cire's on 2026-12-23. Built in part.** [[identity-model]] describes what runs today: one account owns up to five profiles, the profile made at sign-up is the main one for good, and osn-api records which app is on for which profile. This page records the whole model. The open points are in [[deferred-decisions]] under Platform.

## The decision

| Thing                                                           | What it is                                                                                                                                                                             | Where it lives                                                                                                            |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Account**                                                     | One per person: sign-in, passkeys, sessions, verified identity                                                                                                                         | OSN                                                                                                                       |
| **Main personal profile**                                       | The profile made at sign-up. It stays main for the account's life and cannot be deleted except by deleting the account                                                                 | OSN, managed in Musubi                                                                                                    |
| **Other personal profiles**                                     | Up to four more, five in all with the main one. Each has its own handle, name and avatar, and is enabled for an app on its own                                                         | OSN, managed in Musubi                                                                                                    |
| **Managed profile** (kind `creator`, `business` or `community`) | Today's organisations, recast. An account owns up to five (succession can temporarily exceed five). A managed profile is a full actor: it follows and follows back, messages and hosts. Its members switch into it to act as it | OSN, because a managed profile crosses apps (an organisation hosts on Pulse, posts on a social app and has a Zap address) |

"Profile" is the product word for every row but the first. In code the profiles are `entities` with a `kind` (`person`, `creator`, `business`, `community`); each personal profile is one entity of kind `person`. Creator, business and community profiles together are **managed profiles**: people manage them and act as them. "Public profile" is not used, since on social apps it means any profile anyone can see. The UI names each managed profile by its kind ("creator profile", "business profile", "community profile"). All three kinds exist at launch, and the owner can change a profile's kind later.

**Handles.** Every profile, personal or managed, has one handle in OSN's single namespace, the same in every app.

**Ids.** First-party apps see one stable id per profile: each personal profile keeps its `usr_` id, and a managed profile keeps its organisation's id, in every first-party app. Third-party OIDC clients keep the per-client `sub` they get today ([[oidc-provider]]). The account's id stays inside OSN; an app keys whichever profile signed in.

**Managed profiles are opt-in per app.** Every app accepts personal profiles; a person signs in to Cire as their main one. Managed profiles are opt-in per app, so an app such as Pulse or Cire can take business profiles for hosts and vendors without taking creator or community ones.

## Apps are enabled per profile

- **An app is enabled for a profile, not for an account.** Each profile has a list of the apps it is enabled for, and an app holds rows only for profiles enabled for it (plus any rows kept until user action after an app is turned off, below). Only the profile's owner can enable an app for a profile — through `/authorize` or by accepting an invite. Direct in-app actions (seating a Cire co-host, adding to a Zap chat) target only profiles already enabled for that app. Musubi (`osn-api`) is the always-on control plane and is not turned off per profile.
- **Cire is for the main profile alone.** No other personal profile can turn it on, so its sign-in never asks which profile. Its vendors come as business profiles.
- **The sign-in chooser.** First-party apps skip the chooser only when the account has one personal profile in all (or one profile enabled for the app and no `prompt`). With two or more personal profiles and none enabled, a first-party app's chooser starts pre-selected on the main profile; a third-party app's starts with none ticked, so it learns a profile only by the person's choice. When two or more profiles are enabled for an app, the chooser shows at every sign-in and `prompt=none` fails closed (`account_selection_required`). Continuing with a profile enables the app for that profile only. The chooser labels switching accounts "Use another account", and offers "Add another profile" when showing only the profiles already enabled for the app. This is the account and profile screen of `/authorize` ([[authorize-ui]]), and the same choice in the Swift sign-in packages (`OSNAuth`, `OSNKit`) that Pulse on iOS uses.
- **Musubi lists each profile's apps** and can turn one off. Turning an app off sends that app a notice from OSN, ends the profile's sessions and sign-in codes there, and leaves the rest to the app: it erases what it can, and holds anything that needs the person's choice (a Cire wedding the profile owns alone) until they next sign in. Turning Zap off removes only `(zap, profileId)` rows and leaves `(pulse, profileId)` or `(cire, profileId)` chats intact.
- **Each app decides how a person changes profile:** sign out and sign in again through the chooser, or a switcher of its own (the shared profile library). A switcher lists only the profiles enabled for that app. Apps that sign in through `@shared/rp-auth` (Pulse on the web, Cire) need a session that holds several profiles before they can offer one.
- **Tokens and BFF sessions name the app.** For Bearer and native clients, OSN mints an access token with an audience for one app, only for a profile enabled for that app, and each app accepts only its own audience. For BFF web apps using `@shared/rp-auth` (Cire, Pulse web), the app's opaque session cookie holds the consented `(personal, managed)` actors, enforced at `/authorize`, by live ARC membership checks, and by OSN back-channel revocation. Every new per-app and acting audience is added to `RESERVED_OIDC_CLIENT_IDS` ([[oidc-provider]]) and rolled out verifier-first. `osn-api` admits its personal audience on account routes and acting audiences only on explicit graph and organisation actor routes. OIDC links are kept per profile and client, so turning one profile off ends that profile's link and leaves the others.
- **What an app may learn.** An app that holds several of one account's profiles can link them: one sign-in session and one switcher sit behind all of them. First-party apps may link only the profiles enabled for them — OSN never discloses un-enabled profiles of the account except during full account deletion and export (and an un-enabled member's personal profile id in `act` solely for audit and membership when the person consents to act as a managed profile). Pulse onboarding moves to per-profile accordingly. Cire's guest links stay one per household and account, and its "Remove my Cire data" takes the main profile's data, which is all an account has there. A third-party app can link only the profiles the person enabled for it. Other people never learn from OSN which profiles share an account.
- **Onboarding is per profile.** Each profile goes through an app's onboarding when it is first enabled there.

## Personal profiles

- **Five per account**, the main one included (`accounts.max_profiles`).
- **The main profile** is the one made at sign-up. It cannot be changed, and it cannot be deleted except by deleting the account.
- **Deleting another personal profile works like deleting an account**, scoped to that profile: a passkey step-up without the 72-hour provenance hold (the seven-day window is the cooldown), a preview, an export and a seven-day window in which the profile can do nothing but be kept (restoring takes an `account_restore`-style step-up, while the account stays on an ordinary session for its other profiles), then a notice to **every** first-party app regardless of current enablement (matching [[account-deletion]], so rows held after turning an app off and Zap's shared backend are never orphaned), and the hard delete once every app has answered. Third-party apps get nothing, as at account deletion; the profile's links and tokens end. A profile that owns an organisation cannot be deleted, as today, and profiles pending deletion are excluded from organisation succession so a locked profile cannot inherit ownership mid-window. Cire follows the account-deletion contract: require a `delete` answer at request time for any wedding the profile owns alone, and guarantee fan-out erasure finishes at Day 7 (deleting any wedding left without another owner during the window). An account deletion that starts during the window pauses and absorbs the pending profile deletion; cancelling the account deletion returns that profile to its own window.
- **A switcher's groups:** "You" (the main profile, then the other personal profiles enabled for this app) and the managed profiles you belong to.

### The graph

- **Nodes** are profiles; the kind says whether a node is a personal or a managed profile.
- **Connections between personal profiles are OSN's**, as today: a request, then a mutual connection, that every app reads (Pulse's friends-only events and close friends, Zap's chat-add consent, Cire's block check).
- **Follows are each app's own.** A follow is directed. Following a managed profile on Pulse for its events is a Pulse follow only and never makes you follow it on a social app. A social app that wants one-way follows between people keeps those itself.
- **Apps report each follow to OSN as its current state**: (app, from, to, yes or no, as of T). OSN keeps the newest T for each edge and keeps a "no" as a record, so a late "yes" cannot bring back an edge that was removed. Each (app, profile) has a "cleared at" time: leaving an app, turning it off for a profile, or deleting the profile or the account sets it, and any report older than it is ignored. Clearing a profile with many edges runs as a job that resumes. Reports are capped per app, and the follower must be enabled for that app.
- **OSN never exports the graph.** An app asks OSN for suggestions, limited to profiles enabled for that app, and gets profiles back, not edges. Only first-party apps may ask. Three settings in Musubi, for each profile and app, all on by default and stated in the privacy notice: "use my follows from other apps to suggest people to me", "let my follows here feed suggestions elsewhere", and "let people who follow me elsewhere find me here". Each suggestion says why, and links to the setting.
- **Suggestions split by node kind:** connections between personal profiles feed "people you may know"; follows of managed profiles feed "accounts you might like". OSN knows which profiles share an account but never uses that in a suggestion.

### Managed profiles

- **Membership is by personal profile.** A managed profile invites a personal profile; the person accepts. Every member can leave. A personal profile that has blocked the managed profile, or its inviter, cannot be invited.
- **Acting as a managed profile** happens from the personal profile that is the member. The member personal profile does not need to be enabled for the app to act as a managed profile there — the app sees `act` only for audit and membership, with no personal rows or personal access for that profile. If two personal profiles of one account belong to the same managed profile, OSN picks the higher-privilege role automatically (tie-break: main profile, else oldest membership, then lowest id). For Bearer and native clients, the app's token carries the managed profile's id as `sub` and that personal profile's id in an `act` claim (RFC 8693), under an acting audience of its own for that app; BFF `@shared/rp-auth` apps hold consented `(personal, managed)` actors in their session and check membership over ARC. OSN's account routes (passkeys, sessions, account deletion) refuse any token that carries `act`.
- **Membership changes reach the apps:** OSN tells each app when a member is removed, a role changes, ownership passes or the managed profile is deleted, as it tells apps when sessions end. A write that needs a role checks membership with OSN at the time, as Cire does today.
- **Handing over:** the owner can transfer a managed profile to any member personal profile — another of the owner's own personal profiles included — with step-up and the receiver's accept. A creator profile is deleted at its owner's account deletion unless the owner named a successor (updating the `passes_when_it_can` law in [[account-deletion-laws]]); business and community profiles pass on as organisations do today.
- **Consent per app:** `/authorize` releases each managed profile separately ("Let Pulse act as @band"), so an app learns only the memberships the person allows.
- **Limits:** five **owned** managed profiles per account (succession can temporarily exceed five), counted apart from the five personal profiles; rate limits count the acting personal profile (`act`) as well as the managed profile (`sub`), not the account.

### Blocks

- **A block names a profile**, as today: it stops the blocked profile reaching the profile that made it, and nothing else. Blocks stay strictly per-profile with no automatic sole-member managed-profile coverage (a blocker blocks a managed profile directly if it reaches out), avoiding both a sole-membership oracle over private member lists and the two-profiles-same-account loophole.
- A block made while acting as a managed profile belongs to the managed profile and shows in its block list, with the acting member recorded.

### Messaging

[[zap]]'s backend is shared by every app. A chat participant is an **address**: an app and a profile id. Each address has its own Signal identity keys, so two addresses of one account cannot be linked through their keys.

- At launch, one Zap address per personal profile enabled for Zap, plus one per managed profile.
- A managed profile's address gives each member's device its own keys, rotated when a member leaves. The person writing to it sees "Read by @band's team".
- The Zap app is an inbox for the account. Linking another app's addresses to it is opt-in per app. The inbox labels each thread with the address it came to, locks the reply to that address, and keeps previews for profiles other than the main one off the lock screen unless the person turns them on.

### Acting as a profile, in every app

- Which profile you act as is held per app and per tab, never shared between tabs.
- Every control that writes names the actor ("Post as @band"), and a bar stays on screen while you act as a managed profile.
- A link about a managed profile carries its id; a member who opens it is offered "Switch to @band".
- The shared profile library ships the switcher and the actor label as components, so every app looks the same.
- Each switcher row's accessible name includes the kind ("@band, creator profile"); the menu button reads "Acting as @band"; the page title changes on a switch.

### Verified identity

One verified account per real-world identity. People may keep other accounts, unverified.

- **Every personal profile of a verified account shows "Identity verified".** Which attributes each profile presents to a relying party (an age, say) is still open ([[deferred-decisions]]).
- An **age check** (an estimate, or an ID showing only the age) identifies no one and is allowed on any account. Its label is "Age confirmed".
- **Identity verification** matches a keyed hash of the document. A match on a keyed hash of the normalised legal name and date of birth alone never refuses: two people can share both. It sends the person to "sign in to your other account" or to review.
- Every refusal reads the same, whatever the cause, so a refusal does not tell the person holding a document which accounts exist.
- Moving verification to a new account needs a fresh document check. The old account gets a security event and an email, and keeps what verification unlocked for a grace period.
- "Identity verified" never marks a managed profile. A managed profile shows "Run by a verified person" when its owner account is identity-verified, or nothing, until business verification exists.

The design this extends is [[verified-identity]].

## Why

- **Joining an app by account, while the account had several profiles, made every app solve a problem most apps do not have.** One profile's leave of Pulse closed the account's enrolment while another profile still used Pulse (englishstreetventures/osn#2726), and when one profile is deleted OSN tells only Cire, best effort, to end that profile's sessions and delete its guest links ([[sessions]]); Pulse and Zap hear nothing (englishstreetventures/osn#2768). Enabling each app per profile, and deleting a profile the way an account is deleted, gives each app one record per profile it holds and a notice when that profile goes.
- **Personal profiles belong in one place.** Kept in each app, a second persona would need its own handle, its own deletion in every app that wanted one. Kept in OSN, a person makes a profile once, gives it one handle, and enables it wherever they like.
- **Public identities need to cross apps,** and organisations already have what a creator needs: a handle in the same namespace as accounts, roles, succession at deletion and billing.
- **The cost we accept.** An app that offers several of a person's profiles can link them, and keeps records per profile for as long as it does. The main profile keeps the simple case simple: an app that never offers another profile sees one profile per person.
- **It is close to the model people know.** Instagram allows several accounts per person and switching between them. Meta Verified verifies at most one Instagram and one Facebook profile per Accounts Center, under the name on the ID; OSN instead marks every personal profile of the one verified account, since one person stands behind all of them.

  _Checked 2026-12-09 — Meta's help pages on additional Facebook profiles, Meta Verified eligibility and Instagram account switching, and Meta's Authentic Identity Representation standard._

## The alternatives

| Option                                                                                                            | Why not                                                                                          |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Keep today's model** (apps joined by account, any profile signs in)                                             | Each app tracks which of an account's profiles use it, and only Cire hears of a single profile's deletion |
| **One personal profile per account, alts only in the apps that opt in** (decided 2026-12-09, replaced 2026-12-10) | Each app that wants personas builds them again, with its own handles and deletion                |
| **One personal profile per app at a time** (picking another replaces it)                                          | No switcher for personal profiles in any app                                                     |
| **Profiles only in apps** (no managed profiles in OSN)                                                            | A public identity could not cross apps; an organisation would rebuild itself in every app        |

## Order of the work

Musubi has not launched. First-party apps keep the ids they store. Cire launches before Musubi, so the work that touches Cire comes first:

1. Organisation invites, accepts and leaving (Cire's vendor teams), before organisations become managed profiles. Built: [[identity-model#Organisation Invites]].
2. Personal profiles in Musubi, with a main profile and apps enabled per profile (immediately blocking changing or deleting the main profile, and gating or disabling immediate `POST /profiles/delete` for other profiles until Step 3's safe single-profile deletion lands; Cire host reads the signed-in profile's id); then organisations become managed profiles (Cire's vendors become business profiles, ids unchanged).
3. A session for `@shared/rp-auth` that holds several profiles and consented `(personal, managed)` actors, the acting token for Bearer and native clients and membership notices (Cire's vendor workspace), blocks by profile (Cire's host invitations), the shared profile library (Cire's vendor switcher; its organisation picker links to Musubi's `/organisations`, `cire/vendor/src/components/OrgPicker.tsx`), and deleting one personal profile.
4. Follows reported to OSN, suggestions, and the Zap address model, which touch no Cire code.

## When to revisit

- An app needs a persona that exists only inside it.
- People ask for more than five personal profiles.
- A regulator or partner requires a stronger rule than one verified account per identity.
