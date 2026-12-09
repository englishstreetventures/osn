---
title: "One account per person, with managed profiles in OSN and personal alts in each app"
tags:
  - decision
  - osn
  - identity
  - social-graph
related:
  - "[[identity-model]]"
  - "[[social-graph]]"
  - "[[verified-identity]]"
  - "[[zap]]"
  - "[[pulse]]"
  - "[[decisions/README]]"
  - "[[deferred-decisions]]"
last-reviewed: 2026-12-09
---

# One account per person, with managed profiles in OSN and personal alts in each app

**Decided by the owner on 2026-12-09. Not built.** [[identity-model]] describes what runs today: one account owns up to five OSN profiles, and every app sees a profile id. This page records the model that replaces it. The open points are in [[deferred-decisions]] under Platform.

## The decision

| Thing                                                          | What it is                                                                                                                                                                                 | Where it lives                                                                                                           |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| **Account**                                                    | One per person: sign-in, passkeys, sessions, verified identity, its connections with other people                                                                                          | OSN                                                                                                                      |
| **Main personal profile**                                      | The account's face in every app: handle, name, avatar. Every app accepts it                                                                                                                | OSN                                                                                                                      |
| **Managed profile** (kind `creator`, `business` or `community`) | Today's organisations, recast. An account runs a capped number. A managed profile is a full actor: it follows and follows back, messages and hosts. Its members switch into it to act as it | OSN, because a managed profile crosses apps (an organisation hosts on Pulse, posts on a social app and has a Zap address) |
| **Additional personal profile** (an alt)                       | A second identity inside one app, such as a close-friends account, with a handle of that app's own                                                                                         | The app that opts in to alts, built with a shared profile library. Never in the OSN graph, never in a second app         |

"Profile" is the product word for the last three rows. In code the OSN-level ones are `entities` with a `kind` (`person`, `creator`, `business`, `community`). Creator, business and community profiles together are **managed profiles**: people manage them and act as them. "Managed profile" is not used, since on social apps it means any profile anyone can see. The UI names each by its kind ("creator profile", "business profile", "community profile"), and an alt is a "profile only in <app>". All three kinds exist at launch, and the owner can change a profile's kind later.

**Apps opt in by kind.** Every app accepts the main personal profile. Managed profiles and alts are each opt-in per app, so Pulse and Cire can take the main profile (and business profiles, for hosts and vendors) and never handle alts.

**First-party apps see one stable id per OSN-level profile**: the person entity keeps today's default profile's `usr_` id, and a managed profile keeps its organisation's id, in every first-party app. Handles are public and the same in every app, so separate ids per app would hide nothing. Third-party OIDC clients keep the per-client `sub` they get today ([[oidc-provider]]). An alt has an id and a handle that only its app knows. The account's own id stays inside OSN: an app keys a person by the person entity's id.

**Acting as a managed profile.** The app's token carries the managed profile's id as `sub` and the acting member's id in an `act` claim (RFC 8693), under its own token audience. OSN's account routes (passkeys, sessions, account deletion) refuse any token that carries `act`.

### The graph

- **Nodes** are OSN-level profiles; the kind says whether a node is a person or a managed profile.
- **Connections between people are OSN's**, as today: a request, then a mutual connection, that every app reads (Pulse's friends-only events and close friends, Zap's chat-add consent, Cire's block check).
- **Follows are each app's own.** A follow is directed. Following a managed profile on Pulse for its events is a Pulse follow only and never makes you follow it on a social app. A social app that wants one-way follows between people keeps those itself.
- **Apps report each follow to OSN as its current state**: (app, from, to, yes or no, as of T). OSN keeps the newest T for each edge and keeps a "no" as a record, so a late "yes" cannot bring back an edge that was removed. Each (app, node) has a "cleared at" time: leaving an app or deleting an account sets it, and any report older than it is ignored. Clearing a node with many edges runs as a job that resumes. Reports are capped per app, and the follower must be enrolled in that app.
- **OSN never exports the graph.** An app asks OSN for suggestions, limited to people enrolled in that app, and gets profiles back, not edges. Only first-party apps may ask. Three settings in Musubi, per app, all on by default and stated in the privacy notice: "use my follows from other apps to suggest people to me", "let my follows here feed suggestions elsewhere", and "let people who follow me elsewhere find me here". Each suggestion says why, and links to the setting. Apps offer alts no suggestions from the portable graph.
- **Suggestions split by node kind:** connections between people feed "people you may know"; follows of managed profiles feed "accounts you might like". OSN knows which profiles share an account but never uses that in a suggestion unless the owner links them publicly.

### Managed profiles

- **Joining and leaving:** a managed profile invites; the person accepts. Every member can leave. A person who has blocked the managed profile, or its inviter, cannot be invited.
- **Membership changes reach the apps:** OSN tells each app when a member is removed, a role changes, ownership passes or the managed profile is deleted, as it tells apps when sessions end. A write that needs a role checks membership with OSN at the time, as Cire does today.
- **Handing over:** the owner can transfer a managed profile to another account, with step-up and the receiver's accept. A creator profile is deleted at its owner's account deletion unless the owner named a successor; business and community profiles pass on as organisations do today.
- **Consent per app:** `/authorize` releases each managed profile separately ("Let Pulse act as @band"), so an app learns only the memberships the person allows.
- **Limits:** a cap per account; rate limits count the acting person as well as the profile.

### Blocks

- A block names a profile. Blocking a person also covers managed profiles where that person is the only member.
- A block made while acting as a managed profile belongs to the managed profile and shows in its block list, with the acting member recorded.
- **A block also stops the blocked person reaching you as any of their other profiles, silently.** Their messages, follows, mentions and invites from any address, alts included, stop reaching you without a sign. Their other profiles stay visible to you, so nothing tells you which profiles they are. An app applies this to alts it holds; OSN never names an alt to anyone.

### Messaging

[[zap]]'s backend is shared by every app. A chat participant is an **address**: an app and a profile id. Each address has its own Signal identity keys, so two addresses of one account cannot be linked through their keys.

- At launch, one Zap address per person, plus one per managed profile.
- A managed profile's address gives each member's device its own keys, rotated when a member leaves. The person writing to it sees "Read by @band's team".
- A person or a managed profile chooses which of its Zap addresses its Pulse identity uses for event chats.
- The Zap app is an inbox for the account. Linking another app's addresses to it is opt-in per app. The inbox labels each thread with the address it came to, locks the reply to that address, and keeps a linked alt's previews off the lock screen unless the person turns them on.

### Acting as a profile, in every app

- Which profile you act as is held per app and per tab, never shared between tabs.
- Every control that writes names the actor ("Post as @band"), and a bar stays on screen while you act as a managed profile.
- A link about a managed profile carries its id; a member who opens it is offered "Switch to @band".
- The shared profile library ships the switcher, the actor label and the alt-delete flow as components, so every app looks the same. The switcher has two groups: "You" (the main profile, then alts marked "only in <app>") and the managed profiles you belong to.
- Each switcher row's accessible name includes the kind ("@band, creator profile"); the menu button reads "Acting as @band"; the page title changes on a switch.

### Alts

- An alt's handle is unique within its app and never equal to an OSN handle. The app registers each alt handle with OSN as a reservation that names the app and the handle, not the account, so a later OSN handle cannot take it.
- Deleting an alt follows the app's rules through the shared library: a grace period and an export, as an account deletion has. The account-deletion preview on Musubi lists the account's alts in each app.

### Verified identity

One verified account per real-world identity. People may keep other accounts, unverified.

- An **age check** (an estimate, or an ID showing only the age) identifies no one and is allowed on any account. Its label is "Age confirmed".
- **Identity verification** matches a keyed hash of the document. A match on a keyed hash of the normalised legal name and date of birth alone never refuses: two people can share both. It sends the person to "sign in to your other account" or to review.
- Every refusal reads the same, whatever the cause, so a refusal does not tell the person holding a document which accounts exist.
- Moving verification to a new account needs a fresh document check. The old account gets a security event and an email, and keeps what verification unlocked for a grace period.
- "Identity verified" marks a person, never a managed profile. A managed profile shows "Run by a verified person" or nothing, until business verification exists.

The design this extends is [[verified-identity]].

## Why

- **OSN-level profiles made every app solve a problem most apps do not have.** One account's several profiles in one app produced englishstreetventures/osn#2726 (one profile's leave of Pulse closed the account's enrolment while another profile still used Pulse) and englishstreetventures/osn#2768 (OSN tells no app when one profile is deleted). Pulse needed a local profile-to-account table, a last-profile rule and an enrolment-notice sweep to cope. Every new app would carry the same.
- **Personas belong to the platforms that want them.** Social apps need several identities per person; an events app and a wedding-invite app do not.
- **Public identities do need to cross apps,** and organisations already have what a creator needs: a handle in the same namespace as accounts, roles, succession at deletion and billing.
- **It matches the model people know.** Facebook allows one personal account per person; Instagram allows many accounts per person; Meta Verified verifies at most one Instagram and one Facebook profile per Accounts Center, under the name on the ID. Facebook's additional personal profiles under one account can no longer be created, and existing ones are deleted after 2026-12-14.

  _Checked 2026-12-09 — Meta's help pages on additional Facebook profiles, Meta Verified eligibility and Instagram account switching, and Meta's Authentic Identity Representation standard._

## The alternatives

| Option                                                                                                | Why not                                                                                         |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Keep OSN-level profiles** (today)                                                                   | Every app keeps handling several profiles per account                                           |
| **Keep them, and fill the gaps** (profile-deletion notices to every app, a last-profile rule in each) | The per-profile cost becomes permanent and grows with every app                                 |
| **One account, with every profile, alts included, at OSN level**                                      | Brings back the unlinkability rules and per-profile bookkeeping for alts that only one app uses |
| **Profiles only in apps** (no OSN-level managed profiles)                                              | A public identity could not cross apps; an organisation would rebuild itself in every app       |

## Order of the work

Musubi has not launched and no account uses more than one profile, so the extra profiles of the current model are dropped, not merged, and stop being offered. First-party apps keep the ids they store. Cire launches before Musubi, so the work that touches Cire comes first:

1. Organisation invites, accepts and leaving (Cire's vendor teams), before organisations become managed profiles.
2. Organisations become managed profiles (Cire's vendors become business profiles, ids unchanged), and profile fields move to the account's person entity (Cire host reads the signed-in person's id); OSN drops profile switching for people while keeping it for members of managed profiles.
3. The acting token and membership notices (Cire's vendor workspace), blocks by profile (Cire's host invitations), and the shared profile library (Cire's vendor switcher; its organisation picker links to Musubi's `/organisations`, `cire/vendor/src/components/OrgPicker.tsx`).
4. Follows reported to OSN, suggestions, and the Zap address model, which touch no Cire code.

## When to revisit

- People need one personal persona that spans several apps.
- Several apps that are not social turn out to need alts.
- A regulator or partner requires a stronger rule than one verified account per identity.
