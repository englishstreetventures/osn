---
title: Identity Model — Accounts, Profiles & Organisations
tags: [identity, accounts, profiles, organisations, multi-account]
related:
  - "[[one-account-with-personal-and-managed-profiles]]"
  - "[[social-graph]]"
  - "[[osn-core]]"
  - "[[backend-patterns]]"
  - "[[arc-tokens]]"
  - "[[musubi-identity-migration]]"
packages:
  - "@osn/db"
  - "@osn/api"
  - "@osn/client"
last-reviewed: 2026-12-29
---
# Identity Model

> [!important]
> This page describes the model that runs today, its fixed main profile included. The owner has decided to replace it with one account per person with up to five personal profiles, managed profiles that cross apps, and apps enabled per profile rather than per account: [[one-account-with-personal-and-managed-profiles]]. Until that work lands, build against this page.

## Terminology

| Term | Meaning | Code entity |
|------|---------|-------------|
| **User** | The actual human person. Not a data structure — never a type name, column, or variable. | — |
| **Account** | Login identity — email, passkeys, auth tokens. A user owns one account. | `accounts` table, `acc_` prefix |
| **Profile** | Public-facing identity — handle, display name, avatar. An account can have multiple profiles. | `users` table (legacy name), `Profile` type, `usr_` prefix |
| **Organisation** | Group identity composed of profiles. | `organisations` table, `org_` prefix |

A user owns an account, which owns one or more profiles. The relationship is: **User (person) → Account (login) → Profiles (public identities)**.

OSN uses a two-tier identity model inspired by Meta's Accounts Center. A single **account** (the login entity) can own multiple **profiles** (the public-facing handles). **Organisations** are separate entities composed of individual profiles.

## Architecture

```mermaid
flowchart TD
  user(["User<br/>(real human)"])
  account["accounts<br/>acc_xxxx · email · passkeyUserId<br/><i>login identity — never exposed</i>"]
  profileA["users (profile)<br/>usr_aaaa · handle: @alice<br/><i>public identity</i>"]
  profileB["users (profile)<br/>usr_bbbb · handle: @alice_work<br/><i>public identity</i>"]
  graph["social graph<br/>connections · blocks"]
  pulse["pulse/*<br/>events · RSVPs"]
  zap["zap/*<br/>chats · messages"]

  user -.owns.-> account
  account -- "1:N (private link)" --> profileA
  account -- "1:N (private link)" --> profileB
  profileA --> graph
  profileA --> pulse
  profileA --> zap
  profileB --> graph
  profileB --> pulse
  profileB --> zap
```

Key invariant: every cross-domain reference (RSVP, chat membership, connection edge) keys on `profileId`. `accountId` never leaves the auth boundary — see Privacy Rules below.

## Accounts

The `accounts` table is the **authentication principal** — the entity that logs in, owns passkeys, and receives step-up / email-change OTPs.

| Column | Type | Notes |
|--------|------|-------|
| `id` | `text PK` | `acc_` prefix + 12 hex chars |
| `email` | `text UNIQUE` | Login credential — the only place email lives. Written lower case; the database refuses a capital: see below |
| `passkeyUserId` | `text NOT NULL UNIQUE` | Random UUID used as WebAuthn `user.id` — opaque, non-correlating |
| `maxProfiles` | `integer` | Default 5; enforced by `createProfile`, and sent with the account's own profile list (`GET /profiles/list`) so a client stops offering to add one at the cap. A create past it answers `400 { error: "profile_limit_reached" }`, its own code, for any well-formed, unreserved handle and valid display name, since the cap is checked after those and before whether the handle is taken, and again in the insert itself, so creates sent together never pass it; every other `400` from the route stays `invalid_request`. `@osn/client` says "You've reached this account's limit of profiles." for it |
| `createdAt` | `timestamp` | |
| `updatedAt` | `timestamp` | |

**Key invariants:**
- `accountId` is **never exposed** in any API response, token claim, or log entry. It is the multi-account correlation identifier — leaking it reveals which profiles belong to the same person. It is on the log redaction deny-list.
- `passkeyUserId` is a random UUID generated at account creation, used as the WebAuthn `user.id` in passkey registration. It stops anyone correlating two profiles on the same account through matching WebAuthn credential `user.id` fields.
- Email is **only on accounts**, not duplicated on profiles.
- Passkeys reference `accounts.id` (not profile IDs), because authentication is account-level.

**The email at the database.** Every writer stores the address lower-cased: registration, email change and `registerProfile` call `toLowerCase()`, and the seeds use lower-case literals. Two triggers, `accounts_email_lower_case` (insert) and `accounts_email_lower_case_update` (update of `email`), refuse an email holding a capital A to Z with the message `account email is not lower case`, whoever writes it. SQLite's `lower()` folds only A to Z, so a capital outside them passes; no writer stores one. Migration [`20261110132140_account_email_lower_case.sql`](../../osn/db/drizzle/20261110132140_account_email_lower_case.sql) creates the triggers and changes no stored row, so it cannot fail on what a database holds. [`osn/db/src/triggers.ts`](../../osn/db/src/triggers.ts) copies them into every test database and into the local file `db:push` builds ([[testing-patterns#Schema-derived test databases]]).

**Finding an account by what the user typed.** Passkey sign-in (begin and complete), recovery-code sign-in, and email and authenticator-code recovery all take one identifier, an email address or a handle. `normaliseIdentifier` (`osn/api/src/services/auth/helpers.ts`) trims it, strips any leading `@` and lower-cases it, so `Alice@X.com`, `@Alice` and ` alice ` name the same account, as they do in the people search. Every store key a ceremony derives (the login challenge, the probe key) starts from that one string, so a ceremony begun in one case and finished in another meets its own entries. `resolveIdentifier` (`profiles.ts`) treats one longer than 255 characters, longer than any stored email or handle, as naming nobody and looks nothing up. Otherwise it looks up a handle by that string, and an email in one statement that matches the address as typed (trimmed, `@` stripped, case kept) or lower-cased, preferring the row stored as typed, and of that account its main profile. The typed match is for a row stored with capitals before the triggers: it signs in by its address exactly as stored, and stays apart from an account whose address differs only in case. The owner, never an agent, can count such rows with `SELECT count(*) FROM accounts WHERE email <> lower(email)`, which reads counts only and sees capitals A to Z only.

## Profiles (DB table: `users`)

The `users` table is the **public-facing identity**. This is what other profiles see — a handle, display name, and avatar. Every reference across Pulse, Zap, and the social graph points to `users.id` (the `profileId`). Code-level functions and API parameters use `profile` terminology (e.g. `findProfileByHandle`, `registerProfile`, `blockProfile`); the DB table retains the name `users` for migration stability.

| Column | Type | Notes |
|--------|------|-------|
| `id` | `text PK` | `usr_` prefix + 12 hex chars |
| `accountId` | `text FK → accounts.id` | The owning login entity (never exposed) |
| `handle` | `text UNIQUE` | `@handle` — immutable social identity |
| `displayName` | `text` | Nullable display name: trimmed, at most 100 characters (`DISPLAY_NAME_MAX_LENGTH`; the rule is `displayNameRefusal` in `osn/db/src/display-name.ts`, which osn-api's routes and services, a cancelled account deletion's put-back and both seeds apply), with no control, format, unassigned or line-separator character and no letter drawn blank (the zero-width joiner and non-joiner and the Mongolian vowel separator allowed), no more than seven combining marks on one letter, and something that shows, and null for none or a name of spaces, so apps show the handle. Set at sign-up and at profile create; its owner changes it with `PATCH /profiles/:profileId`, which answers a profile of another account, one that does not exist and one whose account's deletion begins while the request runs with the same `400 invalid_request`, and a token of an account whose deletion is already pending with `401`. A name stored before the rule is brought to it by the operator's `normalise-display-names` run ([[production-deploy]] §3.6), which trims it or stores none |
| `avatarUrl` | `text` | Nullable avatar URL |
| `isDefault` | `boolean` | Marks the account's main profile, its oldest (below). Exactly one per account; a sign-in opens on it. A partial unique index (`users_one_default_per_account`) refuses a second; a profile delete keeps one even when another delete lands at once |
| `createdAt` | `timestamp` | |
| `updatedAt` | `timestamp` | |

**Key invariants:**
- `profileId` (previously `userId`) is the canonical identifier throughout all services. Pulse events, Zap chats, RSVPs, connections, blocks — everything keys on `profileId`. All service functions, route parameters, and error messages use "profile" terminology (not "user").
- **The main profile is the account's oldest:** the lowest `created_at`, then the lowest `id`. `is_default` marks it, so the "default profile" of the code (`findDefaultProfile`, `default_profile_id`) and the "main profile" of the screens and this wiki are the same one. `createProfile`'s insert dates a new profile by the clock, or one second after the account's newest profile when that is later, so none is ever as old as the main one, and gives `updated_at` the same date. Nothing live changes it: no route moves the mark, and `POST /profiles/delete` answers `409 { error: "profile_delete_unavailable" }` for every profile until englishstreetventures/osn#2989. An operator's replay of a deletion record is the one thing that deletes a single profile ([[backup-dr#Deletion records outside the databases]]); when that profile is the main one, the oldest profile left becomes the main one. Migration [`20261222104719_users_main_is_oldest.sql`](../../osn/db/drizzle/20261222104719_users_main_is_oldest.sql) moves the mark to the oldest profile on any account that holds it elsewhere.
- Each profile has a **fully independent social graph**. If profile A blocks someone, profile B (same account) is NOT affected.
- Two profiles from the same account **can interact** — they can connect, message, RSVP to the same event. Preventing this would reveal the account link.
- Handle namespace is **shared with organisations** — no user handle can collide with an org handle.

## Organisations

Organisations are independent entities that are **composed of profiles, not accounts**. An org member is a handle/profile. The system cannot distinguish whether two members in the same org share an account.

| Column | Type | Notes |
|--------|------|-------|
| `id` | `text PK` | `org_` prefix |
| `handle` | `text UNIQUE` | Shared namespace with user handles |
| `name` | `text` | Display name |
| `ownerId` | `text FK → users.id` | A profile, not an account |
| `ownerInheritedAt` | `integer`, nullable | Unix seconds when the owner received it by succession (below); NULL for an owner who created it or took it by accepting an offer |

### Organisation Members

| Column | Type | Notes |
|--------|------|-------|
| `id` | `text PK` | `orgm_` prefix |
| `organisationId` | `text FK → organisations.id` | |
| `profileId` | `text FK → users.id` | The member's profile |
| `role` | `admin \| member` | The database refuses any other value: see below |

**The role at the database.** Two triggers, `organisation_members_role_known` (insert) and `organisation_members_role_known_update` (update of `role`), refuse any role but `admin` or `member` with the message `organisation member role is not admin or member`, whoever writes it. Migration [`20261107024712_organisation_member_role_check.sql`](../../osn/db/drizzle/20261107024712_organisation_member_role_check.sql) creates them. Drizzle cannot declare a trigger, so [`osn/db/src/triggers.ts`](../../osn/db/src/triggers.ts) copies them into every test database (`applySchema`) and into the local file `db:push` builds; see [[testing-patterns#Schema-derived test databases]].

The migration ends by stopping if a stored row already holds another role; it rewrites nothing, since mapping or deleting such a row changes who can act for an organisation. If it stops, a later migration cannot fix it: Alchemy applies files in name order and stops at the first that fails, so every release that ships the musubi stack stops at "Apply osn-db-prod's migrations with Alchemy" before the Worker deploys (the running Worker keeps serving), and on dev every musubi stack deploy fails. Recover in this order:

1. The owner counts the rows on the database that stopped, under their own Cloudflare login; an agent never runs it. It reads counts only, never rows. On production: `cd osn/api && bunx wrangler d1 execute osn-db-prod --remote --env production --command "SELECT count(*) FROM organisation_members WHERE role NOT IN ('admin', 'member')"`.
2. The owner decides whether each such row becomes `member` or `admin`, or is deleted. It is a permission decision.
3. The owner writes that change on the same database with `wrangler d1 execute`, and the next release applies the file unchanged. Each row changed or deleted is an admin action on user data: record it per [[access-control#Internal admin actions on user data]] (row count, the decision, who made it and when).

Never rewrite the file to recover. By then `osn-db-dev` has almost always applied it, since a merge deploys dev at once, and Alchemy refuses an applied file whose bytes changed ([[infrastructure-as-code#Migrations]]).

**Key invariants:**
- Multiple profiles from the same account **can be in the same org** — one might be admin, another a member. This is by design.
- Org ownership is per-profile, and it changes in three places: two by succession, and an accepted offer. The hard delete of the owner's account passes each organisation it owns to the successor the person named, else the longest-standing other admin, else the longest-standing other member (made admin), and deletes it when there is none or the person chose `delete` ([[account-deletion#Organisations the person owns]]). And the member it passed to may **decline** it (`POST /organisations/:handle/decline-ownership`, `declineOwnership`) within 30 days of receiving it, as `owner_inherited_at` records (`GET` on the same path answers whether the caller may, and until when, with the same refusals, writing nothing): it passes on by the same order, leaving out the decliner's own account, or is deleted when there is none, and the decliner leaves it. Each new owner by succession gets `owner_inherited_at` = now and an email with the decline link ([[account-deletion#Emails]]). An owner who created the organisation cannot decline it (409 `not_declinable`), and nor can one who received it more than 30 days ago; either can delete it. The owner may also offer it to another member, one of their own other profiles included, and it moves only when that member accepts ([[#Organisation Invites]]); the account-deletion succession rule, another account's member, is unchanged. `deleteProfile` refuses a profile that owns an organisation, and deletes nothing once its profile has become an owner since its read (each statement carries the check).
- An organisation is never deleted without the forget of its billing queued: the owner's delete, a decline with no one to pass to, and the hard delete each queue it in the batch that deletes the organisation, on the same condition, and osn-api calls the billing Worker's `forget` until it answers `ok: true` ([[account-deletion#Organisation billing]]). That erases what the Worker holds when the forget answers. A checkout cire-api allowed just before the deletion that reaches the Worker afterwards makes a customer nothing forgets, so production checkout stays off until the Worker refuses to create a customer again under a reference it has forgotten ([[account-deletion-laws#What the proofs and the tests do not show]]).
- The `listMembers` service return **never includes `accountId`** — defence in depth against correlation leakage.
- Admins invite and remove plain members; only the owner invites an admin, removes an admin, changes a role or offers the organisation, and the owner itself can be neither removed nor leave. Each membership write (`inviteMember`, `leaveOrganisation` and `offerOwnership` in [`organisation-invites.ts`](../../osn/api/src/services/organisation-invites.ts); `removeMember`, `updateMemberRole` and `updateOrganisation` in [`organisation.ts`](../../osn/api/src/services/organisation.ts)) checks in one statement and writes in another, so the write carries what the checks read: the caller's admin row (an invite, a non-owner's removal or an update), the member's row and, for a non-owner's removal, its plain-member role. A caller demoted, or a member promoted or removed, in between changes nothing, and the write is refused with the message the checks would give now. Each write only the owner may make — an admin invite, the owner's `removeMember`, `updateMemberRole`, `offerOwnership` and `deleteOrganisation` — writes only while `organisations.owner_id` is still the caller, so an old owner's write in flight across a change of owner (a decline, a succession or an accepted offer) changes nothing and is refused with the message the checks give now. Tests: `osn/api/tests/services/organisation.test.ts` ("an old owner's removal held across a decline…", "…delete held across a decline…", `declineOwnership`), `osn/api/tests/services/organisation-invites.test.ts`, and on D1 `osn/api/tests/d1/account-hard-delete.test.ts` ("a decline of an organisation received by succession, on D1") and `osn/api/tests/d1/conditional-writes.test.ts` ("organisation invites on D1").

### Organisation Invites

An admin does not add a member: it invites one, and the invited profile joins only when it accepts. The owner offers the organisation the same way. Both are rows in `organisation_invites`.

| Column | Type | Notes |
|--------|------|-------|
| `id` | `text PK` | `orgi_` prefix |
| `organisationId` | `text FK → organisations.id` | |
| `profileId` | `text FK → users.id` | The invited profile |
| `invitedBy` | `text FK → users.id` | The sender's profile |
| `kind` | `member \| ownership` | An invite to join, or the owner's offer of the organisation |
| `role` | `admin \| member` | The role the member joins with; always `admin` for an offer |
| `createdAt` | `integer` (timestamp) | |
| `expiresAt` | `integer` | Unix seconds, 30 days after `createdAt` (`ORGANISATION_INVITE_LIFETIME_SECONDS`, [`osn/db/src/organisation-invites.ts`](../../osn/db/src/organisation-invites.ts)); refused from then on |

CHECK constraints refuse any other `kind` or `role`, and an offer whose role is not `admin`. A unique index holds one invite per profile and organisation (`org_invites_pair_idx`), and a partial unique index one offer per organisation (`org_invites_one_offer_idx`). Tests: `osn/api/tests/d1/organisation-invites-checks.test.ts`.

| Route | Who | Answers |
|-------|-----|---------|
| `POST /organisations/:handle/invites/:profileHandle` `{role}` | an admin; the owner for `admin` | 201, and an email to the invited profile's account |
| `GET /organisations/:handle/invites` | an admin | the live invites and offer; 403 for anyone else |
| `DELETE /organisations/:handle/invites/:profileHandle` | an admin; the owner for an `admin` invite or the offer | 200; 404 when none stands |
| `POST /organisations/:handle/invite-accept` | the invited profile | 200 `{ok, kind}`: joins with the invite's role, or becomes owner; 404 "Invite not found" |
| `POST /organisations/:handle/invite-decline` | the invited profile | 200; 404 "Invite not found" |
| `POST /organisations/:handle/leave` | any member but the owner | 200; 409 `owner_cannot_leave` |
| `POST /organisations/:handle/ownership-offer/:profileHandle` | the owner | 201 `{ok, offer}`, the offer as `GET /organisations/:handle/invites` lists it, and an email; 403 `not_owner`; 404 "Member not found"; 409 `offer_pending` when another offer was written at the same moment |

`GET /organisations` carries the caller's own live invites and offers, at most 50, on its first page (`offset` 0) and an empty list on every later one. `GET /organisations/:handle` sends the organisation's owner, and nobody else, its standing offer as `offer` while one stands, read beside the caller's role. Invite emails name handles only, never the free-text organisation name ([[email]]).

- **An invite to a profile the caller cannot reach answers as an unknown handle.** A block either way between the inviter and the invited profile, or an invited account pending deletion, answers 404 "Profile not found" exactly as a handle no one holds, and writes nothing. An offer refuses them as 404 "Member not found", as for a profile that is not a member. A profile already on the roster answers "Profile is already a member" whether or not a block stands.
- **A sender whose account is pending deletion sends nothing.** The invite and the offer each read the organisation, the sender and the target in one statement, and both that check and the insert require the sender's account to have no deletion pending. `requestErasure` drops the account's invites after its tombstone, so an invite written before it is dropped and one written after it is refused. A second offer replaces the first only under the conditions that let it be written, so a refused offer leaves the one that stood.
- **Accepting an invite** inserts the member row from the invite, with its role, and deletes the invite in the same batch, the delete guarded on the member row. **Accepting an offer** moves `owner_id` only while the offer stands, was sent by the current owner and its recipient is still a member; promotes the recipient to admin; and clears `owner_inherited_at`. The old owner stays an admin, and may then leave.
- **A pending invite stands only while its sender could still send it.** Each write that takes that power away deletes the invites it covers in its own batch, guarded on the state it leaves, so a refused write deletes nothing ([`organisation-invite-rules.ts`](../../osn/api/src/services/organisation-invite-rules.ts)):

  | Write | Deletes |
  |-------|---------|
  | `removeMember`, `leaveOrganisation` | what the member sent there, and an offer to them |
  | `updateMemberRole` to `member` | what the demoted admin sent there |
  | an accepted offer; a decline that passes the organisation on | its `admin`-role invites the new owner did not send, the offer among them, and on a decline what the decliner sent there |
  | `deleteOrganisation`; a decline that deletes it | every invite of it |
  | `blockProfile` | the invites between the pair, either way |
  | `deleteProfile` | every invite to or from the profile |
  | `requestErasure`; the hard delete | every invite to or from the account's profiles; the hard delete also every invite of an organisation it deletes |

  Requesting deletion drops the account's invites for good: cancelling it does not bring them back, and `GET /account/deletion-preview` counts them as `pending_invites` ([[account-deletion]]).
- **Expired invites** go by their own retention sweep, one chunk of 500 a run, run last in the cron ([[retention]], [[free-tier-limits]]).
- **Rate limits.** An invite or offer counts against `orgWrite`, then reads the caller's profile, the organisation and the target together, answers 401 for a profile that is gone, and then counts against `orgInvite`, 20 a minute per account. Its email counts against `orgInviteEmail`, 100 a day per account, in the background after the answer; past it, or with the coordination store down, the invite stands, no email goes and `osn.org.invite.email_skipped` counts it ([[rate-limiting]]).

## Token Model

| Token | Bound to | Format | TTL | Purpose |
|-------|----------|--------|-----|---------|
| Access | Profile | ES256 JWT (`sub` = profileId) | **5 min** | Authorise API calls as a specific profile |
| Session (refresh) | Account | Opaque `ses_` + 40 hex chars (160-bit entropy) | 30 days (sliding) | Re-issue access tokens; enables profile switching without re-authentication |
| Enrollment | Account | ES256 JWT (`sub` = accountId) | 5 min | Passkey registration after signup |
| Recovery code | Account | 16 hex chars `xxxx-xxxx-xxxx-xxxx` (64-bit entropy) | No expiry, single-use | Lost-device account recovery (Copenhagen Book M2) — see [[recovery-codes]] |

### JWT audiences

`aud` is what separates the token kinds, and every verifier pins exactly one. A token is not "an OSN token" — it is a token for one audience, and presenting it anywhere else fails closed.

| `aud` | Minted by | Accepted by |
|---|---|---|
| `osn-access` | login, `/token` refresh, `/profiles/switch`, for an account whose deletion is not pending | every authenticated route here, plus `pulse/api`, `zap/api` and `cire/api` through `@shared/osn-auth-client` |
| `osn-recovery` | a restricted recovery session | `resolvePasskeyEnrollPrincipal` **only** — i.e. `/passkey/register/begin` and `/complete`. `POST /login/recovery/end` also reads it, to end the token's own session, and grants nothing ([[sessions#Ending one by its own token]]) |
| `osn-pending-deletion` | login and `/token` refresh, for an account whose deletion is pending (`accounts.deleted_at` set) | `resolveAccountWindowPrincipal` **only** — `GET /account/deletion-status`, `GET /account/export`, `POST /account/restore`, the `already_pending` answer of `DELETE /account`, `GET /totp/status`, and the step-up routes for `account_export` and `account_restore`. See [[sessions#The pending-deletion session]] |
| `osn-step-up` | `/step-up/*/complete` | the step-up verifiers, purpose-bound — see [[step-up]] |
| a relying party's `client_id` | the OIDC token endpoint (`typ: at+jwt`) | that relying party. Never a first-party route |

`osn-recovery` is the audience of the **restricted recovery session**: it can enrol a passkey and do nothing else. The restriction lives in the audience rather than in a column precisely because three of the verifiers above are services with no access to OSN's database, and all of them already pin `osn-access` — so they reject it with no change to any of them. The mechanism, its 15-minute absolute expiry and how rotation carries it are in [[sessions#The restricted recovery session]].

Every one of these values is on the reserved OIDC client-id deny-list (`RESERVED_OIDC_CLIENT_IDS`), so no relying party can register under a name whose tokens would collide with an internal verifier's pin.

Access tokens live only in the page's memory: `@osn/client` writes no token to storage ([[#Client Storage Model]]), so a script that can read `localStorage` finds none to carry off. A 5-minute TTL caps what a token taken from a running page is worth — the companion is the client's `authFetch`, which renews the token through the HttpOnly refresh cookie before it expires and on a 401 ([[sessions#Renewal in the browser]]). Third-party OAuth clients receive `expires_in: 300` in the `/token` response.

**Issuer pinning.** Access and step-up JWTs are signed with `iss = AuthConfig.issuerUrl` and every verify pins `issuer` with a **30s `clockTolerance`** (`signJwt` / `verifyJwt` in `osn/api/src/services/auth/helpers.ts`). A token minted by a different OSN deployment is rejected. The downstream `@shared/osn-auth-client` verifier carries the same contract — rollout is **verifier-first**: the tolerant verifier must deploy before the signer enforces `iss`, or every legacy iss-less token would be rejected the instant the signer rolls out.

The downstream verifier ([verify.ts](../../shared/osn-auth-client/src/verify.ts), [jwks-cache.ts](../../shared/osn-auth-client/src/jwks-cache.ts)) keeps a flood of junk tokens from reaching the issuer. Only a signature that fails against a key it did find forces a fresh JWKS fetch; an unknown `kid` is final, so the negative cache holds. The cache bounds its negative entries, shares one fetch among concurrent callers, times each fetch out, and limits forced refetches per `kid`: kids are public, so without these a caller could drive one upstream fetch per request. The verifier requires `exp` and ignores a trailing slash on `iss`. An expected issuer that is set but empty fails closed; one left undefined is not checked.

### Server-side sessions (Copenhagen Book C1)

Session tokens (formerly "refresh tokens") are **opaque** — not JWTs. The server stores only the **SHA-256 hash** of each token in the `sessions` table. A database leak does not expose valid tokens because the tokens have 160 bits of entropy.

**Sliding-window expiry:** when less than half the TTL remains (< 15 days), the session's `expiresAt` is extended by the full TTL from now. This matches the Copenhagen Book's recommended pattern.

**Revocation:** `invalidateSession(token)` ends the token's device: every session of its family, so a refresh of the same token in another tab cannot leave one behind ([[sessions#Endpoints]]). `POST /logout` exposes it, and every route that sets a new session cookie ends the device of the cookie the request carried the same way, once the new session exists (`endReplacedSession`; [[sessions#Endpoints]]). A passkey added or deleted ends the account's other devices instead: `invalidateOtherAccountSessions(accountId, keepSessionHash)` deletes every session outside the caller's family ([[sessions]]).

**Sessions table:**

| Column | Type | Notes |
|--------|------|-------|
| `id` | `text PK` | SHA-256(raw token), hex-encoded |
| `account_id` | `text FK → accounts.id` | The owning account |
| `expires_at` | `integer` | Unix seconds |
| `created_at` | `integer` | Unix seconds |
| `restricted_until` | `integer` nullable | Non-null only on a restricted recovery session, where it equals `expires_at`. Drives **rotation**, not request-time authorisation — see [[sessions#The restricted recovery session]] |
| `restricted_amr` | `text` nullable | The RFC 8176 factor that minted a restricted recovery session (`otp` / `totp` / `webauthn`). What the passkey-enrolment bypass is checked against, so the step-up it skips is priced at the ceremony actually performed. NULL on every ordinary session |
| `replaced_at` | `integer` nullable | Set by a sign-in on the browser holding the cancel handle of a deletion job that predates the restore record (`deletion_jobs.restore` NULL), whose account has no credential left: the family stays live but renews only for its own account's profiles, and `GET /authorize` reads it as no session. Every other family a sign-in replaces ends. Copied across rotations, never cleared — see [[sessions#Endpoints]]; removed with englishstreetventures/osn#2299 |

Two profile management endpoints:
- `POST /profiles/switch` — Bearer access token, target `profile_id` in the body; receive a new access token for that profile, bound to the caller's session. That session must be live, named by the session cookie or the token's `osn_sid`, or the answer is `409 session_stale` ([[sessions#Access-token session binding (`osn_sid`)]]). Per-account rate limited (20 switches/hr).
- `GET /profiles/list` — Bearer access token; receive all profiles for the account, the main one first and the rest oldest first; `maxProfiles`, the most it may hold (`accounts.maxProfiles`); and `mainProfileId`, the main profile's id, or null when no profile holds the mark. `@osn/client` reads a missing `maxProfiles` as an unknown cap and a missing `mainProfileId` as an unknown main profile, so the list still loads. The session token itself travels only in the HttpOnly cookie, never in an `Authorization` header, so it is not confused with an access token.

## Client Storage Model

`@osn/client` holds the session in two places (`osn/client/src/service.ts`, `osn/client/src/tokens.ts`):

| Where | Shape | Holds |
|-------|-------|-------|
| The service's memory | `AccountSession` | Active profile ID, per-profile access tokens, scopes, ID token |
| `localStorage` key `@osn/client:account_session` | `StoredAccount` JSON | `hasSession`, the active profile ID, the sign-in's id and the session epoch — nothing else |

```typescript
interface StoredAccount {
  hasSession: boolean;      // this device holds a session cookie, as far as the client knows
  activeProfileId: string;  // the profile the page was on; a reload's grant names it
  signInId: string;         // random, kept when the same account signs in again; never sent anywhere
  sessionEpoch?: string;    // random, bumped on every setSession so in-flight grants detect rotation; never sent anywhere
}
```

**Design decisions:**
- No credential is written to storage. Page script reads `localStorage` as easily as the page does, so a token there is a token any injected script can take elsewhere. A reload gets its token from the HttpOnly session cookie instead ([[#Session load on mount — durable refresh across reloads]]). `@osn/auth-ui`'s sign-up keeps two values in `localStorage`. `osn.signup.live`: a live sign-up request's id, its retire secret and its expiry, and nothing about the address. The retire secret is not a credential: it can only end that request, for a begin for the same address, and no route turns it into a session, a token, a link or the pairing number ([[email-links#Sign-up]]). `osn.signup.enrolling`: a new account still to get its first passkey — its profile id, its handle and when its restricted session ends — and no token. The claim secret, which does yield the session, stays in the tab that began, in its `sessionStorage`, beside the details typed (`osn.signup.draft`), which hold no secret.
- Every write goes through `saveAccountSession`, which keeps the full session in memory and writes only the `StoredAccount` cut.
- Every read is validated against Effect Schema (`decodeStoredAccount`), which takes those fields and nothing else; malformed data is removed rather than consumed. A stored value with more fields — an older client's tokens — is rewritten without them on the first read (an older value with no `signInId` gets one), and no token is ever read from storage.
- Tabs share the stored account but nothing in memory: each holds its own tokens and renews for itself, and acts as the profile its own screen shows. A sign-in (`adoptSession`) as another account and a cold-start bootstrap begin a new `signInId`; a reload, a renewal, a profile switch and the same account signing in again (such as OIDC `prompt=login` or `max_age`) keep it, while every sign-in bumps `sessionEpoch`, so a grant sent before it never wipes storage on refusal. A tab ends its session, with no request and leaving storage alone, when the stored account is gone or carries another `signInId` — another tab signed out, or signed in as another account. The runtime checks on every `storage` event for the key (`checkStoredAccount`) and `authFetch` before every request ([[sessions#Renewal in the browser]]).
- **Telling the same account from another.** A sign-in opens on the account's main profile, which may not be the profile stored, and the client is never told which account a profile belongs to. A stored profile that is the new token's own is the same account. Otherwise `adoptSession` asks `GET /profiles/list` with the new session's token: osn-api answers with that account's profiles only, so the stored profile in the list means the same account, and `signInId` is kept. Any other answer, a refusal, or none within 4 seconds counts as another account, and the other tabs end. The list is read and dropped: storage never holds which profiles share an account.
- Expired tokens of profiles other than the active one are pruned from memory on every save.
- iOS passes `createEphemeralStorage()`, so not even the stored account reaches disk there.

## Session load on mount — durable refresh across reloads

`@osn/client` exposes `loadSession()` (the entry point the SolidJS `AuthProvider` calls on mount via the `session` resource, on the page's one `createOsnAuthRuntime`). Access tokens live only in memory, so a reloaded page holds none. The HttpOnly `__Host-osn_session` refresh cookie (30-day sliding window) is what keeps the user signed in; `loadSession` redeems it.

`loadSession` resolves three cases, in order (`osn/client/src/service.ts`):

| Stored account? | Access token in memory | Action |
|---|---|---|
| none | — | **Cold-start bootstrap** — only when the `osn_has_session` marker is set: replay the cookie against `POST /token` and rebuild the account from the response (post-login full-page navigation). |
| present | still valid | Return it directly — no `/token` roundtrip. Only a page that already holds a session gets here. |
| present, `hasSession === true` | none, or expired | **Rehydrate from the cookie** via the same `/token` grant, naming the stored active profile, so a reload keeps the profile it was on. Every reload takes this path. A refused grant also removes the stored account, so the next load spends no grant on a dead cookie; a transient failure keeps it. When another tab signed the same account in again while the grant was out, a refused or restricted answer is asked for once more instead. |

`toSession` yields `null` without a valid token, so a `loadSession` that trusted the stored account alone would report every reloaded user as signed out while the cookie is alive; the third case is what stops that.

A session set or ended while the bootstrap grant is out wins: a sign-in adopted, a log out, or another tab storing another sign-in or none. The load then resolves to the session the page holds, or `null`, and the grant's answer is neither saved nor, if refused, allowed to forget the stored account ([[sessions#Renewal in the browser]]).

**Single-flight + retry/backoff.** Both cold-start and rehydrate go through one shared, single-flighted cookie grant (`fetchTokenGrant`), so concurrent mounts fire **exactly one** `/token` — replaying a rotated cookie a second time would trip C2 reuse detection and revoke the family. The grant classifies failures:

- **Terminal** (`/token` 4xx but 429, e.g. `invalid_grant`): the cookie is genuinely gone/expired/rotated: fail fast, **no retry**; `loadSession` resolves to `null` (genuinely logged out, never throws). The exception is a `400 invalid_grant` the issuer marks as leaving the cookie's status unknown (a lost rotation race, a storage error): it is retried once after 250 ms — see [[sessions#Renewal in the browser]].
- **Transient** (`5xx`): the cookie is probably still alive; the server just couldn't answer (cold Worker isolate, momentary blip), so the grant gets **bounded exponential backoff** (3 attempts, ~0 + 200ms + 400ms) before giving up: a single hiccup must not evict a live session.
- **Network** (`fetch` rejects; a CORS refusal looks the same): 2 attempts, ~0 + 200ms. A refused origin never becomes an allowed one on the next attempt.
- **Rate limited** (`429`): 1 attempt, since a retry inside the same window would meet the same refusal. The failure carries `Retry-After`, which sets how long renewal pauses ([[sessions#Renewal in the browser]]).

**Which profile a grant mints for.** `POST /token` takes an optional `profile_id`. The issuer mints the access token for it when the cookie session's account owns that profile, bound to the rotated session as any grant is, and for the account's main profile when the field is absent. A grant naming a profile the account does not own — another account's, or one that is gone — is refused with `400 invalid_grant`, the same answer for both, so the refusal says nothing about which profiles exist ([[sessions#Renewal in the browser]]). A restricted recovery session, and a session of an account scheduled for deletion, mint for the main profile although they name one the account owns. Renewal in the browser and the rehydrate on reload always name the active profile; the cold-start bootstrap and `refreshHeldSession` name none. The bootstrap runs only when the page holds no account, and a held session's answer never becomes the page's session. A page that holds an account always has a profile to name, since only a named grant can be refused when the cookie belongs to another account. `@osn/client`'s `deleteProfile`, which no screen calls while the route answers 409, makes another profile active when it deletes the active one: one the page holds a token for, or else the one a 200 names as `default_profile_id`. An answer that names none leaves the deleted profile active, with no token, and its next grant is refused. An empty active profile id goes out as `profile_id=`, which `/token` refuses rather than reading as none.

This keeps the short access-token TTL (XSS blast-radius cap) intact while making the *session* durable: the user stays signed in across reloads for as long as the refresh cookie lives — **provided the app and the issuer share a registrable domain**. `__Host-osn_session` is `SameSite=Lax`, so a browser sends it on a credentialed `POST /token` only when the calling page is same-site with the issuer.

> **This is what the 2026-07-27 identity move broke, deliberately.** The issuer is now `id.musubi.social` (see [[musubi-identity-migration]]). `@musubi/social` on the `musubi.social` apex is same-site with it, so the cookie flows and the rehydrate path above works. The cire origins — `app.cireweddings.com`, `vendor.`, `invite.` — are a **different registrable domain** from `musubi.social`, so their `/token` grants are cross-site and the cookie is never sent: cold-start bootstrap and rehydrate both resolve to `null`, and the passkey ceremony that would rebuild the session is itself illegal under the new RP ID. Cire regains sessions by moving to the OIDC redirect flow, where the cookie is only ever replayed from the identity domain itself — see [[oidc-provider]].

## Registration Flow

```mermaid
sequenceDiagram
  participant U as Tab that began
  participant M as Device the email is opened on
  participant API as @osn/api
  participant DB as accounts + users + passkeys

  U->>API: POST /register/begin<br/>{ email, handle, birthdate, displayName }
  API-->>U: 200 { requestId, claimSecret, pairingCode }
  API-)M: email: /verify/<requestId>#<link secret>
  loop until confirmed
    U->>API: POST /register/:requestId/status { claimSecret }
    API-->>U: 200 { status: pending, pairingCode }
  end
  M->>API: POST /email-link/:requestId/candidates { linkSecret }
  API-->>M: 200 { pairingCandidates }
  M->>API: POST /email-link/:requestId/confirm { linkSecret, pairingPick }
  API-->>M: 200 { status: confirmed } (no cookie, no token)
  U->>API: POST /register/:requestId/status { claimSecret }
  API->>DB: batch { insert account, insert profile }
  API-->>U: 201 + access token + HttpOnly session cookie
  Note over U,API: UI refuses to advance until passkey enrollment completes
  U->>API: POST /passkey/register/begin<br/>Authorization: Bearer <access>
  API-->>U: WebAuthn options
  U->>API: POST /passkey/register/complete { attestation }
  API->>DB: insert passkey row
  API-->>U: 200 — account now has ≥1 WebAuthn credential
```

The link, the pairing number and the refusals are in [[email-links]]. With the Email Verification API flag on, a browser that has the API can prove the address at `begin` instead: the request is confirmed there, no email goes, and the tab's first status poll makes the account — [[email-verification-api]]. Passkey enrolment is **mandatory**; `deletePasskey` refuses to drop below 1 credential. This gives the account-level invariant "every live account has ≥1 WebAuthn credential at all times".

Passkey (or security key) is the only primary login factor. OTP and magic-
link primary-login surfaces were removed; OTP survives as the step-up and
email-change verification factor. A lost device has three ways back: a
recovery code, which mints an ordinary session, and an emailed link or an
authenticator code, each of which mints a restricted session that can only
enrol a passkey — see [[recovery-codes]] and [[account-recovery-factors]].

## Cross-Service Impact

| Service | References | Notes |
|---------|-----------|-------|
| Pulse events | `createdByProfileId` | Profile that created the event |
| Pulse RSVPs | `profileId` | Profile that RSVP'd |
| Zap chats | `createdByProfileId`, member `profileId` | Profiles in the chat |
| Social graph | `requesterId`, `addresseeId` (both profile IDs) | Independent per profile |
| ARC S2S | No profile context | Service-to-service only |
| Apps (`profile_apps`) | `profileId`, `app` | Which app is on for which profile. A sign-in through `/authorize` goes to the one profile that has the app on, or asks when none or several do ([[oidc-provider#`prompt` handling]]). A person signs in to Cire as their main profile |
| Login response | `{ session, profile: PublicProfile }` | Wire format + SDK types renamed to match identity model |

Deleting one profile (`deleteProfile` in `osn/api/src/services/profile.ts`) deletes its connections, blocks, organisation memberships and invites, OIDC consents and authorization codes in one batch with the profile, whose `profile_apps` rows go by the foreign key's cascade, then tells cire ([[sessions#Sign out everywhere else reaches cire]]). It reaches no other app: Pulse RSVPs and Zap chat memberships that name the profile stay, keyed on a profile id nothing resolves, and do nothing. Account erasure is different; it fans out to every app ([[account-deletion]]).

## Privacy Rules

1. **`accountId` never appears in**: API responses, JWT claims (except refresh tokens, which only the account holder sees), log entries (enforced via redaction deny-list), metric attributes, span attributes, or any data sent to other services. Exceptions: the account deletion's erasure call to each app (`POST /internal/account-deleted`, once the deletion window has passed), where it keys the app's record of the erasure so a repeat answers the same, the data export's call to each app (`account_id` beside the profile ids), and the request that ends an account's cire sessions, by which cire finds the account's guest links ([[sessions#Sign out everywhere else reaches cire]]). The Musubi AI Worker is never sent it: osn-api names the account there by a random wallet id, kept in `ai_wallets` ([[ai-worker]]), which no response but the operator's own on dev holds, no log line holds and Cire is never given. No other call to an app carries it: the deletion preview and Pulse's session end send the profile ids alone ([[account-deletion#The app contract]]). An app also reads it back from `/internal/step-up/verify`, for the person who stepped up to that app's own deletion purpose; for a host's removal of their Cire data, that answer adds every profile id of the account, released only to a request the person confirmed on Musubi ([[step-up#App step-up requests]]).
2. **`passkeyUserId` (not `accountId`)** is used as the WebAuthn `user.id` to prevent passkey-based profile correlation.
3. **Rate limiting is per-profile** for API calls, **per-IP for auth** — per-account rate limits would correlate profiles. Exception: profile-switch rate limiting is per-account (acceptable because the endpoint inherently requires the account-scoped refresh token).
4. **Block independence** — blocking on one profile does NOT affect other profiles on the same account.
5. **Self-interaction allowed** — two profiles from the same account can follow, message, and interact. Preventing this would reveal the link.
6. **Log redaction** — `accountId` and `account_id` are in the observability deny-list (`shared/observability/src/logger/redact.ts`) as defence in depth.

## Passkey Management

Settings-surface operations over an account's existing credentials. All routes bearer-authenticated; `DELETE` additionally gated by a fresh step-up token (passkey or OTP amr).

| Endpoint | Purpose | Step-up required? |
|----------|---------|-------------------|
| `GET /passkeys` | List credentials with label / created / last-used / backup-eligible flags. Never the `credentialId`: a bundled dependency could read it and learn which authenticator models a person uses, for targeted phishing | No |
| `PATCH /passkeys/:id` | Rename (label-only, 1–64 chars trimmed) | No |
| `DELETE /passkeys/:id` | Remove + invalidate other sessions + write `security_events{kind: "passkey_delete"}` | **Yes** |

### Schema columns (added 2026-04-22, migration `0007_passkey_management.sql`)

| Column | Type | Notes |
|--------|------|-------|
| `label` | `text` | User-editable friendly name. NULL → UI falls back to synced/device heuristic |
| `last_used_at` | `integer` | Unix seconds. Coalesced to 60s on assertion / step-up |
| `aaguid` | `text` | Authenticator model UUID from WebAuthn attestation |
| `backup_eligible` / `backup_state` | `integer` 0/1 | WebAuthn sync-capable / synced flags |
| `updated_at` | `integer` | Unix seconds for any metadata change (rename, counter bump) |

### Enrolment hardening

- `residentKey: "preferred"` — an authenticator that can hold a discoverable credential makes one, so it signs in through conditional UI; a FIDO2 security key without a resident-key slot registers as non-discoverable and signs in through the identifier form ([[passkey-primary#Accepting security keys]]).
- `userVerification: "required"` — biometric or PIN, never silent sign-in.
- `maxPasskeys = 10` per account, enforced at `begin` and re-checked race-safely at `complete`.

### Discoverable-credential login

`POST /login/passkey/begin` with no body (or `{}`) returns `{ options, challengeId }`; `challengeId` is `options.challenge`. Browser calls `navigator.credentials.get({ mediation: "conditional", … })`; the signed assertion is posted back via `/login/passkey/complete` with `{ challengeId, assertion }`. The server resolves the caller from the credential's `accountId` + `userHandle`. Exactly one of `identifier` / `challengeId` must be present — the route returns 400 otherwise.

The challenge proves itself — 16 random bytes, an expiry and an HMAC over both — so `begin` stores nothing. `complete` refuses a challenge that is not the one the browser signed, that the server did not mint or that has expired, and claims its nonce once the signature verifies, so it signs in once ([[coordination-store#Refusals cost the same, and single use is atomic]]).

### Last-passkey guard

`deletePasskey` refuses to delete an account's last passkey, whatever recovery codes the account holds (`osn/api/src/services/auth/passkey-management.ts`). To replace a passkey, the user adds the new one first, then deletes the old one.

## Multi-Account Roadmap

| Phase | Status | Scope |
|-------|--------|-------|
| P1: Schema + terminology | ✅ Done | `accounts` table, `userId` → `profileId`, seed data, email dedup, service/route/test rename from "user" → "profile" terminology |
| P2: Auth refactor | ✅ Done | Two-tier tokens (refresh=account, access=profile), `POST /profiles/switch`, `POST /profiles/list`, `verifyRefreshToken`, `findDefaultProfile`, scope claim validation, per-account rate limiting |
| P3: Profile CRUD | ✅ Done | `createProfile` (maxProfiles enforcement), `deleteProfile` (deletes the profile's graph, organisation, consent and code rows; a replay alone runs it), the create, delete (409 until englishstreetventures/osn#2989) and rename routes, `withProfileCrud` observability wrapper |
| P4: Client SDK | ✅ Done | Multi-session `AccountSession` storage in `@osn/client`, `listProfiles` / `switchProfile` / `createProfile` / `deleteProfile` / `getActiveProfile` methods, SolidJS `AuthContext` integration (`profiles` resource, `activeProfileId` signal), legacy session migration, Effect Schema validation on storage reads + API responses, Base64URL JWT parsing, expired token pruning |
| P5: UI | ✅ Done | Profile switcher component, create form, onboarding |
| P6: Privacy audit | ✅ Done | `passkeyUserId` column (WebAuthn correlation fix), `accountId` log redaction, privacy invariant tests, route/token/span/metric audit (all clean) |
