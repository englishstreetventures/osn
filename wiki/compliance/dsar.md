---
title: DSAR Runbook (Access, Erasure, Rectification, Portability)
tags: [compliance, gdpr, ccpa, dsar, runbook]
related:
  - "[[index]]"
  - "[[gdpr]]"
  - "[[ccpa]]"
  - "[[data-map]]"
  - "[[retention]]"
  - "[[cire]]"
  - "[[cire-auth]]"
  - "[[account-deletion]]"
  - "[[cire-vendors]]"
  - "[[dsa]]"
last-reviewed: 2026-12-30
---

# DSAR Runbook

How OSN handles a **Data Subject Access Request** (GDPR Arts. 15, 16, 17,
18, 20, 21) or a **Verifiable Consumer Request** (CCPA / state laws). One
runbook, two regimes, because the operational steps overlap.

## Endpoints and entry points

| Channel | Who uses it | Where it lands | SLA |
|---|---|---|---|
| `GET /account/export` | The account holder, self-service: Musubi's Settings → Account → "Download my data", and the screen shown while a deletion is pending | `@osn/api` — streams NDJSON | Immediate |
| `POST /account/data-link` | The account holder: Musubi's "Send me a link" | `@osn/api` — mails the account's own address a link to the download page, never the data ([[account-deletion#Emails]]) | Immediate |
| `DELETE /account` | The account holder, self-service: Musubi's Settings → Account → Danger zone ([[account-deletion#The person's side]]) | `@osn/api` — soft delete, then hard delete in 7 d | 7 d |
| `DELETE /account` (pulse-api, Flow B) | Leave Pulse without losing OSN | `@pulse/api` — soft delete + hosted-event 14-day cancellation window, after a passkey step-up (`pulse_app_delete`; a passkey added by an emailed link, an authenticator code or recovery counts once it is 72 hours old, [[account-deletion#Leaving one app takes a passkey]]) | 7 d (account) / 14 d (events) |
| `DELETE /api/organiser/account` (cire-api, Flow B) | A host removes their Cire data without losing OSN: "Remove my Cire data" in the portal's account menu | `@cire/api` — the account erasure's `host` scope, after a passkey step-up confirmed on Musubi, with the same 72-hour hold ([[cire-auth#A host removes their Cire data]]). Then refused, 409 `holds_payout_account`, while a profile of the account holds the Stripe account a live wedding's money gifts are paid into, as an owner beside another owner ([[#Art. 17 — Right of erasure]]) | Immediate once confirmed, unless refused for a payout account; the person clears that refusal themselves |
| `POST /internal/erase-cire-data` (cire-api) | The operator, for a person who asked by email to erase their Cire data and has not handed on a wedding's payout account by the time the answer is due | `@cire/api` — the account erasure's `all_but_payout` scope, behind a bearer secret the operator puts on the Worker for one run ([[#Erasing a payout account's holder by email]]) | Before the request's deadline |
| `POST /internal/delete-vendor-listing` (cire-api) | The operator, for a vendor who asked by email to have their listing removed, because nobody has claimed it or they cannot sign in | `@cire/api` — the vendor portal's own delete, behind the same bearer secret ([[#Deleting a vendor's listing by email]]) | 30 d (GDPR) / 45 d (CCPA) |
| `privacy@englishstventures.com`, named on every privacy notice (`LEGAL_ENTITY.privacyEmail`) | Anyone via email | The operator's privacy inbox, hosted by Hostinger ([[subprocessors]]) | 30 d (GDPR) / 45 d (CCPA) |
| Authorised agent | Third party with notarised authority | Same email + verification | Same; verification adds days, log it |
| Post | No one is pointed to it: the legal pages publish no postal address, by the owner's decision. A letter that arrives anyway is still a request | Whoever opens it forwards it to the privacy inbox, where it is handled as an email request | 30 d (GDPR) / 45 d (CCPA), from the day the letter arrived |

## Step-by-step for a written request

1. **Acknowledge within 72 hours** — automated reply confirming receipt and the response deadline.
2. **Identify the regime** — GDPR if EU/UK; CCPA + state laws if US-resident; treat unclear cases as both (apply the stricter rule).
3. **Verify identity** — for the account holder using the in-app endpoints, the bearer token + step-up token verifies them. For a request by email:
   - First test: email-controlled OTP to the email on file.
   - If that fails (e.g. user has lost the email): require step-up via a recovery code, OR a notarised statement of identity, OR proof of association (last login IP region, recent profile activity).
   - **Do not** require government ID for a basic DSAR — over-collection.
4. **Verify scope** — the request must specify the right exercised. "I want my data" = Art. 15 (access). "I want it deleted" = Art. 17. "I want it sent to Acme" = Art. 20 (portability). Document the inferred scope back to the requester before acting.
5. **Authorised agent path** — verify notarised power-of-attorney + the underlying user's identity per step 3. CCPA also allows the user to confirm directly.
6. **Execute** — see "Per-right execution" below.
7. **Respond** — include what was provided / deleted, the format, the lawful basis to refuse anything refused (see "Refusals"), and the right to lodge a complaint with a supervisory authority (GDPR Art. 77 — list the relevant DPA based on user's residence).
8. **Log** — add a row to `dsar_requests` (planned table) including: opened, closed, regime, right exercised, decisions, evidence path. Retain 24 months (CCPA min).

## Per-right execution

### Art. 15 — Right of access

Status: **shipped**. `GET /account/export` — bearer +
`x-step-up-token` (purpose `account_export`) gated, 1 export / 24 h / account,
streams the NDJSON bundle below. Implementation: `osn/api/src/routes/account-export.ts`
+ `osn/api/src/services/account-export.ts`; the `pulse.*`, `zap.*` and `cire.*`
sections are fetched over ARC (scope `account:export`) from the
`POST /internal/account-export` of every app in `DELETION_APPS`
(`osn/api/src/services/deletion-apps.ts`) and streamed through line-by-line,
degrading to a `{"degraded":...}` line if a bridge fails. Building Zap's inbound-ARC stack for
this also closed the gap where Zap had no `/internal` ARC surface.

The download's file name is the instance name folded to ASCII (`exportFileName` in
`osn/api/src/routes/account-export.ts`), because it goes into a `Content-Disposition`
header and a value outside Latin-1 fails the response.

Use `GET /account/export`. The endpoint returns a JSON bundle:

- `account` — explicit field list: `email`, `passkey_user_id`, `max_profiles`, `created_at`, `updated_at`. **Never includes the internal `accountId`** per the [[identity-model]] privacy invariant — `accountId` is the multi-account correlation key and must not appear in any API response, even one served to the account holder.
- `profiles[]` — rows from `users` for this account.
- `passkeys[]` — `id`, `label`, `aaguid`, `backup_eligible`, `backup_state`, `last_used_at`, `created_at`. **Not** `credentialId` or `publicKey` — those have no value to the user and could leak in transport.
- `sessions[]` — `uaLabel`, `signedInAt` (when the device signed in, as Settings shows it: `authenticated_at`, else `created_at`), `lastUsedAt`, `createdAt` (when the row was written: the sign-in or the last renewal). No session id and no IP hash: osn-api records no IP hash on a session. The one exception, a session the previous osn-api opens around a deploy, is in [[data-map]] (`sessions.ip_hash`).
- `security_events[]` — `kind`, `createdAt`, `acknowledgedAt`, `uaLabel`, `ipHash`. `ipHash` is an HMAC-SHA256 of the request's IP under the server pepper; it cannot be turned back into an address.
- `recovery_codes` — `total`, `used` (counts only; never the hashes).
- `email_changes[]` — old / new email, timestamp.
- `profile_apps[]` — which app is on for which profile, one record per row: `profileId`, `app` (`cire`, `pulse`, `zap` or a relying party's client id), `clientName` (null where no client is registered for the app), `scope` (null on a row copied from an enrolment), `enabledAt`, `disabledAt`. Rows turned off are **included** — the withdrawal itself is the person's record. Never the row's own id, nor the internal `accountId`.
- `oidc_consents[]` — the consents recorded before `profile_apps` for which no profile of the account has a row for the same app: `clientId`, `clientName` (null if the client row was hand-deleted), `profileId`, `scope`, `grantedAt`, `revokedAt`. One a row did replace is left out, since it would still read as live after the person turned the app off. Never the internal `accountId`.
- `oidc_clients_owned[]` — the relying parties this account registered via `POST /oidc/clients` (added 2026-07-24): `clientId`, `name`, `redirectUris`, `sectorIdentifier`, `createdAt`, `disabledAt`. **Never** the secret hash, never the internal `accountId`.
- `connections[]` — requester / addressee handles + status + timestamps.
- `blocks[]` — blocked handles + timestamps.
- `organisations[]` — orgs the account's profiles own or are members of.
- `organisation_invites[]` — the invites and ownership offers the account's profiles received (`direction: "received"`) or sent (`"sent"`), an expired one until the sweep deletes it, each with the organisation's handle, `kind`, `role`, `createdAt` and `expiresAt`, and the other party by handle, as `connections` and `blocks` name theirs: the inviter of a received invite (`inviterHandle`), the invitee of a sent one (`inviteeHandle`).
- `pulse.rsvps[]` — fetched via ARC from `@pulse/api`. Status, event title (if visible to the requester), timestamps.
- `pulse.events_hosted[]` — events created by the account's profiles.
- `pulse.close_friends[]`.
- `pulse.enrolment` — at most one record: what Pulse last asked osn-api to record about the account's Pulse enrolment (`state`, `joined` or `left`; `requestedAt`; `sentAt`, when osn-api answered a call made 15 minutes or more after the ask, which settles it; null until then, though the call made at once may already have delivered the state), from `pulse_enrollment_notices`, read by the account id the fan-out sends. Never the id itself. Test: `pulse/api/tests/routes/internal.test.ts`.
- `zap.chats[]` — chat ids, role, joined-at. **The content of an end-to-end encrypted chat is excluded**, because we cannot decrypt it; the user's local Zap client can export the decrypted history separately.
- `zap.c2b_messages[]` — chat id, body and time of the plain-text messages in consumer-to-business chats, such as a couple's enquiry to a vendor: every message the person wrote, and every message of a chat they were in when it opened. Someone who joined later, as a colleague who answers for a vendor does, gets only their own, so the export never hands them what others wrote (Art. 15(4)). At most the latest 5,000 ([[zap#DSAR / account-export]]).
- `cire.weddings[]` — fetched via ARC from `@cire/api` (`cire/api/src/routes/internal-account-export.ts`, `services/account-export.ts`): one record for every seat a profile of the account holds on a cire wedding, a soft-deleted wedding's included until its purge. Each has `weddingId`, `name`, `profileId` (the account's own profile holding the seat), `role`, `seatAddedAt`, `seatAddedBy` (the profile that gave the seat, the source of the data, Art. 15(1)(g)), `otherOwners` (a count; other owners are never named, Art. 15(4)), `deletedAt`, `restoreUntil` and `deletedByYou` (filled only where the requester owns the wedding or deleted it: cire never tells a co-host a wedding was deleted), and `download`: for an owner of a live wedding, the host-portal page that downloads the whole wedding, `<organiser origin>/#/w/<weddingId>/settings/export` (null unless the portal is `https:`, or `http:` on a loopback host). The wedding's own data is not in the bundle — guest data is not the owner's personal data ([[#Cire (wedding-invite) data]]), the fan-out gives each app 10 seconds for its whole answer, and NDJSON cannot carry the wedding's pictures — so the owner takes it from that download. The link works only while the account can sign in to cire: a pending deletion ends cire's organiser sessions and `/authorize` refuses the account, so the download comes before the deletion is confirmed. Past 500 seats the section ends with `{"degraded":"cire","reason":"too_many_weddings"}`. Tests: `cire/api/tests/routes/internal-account-export.test.ts`; end to end, `tools/e2e/tests/flows/musubi-step-up-email.flow.ts`.
- What Musubi AI holds, read over the service binding from the AI Worker ([[ai-worker]]), on the tiers that bind it; production binds none, so its export has no such line. It also comes while the account's deletion is pending. An amount is in millionths of a US dollar. The wallet's id is never written. Test: `osn/api/tests/services/account-export.test.ts`.
  - `musubi_ai.funds[]` — the wallet's plan periods and credits, and the included AI that counts as one of the profiles': `kind`, `group`, `amount`, `startsAt`, `endsAt`, `createdAt`.
  - `musubi_ai.fund_changes[]` — each purchase and refund: `source`, `amount`, `createdAt`.
  - `musubi_ai.permissions[]` — each approval of a product and each loan: `id`, `product`, `loan`, `profile`, `group`, `monthlyLimit`, `used`, `endedAt`.
  - `musubi_ai.free_use[]` — what each profile's free groups have spent: `product`, `profile`, `spent`.
  - `musubi_ai.calls[]` — each model call a profile ran, or that the wallet or a profile's free limit paid for. A call the person ran has `feature`, `model`, `paidBy`, `group`, `charged`, `inputTokens`, `outputTokens`, `outcome` and `at`; the model, the charge and the tokens are null where somebody else's loan paid. A call somebody else ran has only `paidBy`, `charged` and its UTC `day`, and never says who (Art. 15(4)); once its ids are cleared after 90 days ([[retention]]) it says `no_longer_known`. No prompt and no answer is kept, so none is here.
- `consents[]` — once consent records ship.
- `dsar_requests[]` — once the `dsar_requests` table ships.

**Wire format:**

- **NDJSON envelope** — one JSON object per line, prefixed by a header line `{"version":1,"sections":[...]}` and terminated by `{"end":true}`. This lets the response stream via `ReadableStream` without ever holding the full bundle in memory.
- **Per-section keyset pagination** — every multi-row section (`security_events`, `sessions`, `connections`, `pulse.rsvps`, `pulse.events_hosted`, `zap.chats`) is fetched in batches of `LIMIT 500` ordered by `id` with `WHERE id > :cursor`. No `OFFSET` (degrades on large tables).
- **ARC fan-out sub-bundles streamed** — `pulse.*`, `zap.*` and `cire.*` sections are fetched via ARC and re-serialised line-by-line into the outer NDJSON; the bridge call uses chunked transfer too.
- **Memory** — streamed: each osn section is read in keyset pages of 500 and each app's sub-bundle is piped through line by line, so the Worker never holds the whole bundle. Only `musubi_ai.calls` has a cap, below.
- **Apps one after another** — osn-api asks each app in `DELETION_APPS` in turn, 10 s each ([`routes/account-export.ts`](../../osn/api/src/routes/account-export.ts)). An app that fails, or that the tier gives no address, becomes one `{"degraded":"pulse|zap|cire","reason":"..."}` line, so the person sees the gap and can ask again later.
- **Musubi AI in pages** — osn-api asks the AI Worker for 2,000 calls at a time, 10 s for each page and at most 20 pages, before it asks the apps. A page that fails ends the section with `{"degraded":"musubi_ai","reason":"..."}`, whose reason is `threw`, `timed_out`, `refused` or `answer_outside_contract`; the pages before it stay. Past 20 pages (40,000 calls) the reason is `truncated`, and it is `not_bound` where the tier runs the Worker (`AI_EXPECTED`) but has no binding to it. Each such line also logs one error, `Musubi AI export page failed`, with the reason and the page and no id. A tier that does not run the Worker writes no line.

Auth: bearer access token + step-up token. Rate-limit: 1 export per 24 h per account.

### Art. 16 — Rectification

Three fields are user-editable in `@musubi/social`:

- **A profile's display name**, on Settings' Profile tab: "Edit name" beside the name in the card changes the display name of the profile in use (`PATCH /profiles/:profileId`, its owner only; [[identity-model]]). The name is trimmed, at most 100 characters, free of hidden and control characters and showing something, and an empty one clears it, so apps show the handle. Musubi and osn-api show the new name at once. An app signed in with Musubi through OpenID Connect holds the `name` claim it was given at sign-in until it asks again ([[oidc-provider]]); how Pulse and cire take up a new name is on their pages ([[pulse]], [[cire-auth]]).
- **The account's email**, on the Security tab. "Change email" mails a link to the new address; once its reader picks the number the tab shows, the person confirms it's them with a passkey or a link to the current address (`email_change` step-up, [[step-up]]), and the account moves. The change revokes every other session, ends the account's Cire sessions and clears the old address from its Cire guest links ([[sessions#Sign out everywhere else reaches cire]]), mails the old address, and is recorded in `email_changes` (two changes in 7 days at most; [[email-links#Email change]]). Settings' Account tab says where to change it.
- **A passkey's name**, on the Security tab, whose default the server sets at enrolment from fixed words (the authenticator's kind, the enrolling browser's coarse User-Agent label, or "Passkey", numbered on a clash).

A profile's handle is user-supplied, set when the profile is made, and is not changed, by design: other people find and address the profile by it. No route sets a profile's avatar, so there is no avatar to correct. A request by email to correct a display name is answered with the Profile tab, within the deadlines above.

`security_events` metadata and `sessions.ua_label` are observed facts, not user-supplied data; the rectification right over them is narrower under GDPR Recital 65 ("inaccuracy" must be the data itself). Document the refusal under "Refusals" if challenged.

### Art. 17 — Right of erasure

Status: **shipped**. Two flows:

- **Flow A — full OSN account delete.** `DELETE /account` on osn-api, from Musubi's Settings. Soft-deletes the account at once; once the 7-day window has passed, the six-hourly cron calls every app over ARC with the person's answers, then hard-deletes the account ([[account-deletion]]).
- **Flow B — per-app delete.** The OSN account stays, and each app's removal takes a passkey step-up ([[account-deletion#Leaving one app takes a passkey]]). A host removes their Cire data with `DELETE /api/organiser/account` on cire-api, at once, unless they hold a wedding's payout account (below, and [[#Cire (wedding-invite) data]]); to leave Pulse, `DELETE /account` on pulse-api, whose hosted events are kept 14 days for their guests ([[account-deletion#Leaving one app]]).

How the flows work — the screens, the soft delete, the seven-day window and its limited session, the fan-out to every app, the hard delete, organisations, handle holds and emails — is in [[account-deletion]]. What a request needs from it:

- **What is erased.** At the hard delete: the account, its profiles, sessions, passkeys, recovery codes, TOTP, app enrolments, connections, blocks, organisation memberships, which apps each profile has on, and OIDC consents and authorization codes; OIDC clients the account registered are disabled and unlinked; each organisation a profile owned passes to another member or is deleted ([[account-deletion#Organisations the person owns]]). In each app, what [[account-deletion#What each app does]] lists.
- **What is kept, and why.** `security_events` (12 months) and `email_changes` (90 days), with the account id they name, as security records (Art. 6(1)(c)+(f), [[data-map]]); handle holds, keyed hashes with no account id, for 30 days; and what each app reports keeping, which the `account-deleted` email repeats ([[account-deletion#What is kept after the deletion]]). The periods are in [[retention]].
- **When.** Seven days after the request, the fan-out reaches every app, and the hard delete follows once every app has finished. On a deployed tier that is 6 to 12 hours after the window ends (englishstreetventures/osn#2386), later while an app has not answered. So the person is shown the day the window ends on, never a clock time: the window screen and the scheduled email say the account is deleted "on or shortly after" that day, in the reader's own zone on the screen and in UTC, named, in the email ([[account-deletion#The end of the window]]). Musubi's privacy notice ([`PrivacyPage.tsx`](../../musubi/social/src/pages/PrivacyPage.tsx)) says "usually within a day of the date we show you".
- **Cancelling.** Until the window ends the person can keep the account: they sign in to Musubi by passkey or email and choose "Keep my account". osn-api refuses a keep from the moment the window ends (`hard_delete_at`), which can fall early in the day shown, so the screen and the email offer it before that day. Mailbox access alone is enough ([[account-deletion#What happens, in order]]).
- Backups: every production database is Cloudflare D1, whose Time Travel can restore it to any minute of the last 30 days on Workers Paid, the production account's plan, so erased rows stay restorable for up to 30 days ([[backup-dr]]). Musubi's privacy notice and Cire's host, guest and vendor notices say so.

  *Quoted 2026-11-19 from Cloudflare's [D1 Time Travel documentation](https://developers.cloudflare.com/d1/reference/time-travel/): "up to 30 days in the past (Workers Paid plan)".*
- Logs: the redacting logger keeps personal data out of log lines at write time ([[shared/observability/overview]]); Workers Logs and traces age out on Cloudflare's own retention ([[retention]]).

#### Cire (wedding-invite) data

Cire runs its **own** Cloudflare D1 + R2, separate from `osn/db` (see
[[cire]], [[cire-auth]]). The wedding and its guest data are linked to the
organiser's OSN account only by their seat, `wedding_hosts.osn_profile_id` — an
opaque profile-id string with **no cross-DB FK**. A wedding can have several
owners, each with an `owner` seat. Two consequences:

- **DSAR reachability (Art. 15 / 17 / 20).** A DSAR from the *organiser*
  reaches their cire data via their `wedding_hosts` seats. The account export
  lists every seat (`cire.weddings`, [[#Art. 15 — Right of access]]), and an
  owner downloads a whole wedding they own from the host portal as one ZIP
  (`POST /api/organiser/weddings/:weddingId/archive`, the page
  `#/w/<weddingId>/settings/export`; [[cire-development#CSV exports]]): every
  CSV the portal offers, households, vendors, the gift list, every seating
  plan, the wedding's settings and the invitation's words and questions, the
  schedule and guest list as the import reads them, and the pictures and
  uploaded spreadsheets in R2 (`cire-assets`, and the `cire-sheets` uploads
  the couple applied or reverted), with a `manifest.json` naming anything a
  limit kept out. It is owner-only, never locked by tier, and refuses a
  soft-deleted wedding as every organiser read does: an owner restores it
  first. Erasure reaches the `families` / `guests` / `rsvps` /
  `rsvp_answers` / `rsvp_household_answers` / `rsvp_questions` /
  `seating_plans` / `seating_tables` / `seating_assignments` /
  `seating_features` / `imports` rows
  under the weddings they own, and the R2 `cire-sheets` CSVs. On a
  wedding with another owner, erasing one owner removes their seat and leaves
  the wedding to the others. **A wedding never exists without an owner**
  (owner decision, 2026-11-16): an OSN account cannot be deleted while it is
  the only owner of a live wedding, and a wedding it alone owns when the
  deletion reaches cire is deleted. An owner can also delete a wedding
  themselves: `DELETE /api/organiser/weddings/:weddingId` soft-deletes it at
  once (hidden from every guest, vendor and co-host), any owner can restore it
  for 7 days, and the daily purge then hard-deletes it with every child row and
  its R2 objects — 7 to 8 days after the delete, later if the purge's daily cap
  or a payment still settling defers it ([[cire-auth#Soft-deleted weddings]],
  [[retention]]).
- **Owner-email marks are out of reach of a request, for 31 days at most.**
  When an account erasure takes a wedding's payout account holder, cire keeps
  in its deletion-record bucket a mark holding each remaining owner it told
  only as an HMAC-SHA-256 of the wedding and their profile id, under a
  cire-api key the bucket does not hold ([[data-map]], the owner-email
  marks row; [[backup-dr#Deletion records outside the databases]]). Neither an
  owner's account export nor their own later erasure reaches those digests:
  finding them would mean reading every mark and digesting the person's id
  with each mark's wedding, which no route does, and the marks hold nothing
  else of theirs. The bucket's lifecycle rule deletes each mark 31 days after its
  last write ([[retention]]).
- **No route finds the records of an unsubscribe, an unlink, a stopped digest,
  a new household code or a deleted vendor listing for a request, in their 31
  days.** Each holds ids in cire's deletion-record bucket:
  `vendor_listing_deleted` the listing's id alone, `rsvp_digest_stopped` a
  host's profile id, `household_code_replaced` a household's id,
  `household_codes_reminted` the wedding's, `guest_unlinked` a guest's id and account id, `guest_unsubscribed`
  the mailbox's hash and, when the email went to a linked account, that
  account's id ([[data-map]], the deletion records row). An object's key holds
  no id, but for all of these kinds save the vendor listing's, part of it is a
  digest of the ids, so with the ids from a person's own rows a list of the
  bucket shows which objects are theirs. No route
  does that lookup; an operator who needs the objects themselves can. An access
  answer says that these records exist, what they hold and that each goes after
  31 days at most ([[retention]]). An erasure leaves them: they are what keeps a
  restore from undoing the person's own choice, or bringing back a code their
  hosts replaced or a listing its vendor deleted
  ([[backup-dr#Deletion records outside the databases]]).
- **OSN account deletion reaches cire** over ARC
  (`cire/api/src/routes/internal-account-deletion.ts`,
  `cire/api/src/services/account-erasure.ts`), audience `cire-api`
  ([[account-deletion#The app contract]]):
  - *Preview.* Each live wedding a profile of the account alone owns is an
    open action, `cire:wedding:<id>`, with one choice, `delete`, and no
    default, so `DELETE /account` answers 409 `open_actions` until the person
    answers it, chooses "delete everything", adds another owner (the action's
    link opens the wedding's download page in the host portal, which also
    offers to add another owner, and the action is then gone) or deletes the
    wedding. Each live wedding where a profile of the account holds, from an
    owner seat, the Stripe account its money gifts are paid into, beside
    another owner, is an action too, `cire:payout:<id>` (past 20, one
    `cire:payouts:rest`), whose one choice, `close`, is its default, so it
    never blocks: it tells the person that guests cannot give money there
    until another owner connects an account, and links the wedding's Money
    gifts so they can hand over first. Any other wedding with another owner
    is not an action.
  - *Soft delete.* Only the person's organiser sessions end. The weddings and
    seats are untouched, so a cancel loses nothing.
  - *Erasure.* First, on every call, the person's organiser sessions end.
    Then, per wedding the account has an owner seat in, one D1 batch:
    the seats the call's first read found there and those seats'
    `host_rsvp_notices` rows go (a seat added since goes in a later step), and the wedding is
    soft-deleted in that batch when no owner is left, whatever was answered,
    since the rules run on the rows as they stand, naming as its deleter the
    profile whose owner seat went. The purge takes a deleted wedding with no
    owner at once, money holds still applying ([[retention]]); its log names
    a wedding's deleter only while they hold a seat on it. A batch that took
    the seat of the profile holding a live wedding's payout account mails
    each remaining owner once, as it commits, that money gifts there need a
    new Stripe account (`registry-payout-holder-erased`): the wedding's name
    and a portal link, naming no one. Then, once per
    account:
    seats below owner, at most 200 a call (a call that leaves more answers not
    finished, and the next call goes on), and the notice rows left; guest
    account links (by the account or a
    profile), first clearing `submitted_via_link` on the replies their seats
    sent; `registry_stripe_oauth_states`, `realtime_subscribe_budget` and
    the `actor:`, `asks:` and `asks-by:` rows of `owner_notice_budget`; an enquiry the person opened
    that never reached a chat, with the event details sent with it and the
    version of the words they saw as they chose to send events' names (one that
    did reach a chat keeps them with the wedding, as it keeps its messages); and every column that names a profile, cleared
    as the entries below say (`'deleted'` where the column cannot be NULL, or
    beside a time that stays or where NULL would say the guest or household
    wrote it), the deleter of every wedding the erasure deleted among them,
    once no seat of the profiles is left. A wedding the erasure deleted
    is hidden from every reader at once but stays in cire's database, with its
    guest data, until the daily purge takes it: at most three weddings a run,
    and none while an upgrade purchase or gift from the last 14 days is still
    pending, while any gift on it is disputed, however long that takes, or
    while a change to it is still writing (`purgeHeld`,
    `cire/api/src/services/maintenance-sweeps.ts`). So, just before it clears
    the deleters, the call that finishes counts the deleted weddings with no
    owner left whose deleter is one of the profiles and that `purgeHeld`
    holds, and answers them as one kept item, which the `account-deleted`
    email lists: "A deleted wedding you owned, kept until a payment or gift
    for it settles, then erased in Cire's daily clean-up." (or "<n> deleted
    weddings …"), with no date and no link. It names no wedding, since a
    wedding's name usually names the couple. Three limits: a repeat call
    after osn-api lost cire's done answer reports nothing kept, since the
    deleters are gone by then; a wedding someone else deleted and then left to
    the person alone names no profile of theirs, so it is not counted; nor is
    one an earlier "Remove my Cire data" deleted, which cleared its deleter
    then.
  - *A host removing their Cire data* and keeping the account
    ([[cire-auth#A host removes their Cire data]]): the same erasure, at once,
    for every profile of the account, after a passkey step-up the person
    confirms on Musubi (a passkey added by an emailed link, an authenticator
    code or recovery counts once it is 72 hours old,
    [[account-deletion#Leaving one app takes a passkey]]). After that
    confirmation it is refused, 409 `holds_payout_account`, while a profile of
    the account holds the Stripe account a live wedding's money gifts are paid
    into, as an owner beside another owner
    ([`organiser-account.ts`](../../cire/api/src/routes/organiser-account.ts));
    the screen marks such weddings from its first step, and the hosts'
    privacy notice states the refusal. Then it runs only once each wedding they alone own
    is answered `delete`.
    It runs with the `host` scope, which leaves their vendor listing claims and
    their guest account links as they are; everything else above goes, their
    organiser sessions included, and the other owners of each wedding they
    leave are emailed. Their organiser sessions end only once no seat of
    theirs is left, so a call that answers not finished leaves them signed
    in to call again. A wedding left with no owner is deleted at once and the
    purge takes it, later while a payment for it settles; the removal clears
    its deleter, counts nothing and answers no kept item, since the removal
    screen says this before the person confirms. They can sign in
    to cire again later and start with no weddings.

    **What stays in the Musubi AI Worker**, on the tiers that run it
    ([[ai-worker#Endings]]; production does not). The removal ends each loan
    the person made to a wedding they leave, at the next 04:30 UTC run. It
    does not touch the rest, which is part of their Musubi account and in its
    export ([[#Art. 15 — Right of access]]):

    | What | How long |
    |---|---|
    | Their own approval of Cire, with its monthly limit. It is still live, so it pays again if they come back to Cire | Until the profile or the Musubi account is deleted. No page ends one yet |
    | The rows of the loans that ended, with the profile's and the wedding's ids | Until the profile or the account is deleted, or the wedding is purged |
    | Their free use: one number, what the free weddings counted against them have spent | Until the profile or the account is deleted |
    | Their profile id as the owner a wedding's included AI counts against, where the wedding stays with other owners | Until that wedding is purged, its included AI names another owner, or the profile or the account is deleted |
    | Their profile id on model calls, as who ran one or whose free limit it used | 90 days from the call, then the Worker's `tidy` clears it. Sooner if the profile or the account is deleted |

    A person who wants these gone deletes their Musubi account, and osn-api's
    `forget` clears them.
  - *A guest removing their Cire data* and keeping the account
    ([[cire-auth#A guest removes their Cire data]]): after the same
    confirmation on Musubi, every guest account link naming the account or
    one of its profiles goes, and the replies those seats sent lose
    `submitted_via_link`, in one batch, recorded first as
    `guest_links_removed` ([[backup-dr#Deletion records outside the databases]]).
    Nothing else changes: the replies, the household's names and notes, any
    wedding they host and their organiser sessions stay. The guest data is
    the wedding's, so a guest who wants it changed asks the couple.
  - A host who cannot sign in to the organiser portal can still ask by email.
    An operator handles that request by hand, as an erasure request from an
    organiser, by the sole-owner rules of the removal above, which the hosts'
    privacy notice
    ([`hosts.astro`](../../cire/landing/src/pages/privacy/hosts.astro), "How
    long we keep it") promises: tell the person which live weddings they
    alone own and point them to each one's download; delete none of those
    until they have added another owner or agreed to its deletion in writing;
    then remove their seats and notice rows, soft-delete each wedding left
    with no owner, and clear every column that names one of their profiles as
    a host. The payout-account refusal is the portal's, and the notice states
    it for Remove my Cire data. A request by email from a person who holds a
    wedding's payout account is answered as the payout-account paragraph under
    [[#Art. 17 — Right of erasure]] says, and run as
    [[#Erasing a payout account's holder by email]] says; the notice says what
    such a request keeps.
- **Co-owners in an owner's export (Art. 15(4)).** An owner's own data
  includes the seats on their weddings, and those name other people: every
  other owner's and co-host's profile id, who added each seat
  (`wedding_hosts.added_by_osn_profile_id`), who deleted a wedding
  (`weddings.deleted_by_osn_profile_id`), and who redeemed an unlock code for
  it (`unlock_code_redemptions.redeemed_by_osn_profile_id`). An access answer
  gives the requester their own seat and role, and for each wedding the fact
  that it has other owners and how many, but not their profile ids, handles or
  roles, and not who deleted the wedding or redeemed its code unless that was
  the requester. Those identify a
  co-owner, whose rights Art. 15(4) protects; the co-owner can ask for their
  own. Who added the requester's seat **is** included: it is the source of
  the requester's data (Art. 15(1)(g)), and the portal already shows it to
  every member. The account export's `cire.weddings` section answers the
  seats this way on its own. Guest data under the wedding is not the
  owner's personal data, so it is not part of this answer at all: an owner
  reads and exports it in the portal, as a joint controller, the whole
  wedding at once from its archive download. The rest of an organiser's
  answer in the entries below — the replies and changes they wrote or
  attested, the addresses they attested, the Stripe account they connected,
  the codes they redeemed, the tasks they hold — is not in the account export
  yet: an operator answers it by hand with the queries each entry gives
  (englishstreetventures/osn#2330).
- **Who connected a wedding's Stripe account (migration
  `20261104040827_registry_stripe_connected_by`).**
  `registry_settings.stripe_connected_by_osn_profile_id` names the owner who
  ran Stripe onboarding, and so the one owner cire hands the account's
  onboarding links. An access answer includes it for each wedding where it
  names the requester, found by profile id rather than by seat, so an owner
  who has since left is answered too: `SELECT wedding_id FROM registry_settings
  WHERE stripe_connected_by_osn_profile_id = ?`. Where it names someone else it
  identifies a co-owner (Art. 15(4)), and the answer says only that the
  wedding has a connected account. An erasure request from the connector sets
  it to NULL in the same pass that removes their seats: `UPDATE
  registry_settings SET stripe_connected_by_osn_profile_id = NULL WHERE
  stripe_connected_by_osn_profile_id = ?`, which reaches every wedding they
  gave the account to as well. NULL beside an account matches no owner, so
  the account's links stay closed rather than opening to the other owners; the account itself, with the requester's identity and bank details,
  is Stripe's and theirs ([[retention]]), and an operator forwards the request
  to Stripe as that row says. Each money gift also records the account it
  was paid into (`registry_contributions.stripe_account_id`, migration
  `20261118180052`), so a refund or dispute on it still reaches the gift. An
  erasure leaves that column, as it leaves the account on the settings row:
  it is the couple's record of where each gift's money went, and it goes with
  the gift when the guest-data sweep deletes it ([[retention]]). A retired
  account's record (`registry_retired_accounts`, migration `20261119132712`)
  holds no profile id, so no access or erasure request reaches it; it goes
  with the wedding.
- **Guest DSARs.** Guests are not OSN account holders; a guest exercising a
  right is the responsibility of the wedding's owners as **joint
  controllers** (cire is their processor — see [[data-map]]). Route guest
  requests to an owner and assist as processor. An owner meets a guest's
  access request from the wedding's archive download, which holds every row
  about the guest the portal shows (their guest row, household, invitations,
  replies, meals and answers to the couple's questions, seats and gifts). Some
  answers are stored that no screen or file shows
  ([[cire-rsvp-questions#What the couple reads]]), in two tables: a guest's own in `rsvp_answers`, read by
  **guest id**, and the household's in `rsvp_household_answers`, read by
  **family id** (`guests.family_id`), which no guest id finds. A no leaves
  none to read: it deletes the guest's own, with their dietary needs, and the
  household's once nobody of it may come ([[cire-rsvp-questions#A no removes the answers]]). The rest are
  hidden from the couple in four cases:
  1. an organiser has since recorded the guest as maybe;
  2. it is a household answer, and nobody invited attends while a member has
     still to say no, or no member's own reply (a plus-one's does not count)
     holds consent that covers answers;
  3. the household's invite was withdrawn (`families.deactivated_at`);
  4. the guest's reply holds no consent that covers answers.

  Cire supplies those as processor: read both tables for every access request,
  by both ids, whatever the replies say. To erase one answer and keep the rest
  of the reply, the household's invite session sends the clear until the RSVP
  deadline (`POST /api/rsvp`), or an editor's session records the same status
  with `answers: [{ questionId, clear: true }]`
  (`PUT …/guests/:guestId/rsvps/:eventId`), naming a plus-one in
  `dietaryAttestedName`. Both pass at any plan tier. The invite's RSVP form
  offers the first, and the portal's record form the second, for an answer the
  couple can see. The last answer of a reply with no dietary needs takes its
  consent records with it.

  Cire also supplies the guest's ID in the service their file came from
  (WithJoy's `ID` column), which no screen shows: `guests.external_id` on their
  row, and the sheets in `cire-sheets` that name them, in the `WithJoy ID`
  column of a translated WithJoy file and the `Guest External ID` column of a
  before-image. The before-image of a change to the events alone has no such
  column. The archive holds the translated file of an applied or reverted
  change, and no before-image. Deleting the guest deletes the ID on their row;
  the sheets go with the `imports` rows that name them ([[retention]]).
- **Plus-ones (migration 0066).** A plus-one's `guests` row — their name, their
  replies and the link to the guest who brought them
  (`plus_one_of_guest_id`) — holds data another guest supplied, and the
  plus-one never holds the household's code. Their requests go to the
  organiser like any guest's. Access: the row, its `rsvps`, its
  `rsvp_answers`, its `guest_events` and its `seating_assignments`, found by `plus_one_of_guest_id`
  or by name within the household. Erasure has three ready paths, each deleting
  the row with its replies, answers, invitations and seats by cascade: the household removes them on the invite
  (`DELETE /api/plus-one/:guestId`) until the RSVP deadline; an editor turns
  the inviting guest's permission off, confirming the plus-one by id and
  stored name (`PUT …/guests/:guestId/plus-one`,
  `removePlusOnes: [{ guestId, firstName, lastName }]` as `GET …/guests`
  served them — a stale name is refused with `409 plus_one_named`); or the inviting
  guest is removed. The round-trip export and the change history's
  before-images leave plus-ones out, so no before-image has to be reached for
  them. **Rectification** (Art. 16): the household can rename them until the
  deadline — a rename clears the plus-one's dietary answers, their answers to
  the couple's questions and the consent record, since a new name may be a different person; an editor can correct
  the name at any time, keeping them
  (`PUT …/guests/:guestId/plus-one/name`, `:guestId` being the guest who
  brought them). See [[cire-plus-ones]].
- **Guest free text in the gift registry (migration 0057).** A guest's claim
  can carry `registry_claims.note` + `display_name`, and a contribution can
  carry `registry_contributions.message` + `display_name` — text the guest
  wrote about themselves. A guest asking to erase *what they wrote* while
  keeping the gift itself does **not** need the row deleted: null the free-text
  columns and leave `quantity` / `status` / the amount, which are facts about
  the gift rather than about the guest. Deleting a contribution row instead is
  the wrong move — it destroys the couple's record of money actually sent, and
  the registry's whole design keeps that record even when the listing goes
  (`item_id` is `ON DELETE SET NULL`). Full erasure of the household still
  works through the normal path: delete the `families` row and all three
  registry tables cascade. A note a host has **hidden** (`note_hidden_at` set,
  migration 0062) is still in the row and still the guest's data: an access
  request returns it, and an erasure nulls it the same way. The hide only
  keeps it off the couple's gift log and CSV ([[cire-registry#Hiding a note]]).
  An access answer includes `note_hidden_at`, which is a fact about the
  guest's own note, and leaves out `note_hidden_by_osn_profile_id`, which
  identifies a co-host (Art. 15(4)). An erasure that nulls the note leaves the
  pair in place; with no text they say nothing about the guest.
  The registry comes with the Gold plan tier, which is sold self-serve, so
  production can hold these rows.
- **The gift record kept after the sweep.** When it deletes the guest data
  ([[retention]] says when), the sweep deletes the gift rows but keeps, on
  `registry_settings.gift_summary_json`, each money gift's amount, currency
  and day, with no name ([[data-map]], [[retention]]). cire cannot tell who
  gave a line (Art. 11(1)), so a guest's access, objection or erasure request
  is answered under Art. 11(2): ask for the wedding, the amount and the day
  they gave, and find the line. The owner runs this query; an agent never does ([[agent-tooling#The guard hook]]).

  ```bash
  cd cire/api
  bunx wrangler d1 execute cire-db --env production --remote --command \
    "SELECT g.key AS idx, json_extract(g.value, '$.on') AS day, json_extract(g.value, '$.amountMinor') AS amount, json_extract(g.value, '$.currency') AS currency FROM registry_settings, json_each(registry_settings.gift_summary_json, '$.contributions.gifts') AS g WHERE registry_settings.wedding_id = '<wedding id>'"
  ```

  An **access** request is answered with the matching line. An **objection**
  (Art. 21) or **erasure** (Art. 17) that identifies a line removes it, and
  takes its amount and one gift off the record's totals with it — a total
  left holding the amount would keep the guest's figure inside it. Read the
  JSON out with the query `SELECT gift_summary_json FROM registry_settings
  WHERE wedding_id = '<wedding id>'`, edit it by hand: delete the entry from
  `contributions.gifts`, subtract its `amountMinor` from its currency's
  `totals` entry and 1 from that entry's `count` (where it has one) and from
  `contributions.count`. Write it back with `UPDATE registry_settings SET
  gift_summary_json = '<edited JSON>' WHERE wedding_id = '<wedding id>'`.
  Leave `gift_summary_at` alone. Where two lines match the same wedding,
  amount and day, ask the guest for nothing more — remove one; they are the
  same fact.
- **RSVP change log and organiser read state (migration 0068).** A household's
  `rsvp_changes` rows (which guest changed which reply, and when — no content)
  are part of that household's data: an access request returns them, and
  deleting the `families` row cascades them. That includes the
  `host_status_set` rows an organiser's save writes under the household when it
  sets a status and gives no dietary answer; an access answer returns them without `actor_osn_profile_id`
  (see the organiser attribution entry below). An organiser's
  `host_rsvp_notices` rows (their read marker, digest switch and digest generation,
  per wedding) are part of the organiser's cire data; removing their seat deletes the row,
  and so does an OSN account deletion, with a row that outlived its seat
  ([[#Cire (wedding-invite) data]]). See [[cire-rsvp-changes]].
- **Organiser attribution on RSVPs (migrations 0080, 0084, `20261224010629_rsvp_host_attestation`).** `rsvps.recorded_by_osn_profile_id`
  names the co-host who last wrote a guest's reply, `rsvps.dietary_attested_by_osn_profile_id`
  and `rsvps.host_attested_by_osn_profile_id` the co-hosts who attested its consent,
  the second beside the guest's or household's own record, and
  `rsvp_changes.actor_osn_profile_id` names the co-host on the
  change-log row of each save that set a status and gave no dietary answer. An access request from the household leaves all
  four out, as it leaves out
  `note_hidden_by_osn_profile_id`: they identify a co-host (Art. 15(4)), and
  the household sees only that a host wrote. They are the organiser's data in
  an organiser's access request. Erasing the household deletes the rows; an
  OSN account deletion clears the ids, as an erasure request does (below).
  Removing a co-host's seat keeps the ids: they are
  the record of who changed a guest's reply and who attested its consent
  (Art. 5(2), 7(1)), held as long as the row they sit on — the reply, or the
  change-log row's 90 days — and swept with it. An erasure request from that
  organiser replaces them instead, in the same pass that removes the seat:
  `UPDATE rsvps SET recorded_by_osn_profile_id = 'deleted' WHERE recorded_by_osn_profile_id = ?`,
  the same for `dietary_attested_by_osn_profile_id` and `host_attested_by_osn_profile_id`, and
  `UPDATE rsvp_changes SET actor_osn_profile_id = '' WHERE actor_osn_profile_id = ?`
  — never NULL, because a null writer or attester is what marks the
  household's own reply or consent, and a null actor its own change, which
  the organisers' feed and digest would then show. The consent records themselves stay, as evidence an organiser attested;
  an emptied change-log row still says an organiser set the status, by its kind.
  An organiser's access request finds these by profile id, not by seat, so a
  co-host whose seat was removed is answered too:
  `SELECT wedding_id, kind, created_at FROM rsvp_changes WHERE actor_osn_profile_id = ?`,
  and `SELECT … FROM rsvps WHERE recorded_by_osn_profile_id = ? OR dietary_attested_by_osn_profile_id = ? OR host_attested_by_osn_profile_id = ?`.
  The answer gives, per wedding, the time and kind of each save and which
  replies they last wrote or attested; guest, household and event ids or names
  go in only for a wedding where the requester still holds a seat, since
  outside it they are other people's data (Art. 15(4)).
- **Guest email addresses (migration `20261026144244_guest_emails`).** A guest's `guests.email` and its
  consent record (`email_source`, `email_consent_at`, `email_consent_version`,
  `email_attested_by_osn_profile_id`) are the guest's data, and their requests
  go to an owner like any guest's. Access: the six columns on their row
  (`email_hash` included); any `email_suppressions` row whose `email_hash`
  equals the SHA-256 of `wedding_id + ":" + address` (a removal, with the
  address as they spell it) or of `wedding_id + ":mailbox;" + mailbox` (an
  unsubscribe, with a `+tag` taken off at the providers `guestMailbox` names,
  and the dots for Gmail), or is the
  latter after `seat:` (a seat's own address, stopped with its linked account's
  emails; the list holds no address, so a row is found only by hashing the
  requester's); and the copies in the wedding's change history — read the `Guest Email` column of each object
  its `imports` rows name in `cire-sheets` (uploads, editor drafts, previews,
  before-images). The attester's profile id identifies a co-host:
  an access answer says the hosts added the address, not which host
  (Art. 15(4)). Rectification (Art. 16): the guest replaces the address on
  the invite; an address the hosts added that it replaces is recorded as the
  seat's opt-out (`reason = 'guest_corrected'`), so a later sheet or revert
  does not put it back unseen. Erasure: the guest removes the address on the
  invite at once, which also records their opt-out — for the wedding when the
  hosts added it, for their own seat alone when they gave it themselves
  (`reason = 'guest_removed_own'`); an owner or editor removes
  it in the guest editor; deleting the guest deletes the row. A guest asking never to be
  emailed again keeps their suppression row, which is the record of that
  objection (Art. 21(3)); deleting it as well is erasure of the objection, and
  an operator does it by hand on request.
  The mailbox's hash also finds its `email_confirmation_asks` row (how often it
  was asked to confirm after an unsubscribe, and when last). The guest's
  `guest_comms_log` rows are found by their `guest_id`: which wedding emails went, were skipped or failed, and when; no
  address is kept there. How many confirmation emails the mailbox had that day
  sits in `owner_notice_budget` under a keyed tag of it (`asks-to:`, and
  `asks-by:` with the host's profile id). Only cire-api's
  `CIRE_GUEST_LINK_SECRET` can work out which tag is whose, and the rows go
  with the next confirmation email or owner notice after the day. An
  unsubscribe from a guest email to the address deletes it from every guest of the
  wedding who has it and leaves an `unsubscribed` suppression row, which is
  treated as the objection above. Only the confirmation link sent to that
  mailbox lifts it ([[cire-guest-comms#Confirmation]]). When
  the guest who made another opt-out for the whole wedding has been deleted,
  saving the address again on any seat's invitation undoes it. A
  guest whose seat is linked to a Musubi account is mailed at that
  account's address instead, on the hosts' legitimate interest in reaching a
  guest where they use the account they linked (Art. 6(1)(f); how to object is
  in [[#Art. 21 — Right to object]]). It is kept in
  `guest_account_links.account_email` with the
  link-box wording's version (`email_notice_version`) and the time of any stop
  (`mail_stopped_at`); access finds it by the account id with the rest of the
  link, and erasure goes with the link. An account that was unsubscribed leaves
  an `account_stopped` row, a hash of its address that names no account, where
  that address had no row yet, and another for any other address its seat had,
  so erasing the account does not start the emails again; access finds them by
  hashing the account's address and any other the requester names. Each of its
  links also leaves a row that holds the link's id after `link:` and names the
  link's seat, found by that seat's `guest_id`; it says the seat's emails were
  stopped, and stays, matching no link, after the link goes. That part of the
  answer goes to the requester alone: hosts are told that the seat stopped its
  emails, never the account's address. Only the linked account can unlink a seat, and no host can, so when a guest's seat is linked to an account
  that is not theirs, an operator deletes the link by hand on request.
  The same hand delete — by
  `(wedding_id, email_hash, guest_id)` — clears an opt-out another household
  made against someone's address the hosts had put on its seat, when the person whose address it is asks. An erasure request from the
  attesting **organiser** replaces their id in the same pass that removes their
  seat: `UPDATE guests SET email_attested_by_osn_profile_id = 'deleted' WHERE email_attested_by_osn_profile_id = ?`
  (never NULL, which would read as the guest's own consent);
  the address and the rest of its record stay, as evidence an organiser
  attested. A revert never writes the id back: a restored record names its
  attester only while they hold a seat on the wedding.
- **Unlock-code redemptions.** `unlock_code_redemptions.redeemed_by_osn_profile_id`
  names the owner who redeemed a code for a wedding. It is the organiser's data
  in an organiser's access request. An erasure request from that organiser nulls
  it, in the same pass that removes their seat:
  `UPDATE unlock_code_redemptions SET redeemed_by_osn_profile_id = NULL WHERE redeemed_by_osn_profile_id = ?`.
  The row stays, so the code's use and the wedding's tier keep their record; it
  goes with the wedding when the purge deletes it ([[retention]]).
- **Checklist assignments (migration 0091).** Each `task_assignees` row names
  a `wedding_hosts` seat holding a task and when it was put on it, so which
  tasks an organiser holds is part of their cire data. An access request finds
  them through the requester's seats:
  `SELECT a.wedding_id, t.title, t.status, a.assigned_at FROM task_assignees a JOIN wedding_hosts h ON h.id = a.host_id AND h.wedding_id = a.wedding_id JOIN tasks t ON t.id = a.task_id WHERE h.osn_profile_id = ?`.
  The other seats on the same tasks are their co-holders, other people's data
  (Art. 15(4)), so the export leaves them out. Removing the seat — an erasure,
  an owner removing them, or their own leave — deletes every one of its rows
  through the foreign key (ON DELETE CASCADE) and keeps the tasks, which are the
  wedding's planning record, with their other holders, so no separate step is
  needed. An OSN account deletion removes the seat, so its assignments go
  with it. Until the first
  cire-api release after the one shipping 0091 reaches production drops it
  (englishstreetventures/osn#1636), `tasks.assigned_host_id` (migration 0087)
  also holds, per task, the seat that held it when 0091 copied it onto
  `task_assignees`, read and written only by the Worker before 0091 if it
  serves again; an access request reads it too,
  `SELECT t.wedding_id, t.title FROM tasks t JOIN wedding_hosts h ON h.id = t.assigned_host_id WHERE h.osn_profile_id = ?`,
  and removing the seat clears it (ON DELETE SET NULL). See
  [[cire-checklist-tasks#Assignees]].
- **Mentions in task notes.** A task's notes may mention an organiser by their
  seat id, `@[whost_…]` inside `tasks.notes`. An access request finds them
  through the requester's seats:
  `SELECT t.wedding_id, t.title, t.notes FROM tasks t JOIN wedding_hosts h ON h.wedding_id = t.wedding_id WHERE h.osn_profile_id = ? AND instr(t.notes, '@[' || h.id || ']') > 0`.
  Read each note before it goes out: it may name other people (Art. 15(4)).
  Removing the seat leaves the token in the text, where it names nobody: the
  seat id is a random key, the row that tied it to a profile is gone, and every
  reader of the portal sees "a co-host". So an erasure needs no separate step in
  our storage. A `tasks.csv` or a wedding archive an owner downloaded earlier
  still prints the name, and so does a `run-sheet.csv` or a printed run sheet,
  which any co-host or helper may hold: that copy is theirs, as with every
  download ([[retention]]), so say so in the reply. A name
  someone typed as plain text is not a mention, and is found and edited by hand.
  See [[cire-checklist-tasks#Notes and mentions]].

**OSN account deletion and cire — decision: refuse until the person acts**
(owner, 2026-11-16: "weddings shouldn't exist without owners"; "Refuse until
they act"). A wedding belongs to its owners together, so one owner's account
deletion takes only their seat while another owner remains. A wedding the
person alone owns is theirs to settle before they go: add another owner, delete
it, or answer `delete` (or "delete everything"); nothing of it, or of them,
outlives the account in cire. The organiser attribution ids
(`rsvps.recorded_by_osn_profile_id`, `rsvps.dietary_attested_by_osn_profile_id`,
`rsvps.host_attested_by_osn_profile_id`, `rsvp_changes.actor_osn_profile_id`, `guests.email_attested_by_osn_profile_id`
and the rest) are cleared by the erasure as an organiser's erasure request
clears them; the replies and consent records they sat on stay, as evidence an
organiser attested ([[dpia/cire-guest-data]]).

**Refusals permitted** under Art. 17(3):

- Legal-obligation retention (e.g. Pulse ticketing receipts under tax law — once paid Pulse ticketing lands).
- Establishment / exercise / defence of legal claims (open dispute, abuse-report under investigation).
- Public-interest archiving (N/A here).

Document refusals in the response with the specific exemption.

**Not an Art. 17(3) refusal: a payout account the person holds.** "Remove my
Cire data" is refused, 409 `holds_payout_account`, while a profile of the
account holds the Stripe account a live wedding's money gifts are paid into, as
an owner beside another owner ([[account-deletion#Leaving one app]]). The owner
chose it, weighing that it holds up a request to erase, so that no couple's
money gifts are paid into the account of someone who has left. It is none of
the exemptions above, and the person can clear it: they hand money gifts to
another owner or disconnect the account in that wedding's Money gifts, or
another owner replaces the account ([[cire-registry#Retiring an account]]);
then the removal runs. It holds back the whole removal, not only the seat the
account is tied to. Deleting the Musubi account is never refused on it: that
erasure takes the seat, which closes the wedding's money gifts. A person who
asks by email to erase their Cire data alone while they hold such an account is
told these ways on. If the account is not handed on before the month to answer
ends (Art. 12(3)), everything of theirs in Cire is erased except the one owner
seat that holds the payout account, and the answer tells them how to clear that
seat (the owner's decision, 2026-11-27). The operator runs that erasure as the
next section says; the hosts' privacy notice says what such a request keeps.

#### Erasing a payout account's holder by email

`POST /internal/erase-cire-data` on cire-api
([`internal-operator-erasure.ts`](../../cire/api/src/routes/internal-operator-erasure.ts))
runs the account erasure in its `all_but_payout` scope: everything an account
deletion takes from Cire — every other seat, the notice rows, organiser
sessions, guest account links, Stripe OAuth states, budget rows, and every
column that names one of the profiles — but each owner seat whose profile holds
a live wedding's payout account beside another owner. That seat keeps its RSVP
notice row, who gave it (`wedding_hosts.added_by_osn_profile_id`, cleared only on
the seats the person gave others) and the wedding's record of who holds the
account (`registry_settings.stripe_connected_by_osn_profile_id`), so money gifts
there stay open. The person need not sign in. On production the owner runs every step
below under their own Cloudflare login; an agent never does. Run each command
from the repository root, starting it with a space so fish keeps it out of the
shell's history: the lookup carries the person's address in hex, and the call
their profile ids.

1. **Find the account's profiles.** Save the address the request came from,
   exactly as written, in a file with an editor (`~/cire-erasure.address`),
   never typed into a command: an address can carry quotes. Turn it into hex,
   lower-cased as osn-api stores it once the editor's newline is trimmed, and
   look the account up by that hex on osn's production database, so nothing in
   the address reaches the query as SQL:

   ```bash
   bun -e 'const a = (await Bun.file(`${Bun.env.HOME}/cire-erasure.address`).text()).trim().toLowerCase(); console.log(Buffer.from(a).toString("hex").toUpperCase())'
   bunx wrangler d1 execute osn-db-prod --remote --env production --config osn/api/wrangler.toml --command \
     "SELECT a.email, u.handle, u.id FROM users u JOIN accounts a ON a.id = u.account_id WHERE hex(a.email) = '<the hex>' AND a.deleted_at IS NULL"
   ```

   Check that every row's `email` is the request's address. Each row is one
   profile id; the call names every one. No row: first check the saved address
   against the request character by character; then the account is gone, or
   in its deletion window, whose erasure reaches Cire at its end.
2. **Put a fresh secret on the Worker for this run**, in files outside the
   repository that only you can read. It never goes in a command line or a
   shell history, and the route answers 503 without it:

   ```bash
   touch ~/cire-erasure.secret ~/cire-erasure.header
   chmod 600 ~/cire-erasure.secret ~/cire-erasure.header
   openssl rand -hex 32 | tr -d '\n' > ~/cire-erasure.secret
   bunx wrangler secret put CIRE_OPERATOR_ERASURE_SECRET --env production --config cire/api/wrangler.toml < ~/cire-erasure.secret
   printf 'authorization: Bearer ' > ~/cire-erasure.header; cat ~/cire-erasure.secret >> ~/cire-erasure.header
   ```
3. **Call it**, with the profile ids from step 1:

   ```bash
   curl -sS -X POST https://api.cireweddings.com/internal/erase-cire-data \
     -H @$HOME/cire-erasure.header -H 'content-type: application/json' \
     -d '{"profileIds":["usr_…","usr_…"]}'
   ```

   - **409 `open_actions`**: the account alone owns the live weddings it
     names. Handle them as the by-email bullet under
     [[#Cire (wedding-invite) data]] says: delete none until the person has
     added another owner or agreed to its deletion in writing. Then call again
     with `"choices":{"cire:wedding:<id>":"delete"}` for each agreed wedding, or
     `"deleteEverything":true` when they agreed to all. A wedding the account
     comes to own alone during a call (its other owner leaves) is kept, the
     call answers 202, and the next call names it here. A wedding already
     deleted needs no answer: its seats go.
   - **202 `not_finished`**: more than three owned weddings, more than 200
     seats below owner, or a wedding to ask about. Call again with the same
     body until it answers 200 or 409.
   - **200 `done`**: check `profiles` equals the number of rows step 1 gave; a
     profile left out keeps its seats, and the call is run again with it.
     `keptSeats` names each wedding whose seat was kept, with `moneyGifts`, its
     Money gifts page (`keptSeatsMore: true` means more than 50; the person sees
     them all in the portal). `kept` repeats the account erasure's kept item,
     the deleted weddings the purge still holds.
   - **404 `unknown_account`**: osn-api knows no live account behind one of the
     profiles (a typo, a profile deleted since, or an account in its deletion
     window). **409 `several_accounts`**: the profiles belong to two accounts.
     **503**: no secret on the Worker, osn-api unreachable, or the request could
     not be recorded ([[backup-dr#Deletion records outside the databases]]).
     None of these writes anything.
4. **Take the secret off**, the same day:
   `bunx wrangler secret delete CIRE_OPERATOR_ERASURE_SECRET --env production --config cire/api/wrangler.toml`,
   then `rm ~/cire-erasure.secret ~/cire-erasure.header ~/cire-erasure.address`.
   A production release that ships cire-api refuses while the secret is on
   it, which holds back the whole release; a release that leaves cire-api out
   does not look ([[production-deploy#3.2 cire-api (Cloudflare Worker)]]).
5. **Answer the person**, as [[#Refusals]] asks of a request met in part:
   what was erased; each kept wedding by name, and why its seat was kept — they
   connected the account its money gifts are paid into, and the owner decided
   that no couple's money gifts are paid into the account of someone who has
   left; how to clear it — in that wedding's Money gifts, hand money gifts to
   another owner or disconnect the account (the link), then remove the rest
   with Remove my Cire data in the portal's account menu, or reply and the
   operator runs the call again, which then takes the seat; that until then
   they are still an owner there and get the emails Cire sends that wedding's
   owners, the daily RSVP email among them unless they turn it off; the kept
   item, if any; and their right to complain to a supervisory authority and
   to a judicial remedy.
6. **Log the run** as step 8 of [[#Step-by-step for a written request]] says,
   naming the operator who ran it and the date, with no wedding names
   ([[access-control#Internal admin actions on user data]]).

The answer names weddings, so it stays in the operator's terminal: never paste
it into an issue, a pull request or a CI log. The route's own log lines and
its counter, `cire.operator_erasure.requests`, carry counts and outcomes only.

#### Vendor listings

No account export holds a vendor's listing, so a vendor's request comes by
email. The three procedures below are the owner's to run on production, under
their own Cloudflare login; an agent never does. Run each command from the
repository root, starting it with a space so fish keeps it out of the shell's
history.

**Access and portability (Arts. 15 and 20).** Verify that the request comes from
the address on the listing, or from an admin of the organisation that owns it.
Gather, from cire's production database by the listing's id:

- the `directory_vendors` row, and its `directory_vendor_categories`;
- its `directory_vendor_photos` rows, with the two objects each names in
  `cire-assets` (`image_key` and `card_image_key`): the pictures themselves go in
  the answer, beside the words the vendor wrote for each;
- its `directory_vendor_packages`;
- its `vendor_availability`, the calendar;
- its `vendor_claims`: the address each claim link was made for, when it was made
  and used, and never `token_hash`.

Leave out other people's data (Art. 15(4)): a profile id in the listing's claim
columns is given only to the person it names. The messages a vendor's staff wrote
to couples are in each writer's own account export (`zap.c2b_messages[]`). Fetch
an object with
`bunx wrangler r2 object get cire-assets/<key> --remote --file <name>.webp`.

#### Deleting a vendor's listing by email

`POST /internal/delete-vendor-listing` on cire-api
([`internal-operator-erasure.ts`](../../cire/api/src/routes/internal-operator-erasure.ts))
runs the delete the vendor portal runs
([[cire-vendors#Deleting a listing]]): its deletion record first, then the listing
with its photos, packages, categories, calendar and claim links, its enquiries
closed, then the photos' objects. Never delete the row by hand: only the route
writes the record that lets a replay take the listing again after a restore. Point
an admin who can sign in to **Delete listing** in the portal instead.

1. **Find the listing**, by the address on it. Save the request's address in
   `~/cire-erasure.address` and turn it into hex as step 1 of
   [[#Erasing a payout account's holder by email]] does, then:

   ```bash
    bunx wrangler d1 execute cire-db --remote --env production --config cire/api/wrangler.toml --command "SELECT id, name, listed, owner_org_id, review_org_id FROM directory_vendors WHERE hex(lower(email)) = '<the hex>'"
   ```

   No row: ask the person to write from the address the listing shows, or verify
   them as step 3 of [[#Step-by-step for a written request]] says. For a listing an
   organisation owns, the request comes from that address or from an admin of the
   organisation.
2. **Settle a claim that waits.** When `review_org_id` is set, decide the claim
   first ([[cire-vendors#Operator review of claims]]): confirm it, and its
   organisation can delete the listing itself, or reject it and go on.
3. **Put a fresh secret on the Worker**, with the commands of step 2 of
   [[#Erasing a payout account's holder by email]].
4. **Call it**, with the id from step 1:

   ```bash
    curl -sS -w '\n%{http_code}\n' -X POST https://api.cireweddings.com/internal/delete-vendor-listing -H @$HOME/cire-erasure.header -H 'content-type: application/json' -d '{"listingId":"dv_…"}'
   ```

   | Answer | What it means |
   |---|---|
   | 200 `{"deleted":true}` | Done |
   | 400 `invalid_request` | The id is not a listing's: check it |
   | 401, or 429 | The bearer is not the secret on the Worker: make the header file again, after a minute for a 429 |
   | 404 `listing_not_found` | No such listing, or it was claimed while the call ran: do step 1 again |
   | 409 `listing_awaiting_confirmation` | A claim waits: step 2 |
   | 503 `deletion_not_recorded` | The record could not be written, and nothing was deleted: call again |
   | 503 `unavailable` | No secret on the Worker: step 3 |
   | 500 `internal_error`, or no answer | Do step 1 again: call again if the listing is still there |
5. **Take the secret off**, the same day, as step 4 of
   [[#Erasing a payout account's holder by email]] says.
6. **Answer the person**: the listing is gone, with its photos, packages and
   calendar. Each couple keeps their own copy of the business's contact details
   and their enquiry, and a chat stays, as the vendors' notice says. The delete
   does not cancel Cire Vendor Pro: when the organisation pays for it, settle that
   with them.
7. **Log the run** as step 8 of [[#Step-by-step for a written request]] says, with
   no business name ([[access-control#Internal admin actions on user data]]).

#### Taking a person's photo off a vendor's listing

A listing's photo can show people who are not the vendor's: a couple, their guests
or a child. Cire's notices tell them to write to the privacy address, saying which
vendor and which photo. The photo is held on legitimate interests ([[data-map]]),
so such a request is an objection and an erasure request (Arts. 21 and 17), and a
report under the DSA's Art. 16 ([[dsa]]). It is met by taking the photo off. No
account is needed to ask, and no proof of identity is asked for: the person says
which photo, and who in it they are or act for.

1. **Find the photo.** Browse in the host portal shows a live listing to anyone with
   a seat on a wedding: open the vendor's there, find the photo the person describes,
   and copy its picture's address. The photo's id is the `dvp_…` before the `?`.
   With no seat, or for a listing that is not live, find the listing's id as step 1 of
   [[#Deleting a vendor's listing by email]] does, by the address on it or, with
   `WHERE name = '…'`, by its name. Then read its photos:

   ```bash
    bunx wrangler d1 execute cire-db --remote --env production --config cire/api/wrangler.toml --command "SELECT id, alt_text, image_key FROM directory_vendor_photos WHERE directory_vendor_id = 'dv_…' ORDER BY position, id"
    bunx wrangler r2 object get cire-assets/<image_key> --remote --file <id>.webp
   ```

   Delete the files once the photo is found. When more than one photo could be meant,
   ask the person.
2. **Delete its row, then its two objects**, which the first command names:

   ```bash
    bunx wrangler d1 execute cire-db --remote --env production --config cire/api/wrangler.toml --command "DELETE FROM directory_vendor_photos WHERE id = 'dvp_…' RETURNING directory_vendor_id, image_key, card_image_key"
    bunx wrangler r2 object delete cire-assets/<image_key> --remote
    bunx wrangler r2 object delete cire-assets/<card_image_key> --remote
   ```

   The photo stops opening at once; a browser that has shown it can keep its own
   copy for up to an hour. After a restore of `cire-db` the row can come back, with
   no picture ([[backup-dr#Failure modes and mitigations]]).
3. **Tell the vendor**, at the listing's email address: which photo went, that a
   person shown in it asked, and that they can write back if they disagree. Do not
   say who asked. When the listing has no email, use another contact it shows, and
   when it shows none, note in the log that the vendor could not be told.
4. **Answer the person**: the photo is off, and a vendor's own site or social
   pages are the vendor's to change.
5. **Log it** as step 8 of [[#Step-by-step for a written request]] says, naming
   neither.

### Art. 18 — Restriction of processing

Sets `accounts.processing_restricted_at`. The column exists and `findAccountById` reads it, but **nothing writes it and no route enforces it yet** — an operator sets it by hand in the DB, and the intended effect (account cannot post events, send messages, accept connections, while data is preserved) is not enforced in code. Used pending dispute.

The change-notice run skips a restricted account ([[change-notices#Who gets it]]), while Musubi's privacy notice and terms promise the email to every account holder. When you set the column, tell the person that change notices stop until the restriction is lifted.

### Art. 20 — Portability

Same `GET /account/export` JSON bundle. Format is machine-readable + commonly used. Per Art. 20(2), where technically feasible, we will offer direct transmission to another controller — defer this until requested in practice; not mandatory under "technically feasible" if no industry-standard receiver exists.

### Art. 21 — Right to object

Today: no marketing email. [[data-map]] names every processing that rests on
legitimate interests (Art. 6(1)(f)); an objection can be made to each. Objection
to fraud detection / security = account suspension (we cannot serve the user
without those). Document.

**A wedding's emails at a linked Musubi account's address** (cire) rest on the
hosts' legitimate interest in reaching a guest where they use the account they
linked ([[dpia/cire-guest-data#2. Necessity and proportionality]]). The guest
objects in any of these ways, and gives no reason:

- The stop link in an email sent there. It deletes Cire's copy of the address,
  and this wedding's emails end at every seat the account is linked to, whether
  or not the seat has another address.
- Unlinking on the invitation, or "Remove my Cire data" in the portal. Cire's
  copy of the address goes with the link. A stop already made stays.
- Writing to the privacy address, which the stop link's page names when a link
  does not open. Nothing in the product takes this request: it is done by hand.

Emails at the address a guest or a host gave rest on consent, so stopping those
withdraws it ([[#Art. 17 — Right of erasure]], "Guest email addresses").

If a marketing channel ever lands (e.g. event-host newsletter from
Pulse), this becomes operational: object → flag account → exclude from
future sends.

## Refusals

When refusing in whole or part, the response must:

- Identify the request and the refused part.
- State the exemption with the article reference.
- Inform of right to complain to the supervisory authority (list relevant DPA with contact link).
- Inform of right to a judicial remedy.
- Be sent within the same 30 / 45 day deadline as a positive response.

Refusals get logged in `dsar_requests` with `decision: refused` + `exemption: <article>`.

## Verification thresholds for "manifestly unfounded or excessive"

Per GDPR Art. 12(5), we may charge a reasonable fee or refuse if a request is manifestly unfounded or excessive. In practice:

- Repeated identical request <30 d after the prior — refuse OR charge.
- Request that requires disproportionate effort relative to benefit — limited grounds; document carefully.
- Request submitted to harass (threats, automation) — refuse.

Default position: do the work. Refusals are exceptional and have to survive a DPA challenge.

## Escalation

| Trigger | Action |
|---|---|
| Request from a minor's parent | Treat as legitimate; verify per COPPA process. |
| Request invokes "right to be forgotten" against indexed search engines | Out of scope (we are not the search engine); inform requester. |
| Request claims breach has occurred | Treat as breach notification; trigger [[breach-response]]. |
| Authority subpoena vs DSAR | Different flow; route to legal counsel. |
| A request by email to erase Cire data from a person who holds a wedding's payout account, not handed on as the month ends | Erase everything of theirs in Cire but the held seat, and tell them how to clear it, before the month ends ([[#Erasing a payout account's holder by email]]). |

## Project changes required

Not built yet:

1. `dsar_requests` table for audit log.
2. Automated acknowledgement of mail to `privacy@englishstventures.com`.
3. Postal address on the legal pages — not to be built: they publish no postal address, by the owner's decision.
4. Internal triage doc with the team rotation.
5. SLA monitoring (alert when a request is >25 d unresponded).
6. **Cire DSAR export** — built: the `cire.weddings` section of
   `GET /account/export` and the owner's whole-wedding archive
   ([[#Cire (wedding-invite) data]]). The organiser attribution records listed
   there are still answered by hand (englishstreetventures/osn#2330).
