---
title: Cire guest comms pipeline
tags: [systems, email, weddings, privacy]
related:
  - "[[cire]]"
  - "[[email]]"
  - "[[cire-auth]]"
  - "[[cire-rsvp-changes]]"
  - "[[data-map]]"
  - "[[retention]]"
  - "[[dpia/cire-guest-data]]"
  - "[[free-tier-limits]]"
last-reviewed: 2026-12-16
---

# Cire guest comms pipeline

Every email a wedding sends its guests goes through one service, `guestCommsService` in [guest-comms.ts](../../cire/api/src/services/guest-comms.ts). It decides who is mailed, asks an address to confirm before its first email, sends through Resend's keyed batch, logs what came of every address, and builds the two links every email carries. No host-facing route calls it yet: the portal's send screen and the scheduled emails come with their own issues (englishstreetventures/osn#2470, #2471, #2472, #1392 and #1393).

## Who is mailed

One read takes every seat of the households asked for, in a live wedding, with its suppression (as the guest table computes it), its address's confirmation, its account link and whether the same kind of email went to it in the last 10 minutes. For each seat, the first rule that matches decides ([guest-comms-plan.ts](../../cire/api/src/services/guest-comms-plan.ts)):

| Rule | Log row |
|---|---|
| The hosts' preview household | `skipped` / `host_preview` |
| A withdrawn household | `skipped` / `withdrawn` |
| A seat linked to a Musubi account and stopped from its link (below), whether or not an address is kept | `skipped` / `suppressed` |
| A seat linked to a Musubi account, with an address kept (below) | mailed there, unasked |
| The address is suppressed for this seat | `skipped` / `suppressed` |
| An earlier seat of the same household has the same address, or a later one has it confirmed | `skipped` / `same_address` |
| The address is not confirmed for this seat | `skipped` / `unconfirmed`, and an `address_confirmation` email in its place when its asks allow |
| Otherwise | mailed |

A seat that would be mailed is `skipped` / `repeat` instead when the same kind of email went to the same guest within `REPEAT_WINDOW_S` (10 minutes).

A seat with no address of its own, no account address kept and no stop on its link is counted (`noAddress`) and never logged. A linked seat never joins `same_address` with an unlinked one. Where two seats of a household share an address, the one it is confirmed for is the one mailed.

## Confirmation

`email_confirmations` holds one row per wedding and address hash: the address is confirmed, and since when. A seat counts as confirmed only when that time is later than its own `guests.email_confirm_after`, if it has one ([[#A fresh confirmation]]).

An address is asked to confirm on the hosts' first send to it. The limits count a **mailbox**, not a spelling: `guestMailbox` in `@cire/guest-email` takes a `+tag` off, and the dots too for gmail.com and googlemail.com, which count as one. `email_confirmation_asks` is keyed by that spelling's hash; the email still goes to the address as typed.

| Limit | Value |
|---|---|
| Asks to one mailbox, per wedding | 3, at least 7 days apart |
| Asks to one mailbox, per send | 1, through the first seat with it |
| Asks to one mailbox, over every wedding | 5 a UTC day (`ASKS_PER_MAILBOX_PER_DAY`), counted in `owner_notice_budget` under `asks-to:<tag>` |
| Asks one host profile may make of one mailbox, over all its weddings | 2 a UTC day (`ASKS_PER_HOST_AND_MAILBOX_PER_DAY`), counted in `owner_notice_budget` under `asks-by:<OSN profile id>:<tag>` |
| Asks one host profile may cause, over all its weddings | 1,000 a UTC day (`ASKS_PER_HOST_PER_DAY`), counted in `owner_notice_budget` under `asks:<OSN profile id>` |

The tag is an HMAC-SHA-256 of the mailbox under a key of its own from `CIRE_GUEST_LINK_SECRET` (`mailboxTag` in [guest-comms-links.ts](../../cire/api/src/lib/guest-comms-links.ts)), since no wedding keys these counts and a plain hash could be tested against a guessed address. An ask is counted in the batch that claims it and given back when its email does not go.

A seat past a limit of its own wedding or of the host's profile is `skipped` / `unconfirmed` with no ask, in the preview and in the send. The 5 a day over every wedding works differently, so that a send does not tell its host when a mailbox has reached it:

- The preview does not read that count.
- An ask past it counts for the wedding and the host's profile exactly as one that was made: one of the wedding's 3, the 7-day wait from now, and one of each of the profile's two limits. It does not count against the mailbox's 5. The next ask comes a week later.
- No email is written for it, and its log row is `address_confirmation`, `skipped` / `mailbox_full`. When the batch does not go, the ask is given back with the others.

After 3 asks, made or held back, the wedding asks the mailbox no more until a guest saves the address on the invitation. That starts the count of 3 again and leaves the 7-day wait as it is: the next ask still comes no sooner than a week after the last. The guest privacy notice says so; the email, which promises no number, does not. `send` takes the profile id of the host it is for, and a scheduled send names the host who scheduled it.

### The wedding's name in the confirmation email

This one email goes to an address nobody has confirmed, so the hosts' words in it are no more than a plain name. [guest-address-confirmation.ts](../../shared/email/src/templates/guest-address-confirmation.ts) normalises the name (NFKC), takes out emoji and characters nobody sees, and shows what is left only when it holds nothing but letters of any script, digits, spaces and `& + ' ’ - – , . ( )`, with a full stop only at the end of a word, at most 4 digits, at most 60 characters and at least one letter. Otherwise the subject, the body and the footer all say "a wedding on Cire". Every other guest email shows the full name.

## Sending

Delivery is on only when the `EmailService` has `sendKeyedBatch` (the Resend transport) and links are configured (`CIRE_GUEST_LINK_SECRET`, the API origin and the privacy notice URL). cire-api holds no `RESEND_API_KEY` on any tier, so delivery is off everywhere: a send logs `not_sent` / `delivery_off` and asks nothing.

With delivery on, messages go in batches of 100, one after another, under the key `guest-comms/<send id>/<n>`, each allowed 10 seconds. Each batch is composed and its links sealed just before it goes. Then one D1 call does three things at once:

1. settles the batch before it, and gives back the asks whose emails did not go;
2. claims this batch's asks against every limit in [[#Confirmation]], and counts them;
3. writes this batch's log rows as `unknown`.

**The log row is the claim on the email.** The insert checks each seat again as it writes: the household and wedding are live, the address or the account link is as the read found it, nothing has stopped it since, and no other send has taken the same guest and kind in the last 10 minutes. A row that fails is written `skipped` (`changed`, `suppressed` or `repeat`), and only a row written `unknown` is mailed. So two sends at once mail nobody twice, and a send cut off anywhere leaves no email unlogged and no ask claimed for an email it did not log.

| Resend answers | Rows | The send |
|---|---|---|
| Accepted | `sent`; an address it refused alone `failed` / `refused` | goes on |
| 4xx other than 409 and 429, an error with no status, or a render failure | `failed` | goes on |
| 429 | this batch and every later one `not_sent` / `rate_limited` | stops |
| Timeout, network error, 409, 5xx | retried once under the same key: `sent` if the retry is accepted, else `unknown` whatever the retry says, its asks kept; later rows `not_sent` / `send_stopped` | stops |

A batch that cannot be built is `failed` / `render_failed`, and the send stops there with the batch before it settled. A failed log write stops the send before that batch goes.

Guest email shares cire's Resend account and its free plan's daily quota (100 emails a day on [Resend's pricing page](https://resend.com/pricing), re-verify), so a large send stops at the first 429 and nothing queues the rest. A send costs 2 + ⌈messages ÷ 100⌉ D1 calls. A send to 1,000 addresses fits Workers Paid and not Workers Free ([[free-tier-limits]]).

## Links

Two links, both on cire-api's own origin and both mounted before `originGuard` ([[cire-auth]]), behind their own per-IP limiter (30 a minute):

- `GET` / `POST /api/guest-comms/unsubscribe?t=` — the GET shows a page, the POST acts. Every email names the POST in `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058).
- `GET` / `POST /api/guest-comms/confirm?t=`.

The token is AES-GCM sealed under a key derived (HKDF-SHA-256) from `CIRE_GUEST_LINK_SECRET`, one key per link, so the URL shows no id or hash ([guest-comms-links.ts](../../cire/api/src/lib/guest-comms-links.ts)). It names the wedding, the seat, and where the email went: the hash of the seat's own address, or the linked account's id. Without the secret, or with one under 32 characters, the routes answer 503.

| The email went to | What its unsubscribe POST does |
|---|---|
| The seat's own address | Writes the seat's `unsubscribed` suppression row, which binds the whole wedding; when the seat is gone, one row with no seat. A repeat moves the row's time on |
| A linked account's address | Stops every link of that account in the wedding, at every seat. When the seat the email was for has no link of that account, the seat keeps the stop itself, whatever else the account is linked to: an `account_stopped` row for its own address, which binds that seat alone, and a fresh confirmation for any other |

Each link has its own pages ([guest-comms-links.ts](../../cire/api/src/routes/guest-comms-links.ts)), because one reader wants the emails and the other does not. They share a shell with the reply digest's stop page ([link-page.ts](../../cire/api/src/lib/link-page.ts)).

| | Unsubscribe | Confirm |
|---|---|---|
| GET | asks, with one button | asks, with one button |
| Done | "Emails stopped", and how to start again: "Start emails again" on the invitation for the seat's own address, or saving the address again where that does not show; unlink and link again for an account. The account's page says that an email for another guest has its own stop link | "Thank you", or "Email confirmed, but emails are stopped" when the seat is opted out at that address. A stop on the seat's account link is not told |
| Nothing was there to change, as after the wedding is deleted | "This link no longer applies", and the other ways to stop | "This link no longer applies" |
| A token that does not open | the other ways to stop: remove the address, unlink the Musubi account, write to us | go back to the email, or copy the whole link |
| No key (503), or the write failed (500) | the same other ways | try again; nothing is sent until they confirm |
| Over the limit (429) | a page: nothing was changed, try again in a minute | the same page |

The seat saving its address again on the invitation deletes the seat's own suppression rows, so it undoes an unsubscribe ([[#What the household sees]]). It also deletes a wedding-wide row whose own guest has been deleted, since nobody else is left to undo it. The same batch then forgets that the address was confirmed, so whoever reads the mailbox confirms it before any other email goes there, to any seat. A stop by a guest who is still there stays theirs to undo.

## Linked Musubi accounts

A guest who links their seat to a Musubi account is told, before the Link button, that the wedding's emails then go to the account's email address (`ACCOUNT_EMAIL_NOTICE` in `@cire/guest-email`), and the link stores that wording's version. Only a link with a version is mailed at the account's address, which needs no confirmation: osn-api gives cire the address only when it is proven ([[cire-auth#Guest account linking (the one deliberate dual-credential route)]]). A link with no version, or with no address kept, falls back to the seat's own address unless it is stopped. Who may link, and how a guest or a host removes a link, is in [[cire-auth]].

| Column on `guest_account_links` | Written by |
|---|---|
| `account_email` | the link route, from the guest's own `cire_org_session` email when that session is the linking profile's and still stands; every sign-in of a profile that made one of the account's links, on every versioned link of the account; cleared when a sign-in brings no proven address or one cire does not store (`isValidGuestEmail` in `@cire/guest-email`), and when osn-api revokes the account's sessions (connection revoked, sign out everywhere, recovery disowned, email changed, erasure). A deleted profile's links move to the profile the account last signed in to cire with and keep the address ([[cire-auth#Sign-in chain (click → cookie)]]) |
| `email_notice_version` | the link route |
| `mail_stopped_at` | the unsubscribe link in an email sent to the account's address |

A stopped link ends every email to its seat, at the account's address and at the seat's own, and holds when a revoke clears `account_email`. An `unsubscribed` row for the account's address, made after the link, stops the link's emails too; the Worker hashes the account's address as it sends and stores that hash nowhere.

### A stop outlives its link

A stopped link that the guest unlinks, or that "Remove my Cire data" or an account's erasure deletes, carries the stop to the seat first, in the same batch: an `account_stopped` row for the address on the seat, for that seat alone, and a fresh confirmation for any other address the seat is given. The address is never compared with the account's. Hosts then see the seat as opted out, as they do after any guest removes their address.

- To start the emails again at the seat's own address, the guest presses "Start emails again" on the invitation, which saves the address once more, and confirms it.
- Linking again starts them again at the account's address, as a fresh agreement.

A host's removal carries no stop, because a host sees which seats are opted out. After it, linked and stopped or only linked, the guest is asked to confirm their own address again before any other email ([[#A fresh confirmation]]).

### A fresh confirmation

`guests.email_confirm_after` is the time a seat has to be confirmed from. A host's removal of a link sets it whether or not the link was stopped, so the two look the same to a host; so does every stop carried to a seat. It belongs to the seat and not to an address, so it holds when the address is changed and changed back by the host editor, a sheet or the guest, and another seat with the same address keeps its confirmation.

The time and the link both go with the guest row, so the batch that deletes guests or households first deletes the wedding's `email_confirmations` rows (`forgetConfirmationsStatement` in [email-suppression.ts](../../cire/api/src/services/email-suppression.ts)) for:

- the address of each seat that has a link, stopped or not, or a time of its own;
- an address a deleted guest had withdrawn for their own seat alone;
- when a deleted seat has a link, stopped or not, or a time of its own, every address that no guest of the wedding keeps through the change. The seat may have had one of them before the one it holds, as before its guest linked, and no row ties it to the seat. So a change that deletes one such guest also forgets the address of every guest deleted with them.

A guest with a link or a time of their own who is deleted and added again, as when a sheet corrects their name or a revert undoes a delete, is therefore asked to confirm before any other email, and a host sees the same whether or not there was a stop. An address they had earlier stays confirmed when another guest of the wedding keeps it through that delete. A guest with neither, deleted in a change that deletes no such guest, is mailed as before, unless they had taken the address off themselves; one who unsubscribed is not mailed, since that stop holds for the address and not for the seat. Forgetting a confirmation forgets no ask, so the limits in [[#Confirmation]] hold: an address asked in the last 7 days waits, and one asked 3 times waits until it is saved on the invitation.

A host who takes the address off a seat that has a link or a time of its own has it forgotten too, and so does that seat's guest on replacing it when no other seat has it. Any other seat with a forgotten address confirms it once more. A wedding-wide opt-out is never touched, and still holds for a guest added later.

### What the household sees

The chosen member's payload carries `member.delivery` beside their address ([`guest-email.ts`](../../cire/api/src/services/guest-email.ts)), and the "Wedding emails" box on the invitation words itself from it. Anyone with the household's code reads it, so it says no more than this:

| `delivery` | When | The box |
|---|---|---|
| `account` | the seat's link was made with the link box's notice, whatever the state of the account's address or a stop on the link | any wedding emails go to the linked account's address; the address here is used only when cire holds none for the account |
| `stopped` | someone in the household stopped emails to the seat's own address | "Wedding emails to it are stopped", with "Start emails again" |
| absent | nothing to say | who gave the address and what it is for, with no promise that emails will come |

So a household member never learns a linked account's address, that cire holds none for it, or, while the link is there, that its owner stopped the emails. Once a guest takes a stopped link off, the stop is the seat's own and shows as `stopped`. After a host takes it off, nothing shows. A stop made in another household is left out too: a member may save any address on their seat, and the answer would say who else had stopped theirs.

"Start emails again" saves the same address with the consent box ticked afresh, before the RSVP deadline and after it. It undoes the seat's own stop, and one whose guest has been deleted. When the stop was another member's, the box says that someone else on the invitation stopped them and can start them again.

### What a host sees

The counts and outcomes a host gets from a preview or a send never turn on a linked account's address or show a stop: a preview counts seats mailed there or stopped as `linkedAccount`, and a send reports them as `linked_account`. The comms log keeps the true result with `via_account = 1`; a host-facing read of the log must show those rows as "linked account".

A send reports every confirmation ask as `asked`, with no reason, whether it was sent, held back, refused, not sent or never answered ([[#Confirmation]]). With delivery off it does so too, and `delivery` says that nothing went. The comms log keeps what came of each ask. Any host-facing read or count of the log must show every `address_confirmation` row as `asked`, whatever its result and reason, and say of none that it failed.

The time `send` takes grows with the emails it sends. A host-facing route therefore answers before the emails go, not after, so its response time does not show how many went.

An OSN email change clears the account's address here ([[sessions#Sign out everywhere else reaches cire]]). Until the guest next signs in to cire, which stores the new one, their seat is mailed at its own address, or not at all when it has none.

## Tables

| Table | Holds | Goes |
|---|---|---|
| `guest_comms_log` | one row per seat each time a send reaches it: kind, result, reason, `via_account`, time; no address, hash or body | with the guest, the wedding, and the guest-data sweep |
| `email_confirmations` | per wedding and address hash: the confirmation time | with the wedding and the guest-data sweep, or when it is forgotten (above) |
| `email_confirmation_asks` | per wedding and mailbox hash: asks, last ask, the batch that claimed it | with the wedding and the guest-data sweep |
| `owner_notice_budget`, `asks:`, `asks-to:` and `asks-by:` rows | per host profile, per mailbox tag, or per both, and UTC day: confirmation emails asked for or sent | with the next ask or owner notice after the day; the two that name a profile also with its account's erasure |

The database refuses a `result`, `kind` or suppression reason outside its set, and an `account_email` with no notice version (CHECKs and triggers in the `guest_comms` migration). [[retention]] and [[data-map]] carry all four.

## Tests

- `cire/api/tests/services/guest-comms.test.ts` holds the rules above, two sends at once and a send cut off between batches among them.
- `cire/api/tests/db/d1-integration.test.ts` runs the batches on Miniflare's D1, where each is one transaction.
- `cire/api/tests/workerd/guest-comms-send.test.ts` runs a whole send on workerd; `guest-comms-send.measure.ts` beside it measures one.
- `cire/api/tests/workerd/entry.test.ts` opens both links on the built Worker, with its compiled routes: a one-click POST, each link's own pages and headers, and the 429 page.
