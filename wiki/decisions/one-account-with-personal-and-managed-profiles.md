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
last-reviewed: 2026-12-11
---

# One account per person, with personal and managed profiles in OSN

**Decided by the owner on 2026-12-09; the rules for personal profiles decided on 2026-12-10 and 2026-12-11. Not built.** [[identity-model]] describes what runs today: one account owns up to five profiles, an app is joined by the account, and the profile a first-party app sees is the one the account signed in with. This page records the model that replaces it. The open points are in [[deferred-decisions]] under Platform.

## The decision

| Thing                                                           | What it is                                                                                                                                                                                  | Where it lives                                                                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Account**                                                     | One per person: sign-in, passkeys, sessions, verified identity                                                                                                                              | OSN                                                                                                                       |
| **Main personal profile**                                       | The profile a new app is enabled with. It cannot be deleted while the account lives. The person can make another personal profile main in Musubi; the old main can then be deleted          | OSN, managed in Musubi                                                                                                    |
| **Other personal profiles**                                     | Up to four more, five in all with the main one. Each has its own handle, name and avatar, and is enabled for an app on its own                                                              | OSN, managed in Musubi                                                                                                    |
| **Managed profile** (kind `creator`, `business` or `community`) | Today's organisations, recast. An account runs a capped number. A managed profile is a full actor: it follows and follows back, messages and hosts. Its members switch into it to act as it | OSN, because a managed profile crosses apps (an organisation hosts on Pulse, posts on a social app and has a Zap address) |

"Profile" is the product word for every row but the first. In code the profiles are `entities` with a `kind` (`person`, `creator`, `business`, `community`); each personal profile is one entity of kind `person`. Creator, business and community profiles together are **managed profiles**: people manage them and act as them. "Public profile" is not used, since on social apps it means any profile anyone can see. The UI names each managed profile by its kind ("creator profile", "business profile", "community profile"). All three kinds exist at launch, and the owner can change a profile's kind later.

**Handles.** Every profile, personal or managed, has one handle in OSN's single namespace, the same in every app.

**Ids.** First-party apps see one stable id per profile: each personal profile keeps its `usr_` id, and a managed profile keeps its organisation's id, in every first-party app. Third-party OIDC clients keep the per-client `sub` they get today ([[oidc-provider]]). The account's id stays inside OSN; an app keys whichever profile signed in.

**Managed profiles are opt-in per app.** Every app accepts personal profiles. Managed profiles are opt-in per app, so an app such as Pulse or Cire can take business profiles for hosts and vendors without taking creator or community ones.

## Apps are enabled per profile

- **An app is enabled for a profile, not for an account.** The first sign-in to an app enables it for the main profile.
- **Another profile is enabled at sign-in.** The app's OSN sign-in shows "Continue as @main" and "Use another profile"; picking one enables the app for that profile. This is the account and profile screen of `/authorize` ([[authorize-ui]]), and the same choice in `@osn/client` for apps that sign in without it, such as Pulse on iOS.
- **Musubi lists each profile's apps** and can turn one off. Turning an app off runs that app's own leave for that profile, with the app's refusals and choices; Cire's is its host data removal, with its choices for weddings the profile owns alone.
- **Each app decides how a person changes profile:** sign out and sign in again, or a switcher of its own (the shared profile library). A switcher lists only the profiles enabled for that app.
- **OSN mints an access token only for a profile enabled for the app asking for it, and the token names that app.** An app refuses a token for a profile not enabled for it.
- **What an app may learn.** An app that holds several of one account's profiles can link them: one sign-in session and one switcher sit behind all of them. First-party apps may also learn from OSN which profiles share an account, as they do today ([[identity-model#Privacy Rules]]). A third-party app can link only the profiles the person enabled for it. Other people never learn from OSN which profiles share an account.

## Personal profiles

- **Five per account**, the main one included (`accounts.max_profiles`).
- **The main profile** is the default for new apps and cannot be deleted except by deleting the account. Making another profile main moves both.
- **Deleting a personal profile works like deleting an account**, scoped to that profile: a preview, a grace period and an export, then a notice to each first-party app the profile was enabled for, which erases its rows there; a third-party app gets the manage-data link that account deletion gives it ([[account-deletion]]). A profile that owns an organisation cannot be deleted, as today. Cire refuses while the profile is a wedding's only owner.
- **A switcher's groups:** "You" (the main profile, then the other personal profiles enabled for this app) and the managed profiles you belong to.

### The graph

- **Nodes** are profiles; the kind says whether a node is a personal or a managed profile.
- **Connections between personal profiles are OSN's**, as today: a request, then a mutual connection, that every app reads (Pulse's friends-only events and close friends, Zap's chat-add consent, Cire's block check).
- **Follows are each app's own.** A follow is directed. Following a managed profile on Pulse for its events is a Pulse follow only and never makes you follow it on a social app. A social app that wants one-way follows between people keeps those itself.
- **Apps report each follow to OSN as its current state**: (app, from, to, yes or no, as of T). OSN keeps the newest T for each edge and keeps a "no" as a record, so a late "yes" cannot bring back an edge that was removed. Each (app, profile) has a "cleared at" time: leaving an app, turning it off for a profile, or deleting the profile or the account sets it, and any report older than it is ignored. Clearing a profile with many edges runs as a job that resumes. Reports are capped per app, and the follower must be enabled for that app.
- **OSN never exports the graph.** An app asks OSN for suggestions, limited to profiles enabled for that app, and gets profiles back, not edges. Only first-party apps may ask. Three settings in Musubi, for each profile and app, all on by default and stated in the privacy notice: "use my follows from other apps to suggest people to me", "let my follows here feed suggestions elsewhere", and "let people who follow me elsewhere find me here". Each suggestion says why, and links to the setting.
- **Suggestions split by node kind:** connections between personal profiles feed "people you may know"; follows of managed profiles feed "accounts you might like". OSN knows which profiles share an account but never uses that in a suggestion.

### Managed profiles

- **Membership is by personal profile.** A managed profile invites a personal profile; the person accepts. Every member can leave. A person who has blocked the managed profile, or its inviter, cannot be invited.
- **Acting as a managed profile** happens from the personal profile that is the member. The app's token carries the managed profile's id as `sub` and that personal profile's id in an `act` claim (RFC 8693), under its own token audience. OSN's account routes (passkeys, sessions, account deletion) refuse any token that carries `act`.
- **Membership changes reach the apps:** OSN tells each app when a member is removed, a role changes, ownership passes or the managed profile is deleted, as it tells apps when sessions end. A write that needs a role checks membership with OSN at the time, as Cire does today.
- **Handing over:** the owner can transfer a managed profile to another account, with step-up and the receiver's accept. A creator profile is deleted at its owner's account deletion unless the owner named a successor; business and community profiles pass on as organisations do today.
- **Consent per app:** `/authorize` releases each managed profile separately ("Let Pulse act as @band"), so an app learns only the memberships the person allows.
- **Limits:** a cap per account, counted apart from the five personal profiles; rate limits count the acting person as well as the profile.

### Blocks

- A block is made from a profile and belongs to the account. It stays when the profile that made it is deleted.
- **A block stops every profile of the blocked account reaching every profile of the blocker's account, silently.** Messages, follows, mentions and invites stop arriving without a sign. Blocking a person also covers managed profiles where that person is the only member.
- **A block hides nothing.** Both sides still see each other's other profiles, so a block tells neither which profiles share an account.
- A block made while acting as a managed profile belongs to the managed profile and shows in its block list, with the acting member recorded.
- A block between two profiles of one account is refused.

### Messaging

[[zap]]'s backend is shared by every app. A chat participant is an **address**: an app and a profile id. Each address has its own Signal identity keys, so two addresses of one account cannot be linked through their keys.

- At launch, one Zap address per personal profile enabled for Zap, plus one per managed profile.
- A managed profile's address gives each member's device its own keys, rotated when a member leaves. The person writing to it sees "Read by @band's team".
- A profile chooses which of its Zap addresses its Pulse identity uses for event chats.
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
- "Identity verified" never marks a managed profile. A managed profile shows "Run by a verified person" or nothing, until business verification exists.

The design this extends is [[verified-identity]].

## Why

- **Joining an app by account, while the account had several profiles, made every app solve a problem most apps do not have.** One profile's leave of Pulse closed the account's enrolment while another profile still used Pulse (englishstreetventures/osn#2726), and OSN tells no app when one profile is deleted (englishstreetventures/osn#2768). Enabling each app per profile, and deleting a profile the way an account is deleted, gives each app one record per profile it holds and a notice when that profile goes.
- **Personal profiles belong in one place.** Kept in each app, a second persona would need its own handle, its own deletion and its own block rules in every app that wanted one, and a block could not reach a persona OSN cannot see. Kept in OSN, a person makes a profile once, gives it one handle, and enables it wherever they like.
- **Public identities need to cross apps,** and organisations already have what a creator needs: a handle in the same namespace as accounts, roles, succession at deletion and billing.
- **The cost we accept.** An app that offers several of a person's profiles can link them, and keeps records per profile for as long as it does. The main profile keeps the simple case simple: an app that never offers another profile sees one profile per person.
- **It is close to the model people know.** Instagram allows several accounts per person and switching between them. Meta Verified verifies at most one Instagram and one Facebook profile per Accounts Center, under the name on the ID; OSN instead marks every personal profile of the one verified account, since one person stands behind all of them.

  _Checked 2026-12-09 — Meta's help pages on additional Facebook profiles, Meta Verified eligibility and Instagram account switching, and Meta's Authentic Identity Representation standard._

## The alternatives

| Option                                                                                                            | Why not                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Keep today's model** (apps joined by account, any profile signs in)                                             | Each app tracks which of an account's profiles use it, and hears of no single profile's deletion                                |
| **One personal profile per account, alts only in the apps that opt in** (decided 2026-12-09, replaced 2026-12-10) | Each app that wants personas builds them again, with its own handles and deletion; blocks cannot reach a persona OSN cannot see |
| **One personal profile per app at a time** (picking another replaces it)                                          | No switcher for personal profiles in any app                                                                                    |
| **Profiles only in apps** (no managed profiles in OSN)                                                            | A public identity could not cross apps; an organisation would rebuild itself in every app                                       |

## Order of the work

Musubi has not launched. First-party apps keep the ids they store. Cire launches before Musubi, so the work that touches Cire comes first:

1. Organisation invites, accepts and leaving (Cire's vendor teams), before organisations become managed profiles.
2. Organisations become managed profiles (Cire's vendors become business profiles, ids unchanged); personal profiles in Musubi, with a main profile and apps enabled per profile (Cire host reads the signed-in profile's id).
3. The acting token and membership notices (Cire's vendor workspace), blocks by account (Cire's host invitations), the shared profile library (Cire's vendor switcher; its organisation picker links to Musubi's `/organisations`, `cire/vendor/src/components/OrgPicker.tsx`), and deleting one personal profile.
4. Follows reported to OSN, suggestions, and the Zap address model, which touch no Cire code.

## When to revisit

- An app needs a persona that exists only inside it.
- People ask for more than five personal profiles.
- A regulator or partner requires a stronger rule than one verified account per identity.
