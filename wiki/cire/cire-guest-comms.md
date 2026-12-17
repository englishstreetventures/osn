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
last-reviewed: 2026-12-17
---

# Cire guest comms pipeline

Every email a wedding sends its guests goes through one service, `guestCommsService` in [guest-comms.ts](../../cire/api/src/services/guest-comms.ts). It decides who is mailed, asks an address that was unsubscribed to confirm in place of the email, sends through Resend's keyed batch, logs what came of every address, and builds the links each email carries. No host-facing route calls it yet: the portal's send screen and the scheduled emails come with their own issues (englishstreetventures/osn#2470, #2471, #2472, #1392 and #1393).

Two rules come before the rest (the owner's decisions on englishstreetventures/osn#2471):

- **An address nobody unsubscribed is never asked to confirm.** The first email to it is the email itself.
- **An unsubscribe deletes the address, for the whole wedding, and only its mailbox undoes it.** Whoever gives the address again, it gets nothing but the confirmation it was asked for until someone who reads that mailbox confirms.

> [!warning] Nothing calls `send` before the send limits are in it
> The limits in [[#Confirmation]] count confirmation emails alone. The owner's limits for every guest email are 1,000 that one host causes in a day, 5 to one address in a day over every wedding, and 2 from one host to one address in a day. No route and no schedule calls `send` until `send` holds to them. The first release that sends also comes after the one that ships the two rules above, so a rollback never puts a Worker without them behind a live stop link.

## Who is mailed

One D1 call reads every seat of the households asked for, in a live wedding, with its suppression, its account link and whether the same kind of email went to it in the last 10 minutes, and the addresses unsubscribed from the wedding. For each seat, in the household's order, the first rule that matches decides ([guest-comms-plan.ts](../../cire/api/src/services/guest-comms-plan.ts)):

| Rule | Log row |
|---|---|
| The hosts' preview household | `skipped` / `host_preview` |
| A withdrawn household | `skipped` / `withdrawn` |
| A guest removed or corrected the address, and that binds this seat ([[#Suppressions]]) | `skipped` / `suppressed` |
| An earlier seat of the same household has the same address | `skipped` / `same_address` |
| The same kind of email went to the same guest within `REPEAT_WINDOW_S` (10 minutes), or was held as `account_stopped` and the request to confirm sent in its place did not fail | `skipped` / `repeat` |
| The address is unsubscribed, for the wedding or at this seat alone, whoever stopped it and from which email | `skipped` / `unconfirmed`, or `skipped` / `account_stopped` where only the stop of a linked account's own address holds it ([[#What a host sees]]), and an `address_confirmation` email in place of this one when [[#Confirmation]] says so |
| Otherwise | mailed, at the account's address when the seat is linked and cire keeps it |

A seat with no address of its own and no account address kept is counted (`noAddress`) and never logged; a seat whose account address a stop took is one of them when it has no address of its own. A linked seat never joins `same_address` with another one, and neither does a seat whose stop binds it alone while another seat of its household has the same address free of one: that seat is held, and the other is mailed. Every email is written in the name of the seat it is logged for.

### Suppressions

`email_suppressions` holds, per wedding, the hash of an address that mail is kept from, the seat it came from, and why:

| `reason` | Written when | Binds | Lifted by |
|---|---|---|---|
| `unsubscribed` | someone used the stop link in an email | the wedding | the confirmation link sent to that mailbox, and nothing else |
| `account_stopped`, of the account's address | someone stopped the emails of a linked account, and no seat had its address | the wedding | the same |
| `account_stopped`, of a seat's own address | the same, where the seat of that account had another address of its own | that seat, and an account with that address linked to it; once the guest is deleted, as the next row | the same |
| the same, under no seat | the same, for an address the hosts had added | every seat given the address since, and every account with it linked since | the same |
| `guest_removed`, `guest_corrected` | a guest removes, or replaces, an address the hosts added | the wedding | that guest saving the address again; any seat saving it once that guest is deleted |
| `guest_removed_own` | a guest removes an address they gave themselves | that seat; once the guest is deleted, every seat whose address the hosts gave since | that guest saving the address again. An address a guest gives their own seat is never bound by another seat's row |

Anyone with a household's code can type any address on its seats. So when a guest removes an address they typed, or stops the emails of a linked account, every other seat that has the address by then keeps its emails. Only the stop link in an email to the address itself, or a guest's word against an address the hosts added, stops it for every seat.

**What a row is kept under.** A removal is about the address as it was typed: its row holds the SHA-256 of `<wedding id>:<address>` (`addressKey`). An unsubscribe stops a mailbox, however it is spelled: its row holds the SHA-256 of `<wedding id>:mailbox:<mailbox>` (`mailboxKey`, with the mailbox as [[#Confirmation]] says). A stop of a seat's own address, made from an email to its linked account, holds that hash after `seat:` (`seatStopKey`): nobody who reads that mailbox asked for it, so it does not bind the wedding. `guests.email_hash` holds the first two, one after the other (`hashGuestEmail` in [email-suppression.ts](../../cire/api/src/services/email-suppression.ts)). A hash stored with the first alone is renewed by the wedding's next send, before anything goes. A removal is matched by the first 64 characters of its row, so a row that holds a seat's whole `email_hash` matches too.

**A removal and an unsubscribe of one address** are two rows, so confirming lifts the one and leaves the other. A guest who removes or replaces their address takes their seat's name off its `unsubscribed` row (`leaveUnsubscribesStatement`), so the row is not taken for why the seat has no address.

**A guest's delete** leaves every row in place, under no seat. One that bound the seat alone takes the time of the delete (`leaveSeatsStatement`), so it binds the same person added again and not a guest who was given the address in between, and a confirmation asked for before the delete does not lift it. **A revert** never puts back an address the hosts would be warned of were they to give it now ([[#What a host sees]]). It puts back a linked account's own address that the account stopped, which still gets nothing but the request to confirm.

## Confirmation

An unsubscribed address is asked to confirm in place of the next email a host sends it, and no other address ever is. The email has a link sealed for that mailbox, and the link deletes every `unsubscribed` and `account_stopped` row of the mailbox in the wedding made in an earlier second than the link was. So a link from before a later unsubscribe lifts nothing.

An address is asked only when it was given to the seat after the unsubscribe, and a linked account's only when the account was linked after it: giving the address again, or linking again, is how someone asks for the emails. The hosts are told that the guest has to confirm, and not whether an ask went ([[#What a host sees]]).

An unsubscribe, a confirmation and the limits all take a **mailbox**, not a spelling, where the provider is known to treat other spellings as the same mailbox (`guestMailbox` in `@cire/guest-email`): at gmail.com and googlemail.com, which count as one, without dots or a `+tag`; at outlook.com, hotmail.com, live.com, fastmail.com, proton.me and protonmail.com without a `+tag`. Anywhere else the mailbox is the address itself, since `a+b@` and `a@` may be two people there. `email_confirmation_asks` is keyed by the mailbox's hash; the email still goes to the address as typed.

| Limit | Value |
|---|---|
| Asks to one mailbox, per wedding | 3, at least 7 days apart |
| Asks to one mailbox, per send | 1, through the first seat with it that may ask |
| Asks to one mailbox, over every wedding | 5 a UTC day (`ASKS_PER_MAILBOX_PER_DAY`), counted in `owner_notice_budget` under `asks-to:<tag>` |
| Asks one host profile may make of one mailbox, over all its weddings | 2 a UTC day (`ASKS_PER_HOST_AND_MAILBOX_PER_DAY`), counted in `owner_notice_budget` under `asks-by:<OSN profile id>:<tag>` |
| Asks one host profile may cause, over all its weddings | 1,000 a UTC day (`ASKS_PER_HOST_PER_DAY`), counted in `owner_notice_budget` under `asks:<OSN profile id>` |

The tag is an HMAC-SHA-256 of the mailbox under a key of its own from `CIRE_GUEST_LINK_SECRET` (`mailboxTag` in [guest-comms-links.ts](../../cire/api/src/lib/guest-comms-links.ts)), since no wedding keys these counts and a plain hash could be tested against a guessed address. An ask is counted in the batch that claims it and given back when its email does not go. One past a limit is not made and leaves no log row of its own.

After 3 asks the wedding asks the mailbox no more until a guest saves the address on the invitation, or links the account it belongs to. That starts the count of 3 again and leaves the 7-day wait as it is: the next ask still comes no sooner than a week after the last. The guest privacy notice says so; the email, which promises no number, does not. `send` takes the profile id of the host it is for, and a scheduled send names the host who scheduled it.

### The wedding's name in the confirmation email

This one email goes to an address that was unsubscribed, so the hosts' words in it are no more than a plain name. [guest-address-confirmation.ts](../../shared/email/src/templates/guest-address-confirmation.ts) normalises the name (NFKC), takes out emoji and characters nobody sees, and shows what is left only when it holds nothing but letters of any script, digits, spaces and `& + ' ’ - – , . ( )`, with a full stop only at the end of a word, at most 4 digits, at most 60 characters and at least one letter. Otherwise the subject, the body and the footer all say "a wedding on Cire". Every other guest email shows the full name.

## Sending

Delivery is on only when the `EmailService` has `sendKeyedBatch` (the Resend transport) and links are configured (`CIRE_GUEST_LINK_SECRET`, the API origin and the privacy notice URL). cire-api holds no `RESEND_API_KEY` on any tier, so delivery is off everywhere: a send logs `not_sent` / `delivery_off` and asks nothing.

With delivery on, seats go in batches of 100, one after another, under the key `guest-comms/<send id>/<n>`, each allowed 10 seconds. Each batch is composed and its links sealed just before it goes. Then one D1 call does three things at once:

1. settles the batch before it, and gives back the asks whose emails did not go;
2. claims this batch's asks against every limit in [[#Confirmation]], and counts them;
3. writes this batch's log rows as `unknown`.

**The log row is the claim on the email.** The insert checks each seat again as it writes: the household and wedding are live, the address or the account link is as the read found it, nothing has stopped it since, and no other send has taken the same guest and kind in the last 10 minutes. An ask's row needs a mailbox that is still unsubscribed, in an earlier second than the send began, which is the time sealed in its link. A row that fails is written `skipped` (`changed`, `suppressed` or `repeat`), and only a row written `unknown` is mailed. A batch with no email in it is settled with no call to Resend. So two sends at once mail nobody twice, and a send cut off anywhere leaves no email unlogged and no ask claimed for an email it did not log.

| Resend answers | Rows | The send |
|---|---|---|
| Accepted | `sent`; an address it refused alone `failed` / `refused` | goes on |
| 4xx other than 409 and 429, an error with no status, or a render failure | `failed` | goes on |
| 429 | this batch and every later one `not_sent` / `rate_limited` | stops |
| Timeout, network error, 409, 5xx | retried once under the same key: `sent` if the retry is accepted, else `unknown` whatever the retry says, its asks kept; later rows `not_sent` / `send_stopped` | stops |

A batch that cannot be built is `failed` / `render_failed`, and the send stops there with the batch before it settled. A failed log write stops the send before that batch goes.

Guest email shares cire's Resend account and its free plan's daily quota (100 emails a day on [Resend's pricing page](https://resend.com/pricing), re-verify), so a large send stops at the first 429 and nothing queues the rest. A send costs 2 + ⌈seats mailed or held back ÷ 100⌉ D1 calls, and one more when it renews hashes ([[#Suppressions]]). A send to 1,000 addresses fits Workers Paid and not Workers Free ([[free-tier-limits]]).

## Links

Two links, both on cire-api's own origin and both mounted before `originGuard` ([[cire-auth]]), behind their own per-IP limiter (30 a minute):

- `GET` / `POST /api/guest-comms/unsubscribe?t=` — the GET shows a page, the POST acts. Every email names the POST in `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058).
- `GET` / `POST /api/guest-comms/confirm?t=`.

The token is AES-GCM sealed under a key derived (HKDF-SHA-256) from `CIRE_GUEST_LINK_SECRET`, one key per link, so the URL shows no id or hash ([guest-comms-links.ts](../../cire/api/src/lib/guest-comms-links.ts)). It names the wedding, the seat, the hash of the address the email went to, the linked account's id when the address was the account's, and when it was sent. Without the secret, or with one under 32 characters, the routes answer 503.

`guestCommsService.unsubscribe` runs in one batch, whatever has become of the seat since the email:

1. The address goes, in every spelling of its mailbox ([[#Confirmation]]): from every seat of the wedding that has it, with its consent record, and from every account link that keeps it, which is marked stopped (`mail_stopped_at`).
2. The mailbox's hash stays, as an `unsubscribed` row for each seat that had it. When none did, and the mailbox has no row yet, one stays under no seat: `unsubscribed`, or `account_stopped` when the email went to a linked account. A repeat moves the time of the mailbox's rows on, so a confirmation sent before it lifts nothing.
3. When the email went to a linked account, every link the account has in the wedding loses the address it keeps and is marked stopped. Only the mailbox the email went to leaves the guest list and is kept as a stop: an email sent before the account changed its address reaches whoever reads the old mailbox, so the account's new address stays on every other seat that has it.
4. The seat of each link marked stopped keeps any other address of its own and gets nothing there, under an `account_stopped` row, with one more under no seat when the hosts gave the address. Another seat that has that address keeps its emails. A seat the account has left since is not touched: its address may be someone else's by now.

Each link has its own pages ([guest-comms-links.ts](../../cire/api/src/routes/guest-comms-links.ts)), because one reader wants the emails and the other does not. They share a shell with the reply digest's stop page ([link-page.ts](../../cire/api/src/lib/link-page.ts)).

| | Unsubscribe | Confirm |
|---|---|---|
| GET | asks, with one button, and says the address comes off the wedding's guest list | asks, with one button, and says the address was unsubscribed |
| Done | "Emails stopped", and how to start again: add the address on the invitation, or unlink the account and link it again, and then confirm by email | "Thank you", or "Emails to this address are still stopped" when it was unsubscribed again, or removed by its guest, since the email |
| The wedding is deleted | "This link no longer applies" | "This link no longer applies" |
| A token that does not open | the other ways to stop: remove the address, unlink the Musubi account, write to us | go back to the email, or copy the whole link |
| No key (503), or the write failed (500) | the same other ways | try again; nothing else is sent until they confirm |
| Over the limit (429) | a page: nothing was changed, try again in a minute | the same page |

The unsubscribe page says the address is off the guest list, not that every copy is gone: the change history keeps the addresses it held for as long as [[retention]] says.

## Linked Musubi accounts

A guest who links their seat to a Musubi account is told, before the Link button, that the wedding's emails then go to the account's email address (`ACCOUNT_EMAIL_NOTICE` in `@cire/guest-email`), and the link stores that wording's version. Only a link with a version is mailed at the account's address, which osn-api gives cire only when it is proven ([[cire-auth#Guest account linking (the one deliberate dual-credential route)]]). A link with no version, or with no address kept, falls back to the seat's own address. Who may link, and how a guest removes a link, is in [[cire-auth]]. A host cannot remove one.

| Column on `guest_account_links` | Written by |
|---|---|
| `account_email` | the link route, from the guest's own `cire_org_session` email when that session is the linking profile's and still stands; every sign-in of a profile that made one of the account's links, on every versioned link of the account that is not stopped; cleared by a stop, when a sign-in brings no proven address or one cire does not store (`isValidGuestEmail` in `@cire/guest-email`), and when osn-api revokes the account's sessions (connection revoked, sign out everywhere, recovery disowned, email changed, erasure). A deleted profile's links move to the profile the account last signed in to cire with and keep the address ([[cire-auth#Sign-in chain (click → cookie)]]) |
| `email_notice_version` | the link route |
| `mail_stopped_at` | an unsubscribe of the account, or of the address the link keeps |

### After a stop

- **A sign-in to cire stores nothing on a stopped link**, whatever address it brings, so it never starts the emails again. It refreshes the account's links that are not stopped, as ever.
- **An own address the seat had by the time of the stop stays there and gets nothing**, also after the link is gone, until someone gives it again, with "Start emails again" for one. The next send then asks it to confirm. A different address given since is mailed: the guest asked for it.
- **Linking again asks afresh.** Unlinking deletes the link and its mark, and the new link keeps the account's address, which is still unsubscribed by its hash. The next send asks it to confirm, and nothing else goes there until it does. An account whose address is the seat's own stopped one is asked too. The hash also outlives "Remove my Cire data" and the account's erasure, and goes with the wedding's guest data.
- **Confirming lifts the address, not the account's other stops.** A link of the account at another seat stays stopped until that seat is linked again.

### What the household sees

The chosen member's payload carries `member.delivery` beside their address ([`guest-email.ts`](../../cire/api/src/services/guest-email.ts)), and the "Wedding emails" box on the invitation words itself from it. Anyone with the household's code reads it, so it says no more than this:

| `delivery` | When | The box |
|---|---|---|
| `account` | the seat's link was made with the link box's notice, whatever the state of the account's address or a stop on the link | any wedding emails go to the linked account's address; the address here is used only when cire holds none for the account |
| `stopped` | someone in the household removed or corrected the seat's own address, and the hosts gave it again | "Wedding emails to it are stopped", with "Start emails again" |
| `unsubscribed` | the seat has an address that was unsubscribed from an email to someone in the household or to their linked account, or it has none because an unsubscribe took it away | with an address, that it gets none until it is confirmed by email, with "Start emails again"; with none, why it is gone, over the form that takes one |
| absent | nothing to say | who gave the address and what it is for, with no promise that emails will come |

So a household member never learns a linked account's address, that cire holds none for it, or, while the link is there, that its owner stopped the emails. A stop made in another household is left out too, unless it took this seat's own address away: a member may save any address on their seat, and the answer would say who else had stopped theirs.

"Start emails again" saves the same address with the consent box ticked afresh, before the RSVP deadline and after it. It lifts the seat's own removal, and one whose guest has been deleted. It lifts no unsubscribe: the box then says that a confirmation email comes first. When the removal was another member's, the box says that someone else on the invitation stopped them and can start them again.

After the deadline the API takes only an address that is the seat's already: the one it holds, one its guest removed, or one an unsubscribe took away or stopped at the seat (`isOwnAddress`).

### What a host sees

On the guest list, the editor and the spreadsheet import ([[cire-guest-event-editor]]):

- an address that is unsubscribed shows "unsubscribed: the guest must confirm first", whichever seat it was unsubscribed from, and a guest whose address an unsubscribe took away, their linked account's included, shows "unsubscribed from wedding emails". Neither says who did it or when. A removal shows "opted out", and comes first when both hold;
- a host who adds an unsubscribed address is told, before they attest to it, that the guest has to confirm before any other email goes there;
- undoing a change never puts an unsubscribed address back.

**A stop made from an email to a linked account is told of by the seat, never by the address.** The guest list shows that seat as unsubscribed. Where the seat has an address of its own, a preview and a send answer `unconfirmed` for it; where it has none, they count it among the seats with no address, as any seat an unsubscribe took the address from. Its own address, stopped with it (`seat:`), counts as unsubscribed wherever the hosts give it, since they gave it or saw it on the guest list. The stop of the account's own address is in no answer about an address (`shownByAddress` in [email-suppression.ts](../../cire/api/src/services/email-suppression.ts)): a host who types it on any seat, an existing one or a new guest, gets no warning, attests to the same, sees the seat as not unsubscribed, and an undo puts it back. The address still gets nothing but the request to confirm, and a preview and a send answer for that seat as for an address nobody stopped: the preview counts it among the emails to send, and the send answers `sent`, or what came of the request to confirm where that did not go, and `repeat` within ten minutes. The comms log keeps `skipped` / `account_stopped` for it. The stop link deletes an account's address from the guest list as well where it is there, like any address that is unsubscribed, and the seats that had it show "unsubscribed from wedding emails".

A preview and a send answer for each seat (`Plan` in [guest-comms-plan.ts](../../cire/api/src/services/guest-comms-plan.ts), `GuestCommsAddressOutcome` in [guest-comms.ts](../../cire/api/src/services/guest-comms.ts)):

| The seat | The host is told |
|---|---|
| has a linked account's address, not unsubscribed | `linked_account`, whatever happened |
| has an address that is unsubscribed, for the wedding or at the seat alone, by any stop but that of a linked account's own address | `skipped` / `unconfirmed`, whether or not an ask went |
| has an address that only the stop of a linked account's own address holds | what a seat nobody stopped is told: `sent`, or what came of the request to confirm where that did not go, and `repeat` within the window |
| was stopped while the send ran, by a stop of any kind | `skipped` / `changed` |
| any other | what its log row says |

A send answers `sent` for a seat whose email it held back only where the stop of a linked account's own address alone holds it.

**What a host is told about a send comes from what `send` answers, never from the comms log**, which keeps the true result for `via_account` and `address_confirmation` rows.

The time `send` takes grows with the emails it sends. A host-facing route therefore answers before the emails go, not after, so its response time does not show how many went.

An OSN email change clears the account's address here ([[sessions#Sign out everywhere else reaches cire]]). Until the guest next signs in to cire, which stores the new one, their seat is mailed at its own address, or not at all when it has none.

## Tables

| Table | Holds | Goes |
|---|---|---|
| `guest_comms_log` | one row per seat each time a send reaches it: kind, result, reason, `via_account`, time; no address, hash or body | with the guest, the wedding, and the guest-data sweep |
| `email_suppressions` | per wedding and hash, of an address or of a mailbox: the seat, the reason and the time | as [[#Suppressions]] says, with the wedding, and the guest-data sweep |
| `email_confirmation_asks` | per wedding and mailbox hash: asks, last ask, the batch that claimed it | with the wedding and the guest-data sweep |
| `owner_notice_budget`, `asks:`, `asks-to:` and `asks-by:` rows | per host profile, per mailbox tag, or per both, and UTC day: confirmation emails asked for or sent | with the next ask or owner notice after the day; the two that name a profile also with its account's erasure |

The database refuses a `result`, `kind` or suppression reason outside its set, and an `account_email` with no notice version (CHECKs and triggers in the `guest_comms` migration). [[retention]] and [[data-map]] carry all four.

The database also has an `email_confirmations` table and a `guests.email_confirm_after` column that nothing reads or writes. englishstreetventures/osn#2872 drops them.

## Tests

- `cire/api/tests/services/guest-comms.test.ts` holds the rules above, two sends at once and a send cut off between batches among them.
- `cire/api/tests/db/d1-integration.test.ts` runs the batches on Miniflare's D1, where each is one transaction.
- `cire/api/tests/workerd/guest-comms-send.test.ts` runs a whole send on workerd; `guest-comms-send.measure.ts` beside it measures one.
- `cire/api/tests/workerd/entry.test.ts` opens both links on the built Worker, with its compiled routes: a one-click POST, each link's own pages and headers, and the 429 page.
