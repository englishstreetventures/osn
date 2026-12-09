---
title: "One account per person, with public profiles in OSN and personal alts in each app"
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

# One account per person, with public profiles in OSN and personal alts in each app

**Decided by the owner on 2026-12-09. Not built.** [[identity-model]] describes what runs today: one account owns up to five OSN profiles, and every app sees a profile id. This page records the model that replaces it. The open points are in [[deferred-decisions]] under Platform.

## The decision

| Thing                                                          | What it is                                                                                                                                                                            | Where it lives                                                                                                           |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Account**                                                    | One per person: sign-in, passkeys, sessions, verified identity, the account's handle, name and avatar, its personal connections                                                       | OSN                                                                                                                      |
| **Main personal profile**                                      | The account's face in every app. Every app accepts it                                                                                                                                 | OSN                                                                                                                      |
| **Public profile** (kind `creator`, `business` or `community`) | Today's organisations, recast. An account runs any number. A public profile is a full actor: it follows and follows back, messages and hosts. Its members switch into it to act as it | OSN, because a public profile crosses apps (an organisation hosts on Pulse, posts on a social app and has a Zap address) |
| **Additional personal profile** (an alt)                       | A private second identity inside one app, such as a close-friends account                                                                                                             | The app that allows alts, built with a shared profile library. Never in the OSN graph, never in a second app             |

"Profile" is the product word for all four rows except the account. In code the OSN-level ones are `entities` with a `kind` (`person`, `creator`, `business`, `community`), so the code word does not change if the product word does.

**Apps opt in by kind.** Every app accepts the main personal profile. Public profiles and alts are each opt-in per app, so Pulse and Cire can take the main profile (and business profiles, for hosts and vendors) and never handle alts.

**Each app gets its own subject id** for each OSN-level profile. `accountId` still never leaves OSN. When a member acts as a public profile, the app's token carries the public profile's subject as `sub` and the member's subject in an `act` claim (RFC 8693), so the app can record who acted while other people see only the public profile.

### The graph

- **Nodes** are OSN-level profiles; the kind says whether a node is a person or a public profile.
- **Edges** are directed follows. A mutual is two follows, and a connection is a mutual between two people.
- **Each app owns its own follow list.** A follow made on Pulse is a Pulse follow only; following an organisation on Pulse for its events never makes you follow it on a social app.
- **Apps report each edge to OSN as its current state** ("X follows Y on Pulse: yes or no, as of T"), not as events, so a repeat or a retry cannot leave a ghost edge. Leaving an app or deleting the account clears that app's edges in one call.
- **OSN holds the portable graph**, as a phone's contacts do: a new app can, with the person's consent, read it to suggest follows, and the person chooses each one. OSN never shows an edge from one app as a follow in another.
- **Suggestions split by node kind:** person-to-person mutuals feed "people you may know"; follows of public profiles feed "accounts you might like". OSN knows which profiles share an account but never uses that in a suggestion unless the owner links them publicly.

### Messaging

[[zap]]'s backend is shared by every app. A chat participant is an **address**: an app and a profile id. Each address has its own Signal identity keys, so two addresses of one account cannot be linked through their keys.

- One Zap address per account at launch.
- The Zap app is an inbox for the account. Linking another app's addresses to it is opt-in per app.
- A person, or an organisation, chooses which Zap address its Pulse identity uses for event chats.
- **Block everywhere:** OSN applies a block to every address of the blocked account without telling the blocker which they are; an app applies it to that account's alts. It ships with the first launch that has messaging or a social graph.

### Verified identity

One verified account per real-world identity. People may keep other accounts, unverified. An age check (an estimate or an ID showing only the age) identifies no one and is allowed on any account. Identity verification matches a keyed hash of the document and one of the normalised legal name and date of birth, never the document itself, and can move to a new account only after a fresh document check. The design this extends is [[verified-identity]].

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
| **Profiles only in apps** (no OSN-level public profiles)                                              | A public identity could not cross apps; an organisation would rebuild itself in every app       |

## Order of the work

Cire launches before Musubi and stores `wedding_hosts.osn_profile_id`. Per-app subject ids, and Cire keyed by its subject, land before Cire launches, so no real wedding data needs migrating. The rest follows Musubi's timeline: profile fields and the graph move to the account, organisations become public profiles, sessions drop profile switching, the clients follow, then Pulse and Zap re-key.

## When to revisit

- People need one personal persona that spans several apps.
- Several apps that are not social turn out to need alts.
- A regulator or partner requires a stronger rule than one verified account per identity.
