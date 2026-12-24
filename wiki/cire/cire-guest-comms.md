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
  - "[[backup-dr]]"
last-reviewed: 2026-12-25
---

# Cire guest comms pipeline

Every email a wedding sends its guests goes through one service, `guestCommsService` in [guest-comms.ts](../../cire/api/src/services/guest-comms.ts). It decides who is mailed, asks an address that was unsubscribed to confirm in place of the email, sends through Resend's keyed batch, logs what came of every address, and builds the links each email carries. One thing sends through it: a guest's own save of their address, which mails that address, or the account's where the seat is linked ([[#When a guest saves their own address]]). A host can preview the invitation's email ([[#The invitation by email]]), and no route sends it. The portal's send screen and the scheduled emails come with their own issues (englishstreetventures/osn#2470, #2471, #2472, #1392 and #1393).

Two rules come before the rest (the owner's decisions on englishstreetventures/osn#2471):

- **An address nobody unsubscribed is never asked to confirm.** The first email to it is the email itself.
- **An unsubscribe deletes the address, for the whole wedding, and only its mailbox undoes it.** Whoever gives the address again, it gets nothing but the confirmation it was asked for until someone who reads that mailbox confirms.

> [!important] Every guest email goes through `send`
> The day's limits ([[#The day's limits]]), the stops and the log are inside it, so a new caller inherits them. Never mail a guest's address any other way.

## Who is mailed

A send names households (a host's) or one seat (a guest's own save, only while the seat holds the address that save gave). One D1 call reads every seat asked for, in a live wedding, with its suppression, its account link and whether the same kind of email went to it in the last 10 minutes, and the addresses unsubscribed from the wedding. For each seat, in the household's order, the first rule that matches decides ([guest-comms-plan.ts](../../cire/api/src/services/guest-comms-plan.ts)):

| Rule | Log row |
|---|---|
| The hosts' preview household | `skipped` / `host_preview` |
| A withdrawn household | `skipped` / `withdrawn` |
| A guest removed or corrected the address, and that binds this seat ([[#Suppressions]]) | `skipped` / `suppressed` |
| The seat's link was stopped by the stop link in an email to somebody else ([[#Links]]), or its link stands and neither the seat nor the account has an address cire can use | `skipped` / `suppressed`, with `via_account` |
| An earlier seat of the same household has the same address | `skipped` / `same_address` |
| The same kind of email went to the same guest within `REPEAT_WINDOW_S` (10 minutes), or was held as `account_stopped` and the request to confirm sent in its place did not fail, or was held at its mailbox's limit. A guest's own save to the seat's own address is outside this rule, so a corrected address is mailed at once. So is an own address the guest list shows as unsubscribed, which the next rule judges. An `invite_live` row from before the household's code was replaced does not count: that email holds the old code | `skipped` / `repeat` |
| The address is unsubscribed, for the wedding or at this seat alone, whoever stopped it and from which email | `skipped` / `unconfirmed`, or `skipped` / `account_stopped` where only the stop of a linked account's own address holds it ([[#What a host sees]]), and an `address_confirmation` email in place of this one when [[#Confirmation]] says so |
| Otherwise | mailed, at the account's address when the seat is linked and cire keeps it |

A seat with no address of its own and no standing link is counted (`noAddress`) and never logged; a seat whose link its own account's email stopped, or whose link was made without the notice, is one of them when it has no address of its own. A linked seat never joins `same_address` with another one, and neither does a seat whose stop binds it alone while another seat of its household has the same address free of one: that seat is held, and the other is mailed. Every email is written in the name of the seat it is logged for.

### Suppressions

`email_suppressions` holds, per wedding, the hash of an address that mail is kept from, the seat it came from, and why:

| `reason` | Written when | Binds | Lifted by |
|---|---|---|---|
| `unsubscribed` | someone used the stop link in an email to the address | the wedding | the confirmation link sent to that mailbox, and nothing else |
| `account_stopped`, of the account's address | someone used the stop link in an email to a linked account, and the mailbox had no row yet; it names no seat | the wedding, told to the hosts on no seat ([[#What a host sees]]) | the same |
| `account_stopped`, of a seat's own address | the same, where the seat of that account had another address of its own | that seat, and an account with that address linked to it; once the guest is deleted, as the next row | the confirmation link sent to that mailbox for that seat |
| the same, under no seat | the same, for an address the hosts had added | every seat given the address since, and every account with it linked since | the confirmation link sent to that mailbox |
| `account_stopped`, of a link | the same, for each link the account has in the wedding; it names the link's seat | nothing: it marks the link as stopped by its own account, so the hosts see that seat as unsubscribed | nothing; it matches no link once the link is gone |
| `guest_removed`, `guest_corrected` | a guest removes, or replaces, an address the hosts added | the wedding | that guest saving the address again; any seat saving it once that guest is deleted |
| `guest_removed_own` | a guest removes an address they gave themselves | that seat; once the guest is deleted, every seat whose address the hosts gave since | that guest saving the address again. An address a guest gives their own seat is never bound by another seat's row |

Anyone with a household's code can type any address on its seats. So when a guest removes an address they typed, every other seat that has it by then keeps its emails, and so does every other seat that has the own address of a seat whose linked account's emails were stopped. Only the stop link in an email to the address itself, a linked account's address included, or a guest's word against an address the hosts added, stops it for every seat.

**What a row is kept under.** A removal is about the address as it was typed: its row holds the SHA-256 of `<wedding id>:<address>` (`addressKey`). An unsubscribe stops a mailbox, however it is spelled: its row holds the SHA-256 of `<wedding id>:mailbox;<mailbox>` (`mailboxKey`, with the mailbox as [[#Confirmation]] says). No address holds a `;`, so no address's own key can equal a mailbox's. A stop of a seat's own address, made from an email to its linked account, holds that hash after `seat:` (`seatStopKey`): nobody who reads that mailbox asked for it, so it does not bind the wedding. The row that marks a link stopped from an email to its own account holds the link's id after `link:` (`linkStopKey`): it is about no address, so no read of an address finds it and no confirmation lifts it. `guests.email_hash` holds the first two, one after the other (`hashGuestEmail` in [email-suppression.ts](../../cire/api/src/services/email-suppression.ts)). A hash stored with the first alone is renewed in the first write of the hosts' next send, before anything goes; a guest's own save renews only its own seat's. A removal is matched by the first 64 characters of its row, so a row that holds a seat's whole `email_hash` matches too.

**A removal and an unsubscribe of one address** are two rows, so confirming lifts the one and leaves the other. A guest who removes or replaces their address takes their seat's name off its `unsubscribed` row (`leaveUnsubscribesStatement`), so the row is not taken for why the seat has no address.

**A guest's delete** leaves every row in place, under no seat. One that bound the seat alone takes the time of the delete (`leaveSeatsStatement`), so it binds the same person added again and not a guest who was given the address in between, and a confirmation asked for before the delete does not lift it. **A revert** never puts back an address the hosts would be warned of were they to give it now ([[#What a host sees]]). It puts back a linked account's own address that the account stopped, which still gets nothing but the request to confirm.

## Confirmation

An unsubscribed address is asked to confirm in place of the next email that would go to it, a host's or the one that follows a guest's own save, and no other address ever is. The email has a link sealed for that mailbox and the seat it was asked for, and the link deletes every `unsubscribed` and `account_stopped` row of the mailbox in the wedding made in an earlier second than the link was, but a stop of another seat's own address (`seat:`), which stays until that seat is asked. So a link from before a later unsubscribe lifts nothing.

An address is asked only when it was given to the seat after the unsubscribe, and a linked account's only when the account was linked after it: giving the address again, or linking again, is how someone asks for the emails. The hosts are told that the guest has to confirm, and not whether an ask went ([[#What a host sees]]).

An unsubscribe and a confirmation take a **mailbox**, not a spelling, where the provider is known to treat other spellings as the same mailbox (`guestMailbox` in `@cire/guest-email`): at gmail.com and googlemail.com, which count as one, without dots or a `+tag`; at outlook.com, hotmail.com, live.com, fastmail.com, proton.me and protonmail.com without a `+tag`. Anywhere else the mailbox is the address itself, since `a+b@` and `a@` may be two people there. `email_confirmation_asks` is keyed by the mailbox's hash; the email still goes to the address as typed. [[#The day's limits]] count without a `+tag` at every domain.

| Limit | Value |
|---|---|
| Asks to one mailbox, per wedding | 3, at least 7 days apart, or 24 hours when the guest has just saved the address |
| Asks to one mailbox, per send | 1, through the first seat with it that may ask |

After 3 asks the wedding asks the mailbox no more until a guest saves the address on the invitation, or links the account it belongs to. That starts the count of 3 again and leaves the wait as it is. The guest privacy notice says so; the email, which promises no number, does not. An ask that did not go gives its place back. A guest's own save also puts back the time of the ask before it, so it never shortens a host's 7 days.

### The day's limits

`send` holds every guest email to these, requests to confirm included, in the statement that claims it ([guest-comms-log.ts](../../cire/api/src/services/guest-comms-log.ts)). The counts are `owner_notice_budget` rows for the UTC day.

| Limit | Value | Counted under |
|---|---|---|
| One host's sends, over all their weddings | 1,000 (`GUEST_MAIL_PER_SENDER_PER_DAY`) | `guest-mail:<OSN profile id>` |
| Guests' own saves on one wedding | 1,000, the same constant | `guest-mail-wedding:<wedding id>` |
| Guests' own saves on every wedding one profile created and still owns | 1,000, the same constant, apart from what the profile sends as a host | `guest-mail-saves:<OSN profile id>` |
| One mailbox, from every wedding | 5 (`GUEST_MAIL_PER_MAILBOX_PER_DAY`) | `guest-mail-to:<tag>` |
| Guests' own saves to one mailbox, from every wedding | 3 of those 5 (`OWN_SAVE_MAIL_PER_MAILBOX_PER_DAY`), so hosts' sends have at least 2 | `guest-mail-saves-to:<tag>` |
| One host, or one wedding's own saves, to one mailbox | 2 (`GUEST_MAIL_PER_SENDER_AND_MAILBOX_PER_DAY`) | `guest-mail-by:<OSN profile id>:<tag>`, or `guest-mail-wedding-to:<wedding id>:<tag>` |

A request to confirm that a guest's own save makes is outside the last: its 24 hours bound it. Requests to confirm keep their place before other emails when a limit cuts a batch, and those of one batch to one tag count together. An email past a limit is `skipped` / `mailbox_limit` or `sender_limit`; an ask past one is not made and leaves no log row of its own. An email is counted in the batch that claims it, and the count given back when the email does not go.

A host's 1,000 is counted by seat, in the order the send has them. A seat takes a place when its email goes, and also when it is held for a reason the host is not told ([[#What a host sees]]); that place is given back when the batch it would have gone in does not go. `sender_limit` is judged before any such reason. A seat the host is told is unsubscribed takes a place only when its request to confirm goes, and those come first.

The tag is an HMAC-SHA-256 of the mailbox, less any `+tag` whatever its domain, under a key of its own from `CIRE_GUEST_LINK_SECRET` (`mailboxTag` in [guest-comms-links.ts](../../cire/api/src/lib/guest-comms-links.ts)), since no wedding keys these counts and a plain hash could be tested against a guessed address. `send` takes the profile id of the host it is for, and a scheduled send names the host who scheduled it.

### The wedding's name in an email to an unchecked address

The request to confirm goes to an address that was unsubscribed, and the email that follows a guest's own save to an address nobody has checked, so the hosts' words in both are no more than a plain name. `plainName` in [guest-frame.ts](../../shared/email/src/templates/guest-frame.ts) normalises the name (NFKC), takes out emoji and characters nobody sees, and shows what is left only when it holds nothing but letters of any script, digits, spaces and `& + ' ’ - – , . ( )`, with a full stop only at the end of a word and no letter or mark shaped as one, whatever its script (`STOP_LETTER`: Lisu's tone letters are the most common), at most 4 digits, at most 4 Han numerals, at most 60 characters and at least one letter. A Han numeral counts as a digit too, unless it is a letter of a name, as in 一郎 or 三ツ矢: next to a Han character that is no numeral or to a kana letter, and to no digit or numeral. The length mark ー is no kana letter. A word with a Latin letter holds otherwise only ASCII digits, accents, Han, kana, Hangul syllables, the ʻokina, the modifier apostrophe, ʾ and ʿ. A digit outside 0-9 stands only in a word made wholly of digits, since some are drawn as a full stop. Otherwise the subject, the body and the footer all say "a wedding on Cire". Every other guest email shows the full name.

## Sending

A send reads `sweep/stop` in the deletion-record bucket before anything else, as the wedding purge does ([`purge-stop.ts`](../../cire/api/src/services/purge-stop.ts)). While it stands, or when the bucket cannot answer, or on a deployed Worker with no bucket bound, the send reads, writes and mails nothing, fails `GuestCommsPaused` and logs `guest comms paused by the restore stop`: the operator puts the stop before a restore of `cire-db`, and until the replay has run the restored rows may hold an address someone unsubscribed ([[backup-dr#cire-api, after a restore of cire-db]]). A local run with no bucket bound sends. It reads the stop again before each batch after the first: when it stands then, or the bucket cannot answer, the send stops there, as at a 429, logs the same line, and writes that batch and every later one `not_sent` / `send_stopped`, with the batch before it settled. So a restore that lands while a send runs costs at most the batch already on its way.

Delivery is on only when the `EmailService` has `sendKeyedBatch` (the Resend transport) and links are configured (`CIRE_GUEST_LINK_SECRET`, the API origin and the privacy notice URL). Dev's cire-api holds both keys, so delivery is on there. Production deploys without them, and until both are set delivery is off: a send logs `not_sent` / `delivery_off` and asks nothing, and a save sends nothing and promises nothing.

With delivery on, seats go in batches of 100, one after another, under the key `guest-comms/<send id>/<n>`, each allowed 10 seconds. Each batch is composed and its links sealed just before it goes. Then one D1 call does three things at once:

1. settles the batch before it, and gives back the asks whose emails did not go;
2. claims this batch's asks against every limit in [[#Confirmation]] and [[#The day's limits]];
3. writes this batch's log rows as `unknown`, and counts them for the day.

**The log row is the claim on the email.** The insert checks each seat again as it writes: the household and wedding are live, the address or the account link is as the read found it, the household still has the code an `invite_live` email holds, nothing has stopped the address since, and no other send has taken the same guest and kind in the last 10 minutes. An ask's row needs a mailbox that is still unsubscribed, in an earlier second than the send began, which is the time sealed in its link. A row that fails is written `skipped` (`changed`, `account_stopped`, `repeat`, `mailbox_limit` or `sender_limit`), and only a row written `unknown` is mailed. A batch with no email in it is settled with no call to Resend. So two sends at once mail nobody twice, and a send cut off anywhere leaves no email unlogged and no ask claimed for an email it did not log.

| Resend answers | Rows | The send |
|---|---|---|
| Accepted | `sent`; an address it refused alone `failed` / `refused` | goes on |
| 409 `invalid_idempotent_request`: this key already sent something | as accepted | goes on |
| 4xx other than 409 and 429, an error with no status, or a render failure | `failed` | goes on |
| 429 | this batch and every later one `not_sent` / `rate_limited` | stops |
| Timeout, network error, any other 409, 5xx | retried once under the same key: `sent` if the retry is accepted, else `unknown` whatever the retry says, its asks kept; later rows `not_sent` / `send_stopped` | stops |

A batch that cannot be built is `failed` / `render_failed`, and the send stops there with the batch before it settled. A failed log write stops the send before that batch goes, and so does the restore's stop, above.

Guest email shares cire's Resend account and its free plan's daily quota (100 emails a day on [Resend's pricing page](https://resend.com/pricing), re-verify), so a large send stops at the first 429. Only the email that follows a guest's own save waits for a later try ([[#An email that waits]]). A send costs 2 + ⌈seats mailed or held back ÷ 100⌉ D1 calls; a renewal of hashes ([[#Suppressions]]) rides in its first write. A send to 1,000 addresses fits Workers Paid and not Workers Free ([[free-tier-limits]]).

## When a guest saves their own address

`PUT /api/claim/member/email` stores the address and answers. The email goes after the answer, inside `waitUntil`, so a slow or failed send never delays or fails the save ([saved-address-mail.ts](../../cire/api/src/services/saved-address-mail.ts), kind `address_saved`). The email says the address is saved and carries a link to the wedding's invitation page and the stop link. It names no guest and no household and holds no invitation code, since a mistyped address may be a stranger's: the wedding's name is shown only when it is plain ([[#The wedding's name in an email to an unchecked address]]), and the page link is there only with that plain name and a slug which, less its random suffix, is that name's (`invitationUrl`). A renamed wedding keeps its slug, so its email has no link. An unsubscribed address gets the request to confirm instead. A linked seat's email goes to the account's address.

The household has a day's allowance of its own, counted by saves and not by what came of the emails: 10 saves (`HOUSEHOLD_SAVES_PER_DAY`, key `guest-saves:<family id>`) and 2 of one address (`HOUSEHOLD_SAVES_PER_ADDRESS_PER_DAY`, key `guest-saves:<family id>:<tag>`); an address whose email is the request to confirm is outside the second. A save past the allowance is stored and sends nothing.

The answer carries `emailComing: true` when the save made an email and `delivery` is absent or `unsubscribed`; otherwise it carries no such field, and the page promises nothing. It turns on the household's own saves and on whether delivery is on, never on the day's limits: a limit reached through another wedding, or a stop made in another household, would otherwise be told to anyone with the household's code. Where such a limit holds the email back, the page has promised an email that does not come.

| `emailComing` | `delivery` | The note after a save |
|---|---|---|
| yes | absent | "Saved. You should get an email in the next 10 minutes." |
| yes | `unsubscribed` | "Saved. We’ll ask you by email to confirm this address, once a day at most." |
| no | `unsubscribed` | "Saved." |
| no | absent | "Saved.", or after "Start emails again" also that the emails were asked for again |
| no | `account` | "Saved." |
| no | `stopped` | that emails to it are still stopped, and how to start them |

The line under the address says where the emails go, or that none comes until the address is confirmed, so the note does not repeat it. After the RSVP deadline the note adds "RSVPs have closed, so we can’t take a different one."

On a deployed tier the sample wedding (`BOOTSTRAP_WEDDING_ID`) sends no guest email of this kind, so a save there says "Saved."

### An email that waits

The batch that stores the address writes a `guest_mail_waiting` row for the email before anything is sent, so an email that a stopped Worker never sent is still tried. The row names the seat and holds no address and no hash; each try plans the email again, so an unsubscribe, a changed or removed address, a withdrawn household, a deleted wedding and the restore's stop all win ([guest-mail-waiting.ts](../../cire/api/src/services/guest-mail-waiting.ts)).

- **Kept** for another try: a 429, a whole request Resend refused or never answered, a send that stopped before it mailed, an email past the 1,000 of the day (`sender_limit`), and a later try at a linked account past its mailbox's limit (`mailbox_limit`). **Dropped**: one that went, one address Resend refused alone, an email that could not be built, any other skip or mailbox's limit, and a request to confirm that Resend never answered. Where the Worker stops after the log says that the email went and before the row is dropped, the next run that finds the row due drops it.
- **One key while the email is the same.** The batch that counts the email also marks the row as maybe gone (`unsure_since`), and the batch that gives the counts back clears the mark. A marked row is tried only under the same Resend key, uncounted, and for at most 23 hours, since Resend forgets a key after 24; its next try comes at most 21 hours on, so two runs of the trigger lie before the row goes and the 04:00 hour, which sends none, cannot take the last. That holds only for the seat's own address, which cannot change without a new save. A try at a linked account's address is always a new email, as an unmarked one is: a new key, counted and held to every limit. The account's address can change between two tries under the same link, and the row keeps no address to compare. So a linked guest may get the email a second time when Resend took a try and never answered. The same goes for a seat linked or unlinked since the marked try.
- **A second save** of one seat makes a new email in place of the one that waits, when the household's allowance has room. Past it, the email that waits stays for the same address, even when the save lands as a try begins. A linked seat's marked email stays for its next try whatever was saved, since it goes to the account.
- **Tries** come 1, 3, 7, 15, 31 and 63 hours after the save, on cire-api's hourly trigger (minute 30 of every hour but 04:00 UTC's; [crons.ts](../../cire/api/src/lib/crons.ts)). When the day's quota, the 1,000 or, for a later try at a linked account, its mailbox's limit is spent, the next try waits for midnight UTC and the one that found it so is not among the six.
- **A run tries at most 2** (`WAITING_TRIES_PER_RUN`) and stops at the first that Resend does not take, so a backlog takes at most 46 of a day's emails. It takes the weddings in turn, the one with the fewest due first, so one with many waiting holds up no other.
- **After 72 hours** an email is dropped, with one warning that holds the count.

### The operator's alert

The first time in a UTC day that Resend refuses the email that follows a guest's own save for one reason (`daily_quota`, `monthly_quota`, `refused`, `no_answer`), cire-api logs the error `guest email is failing` and sends one email through Cloudflare's email service, not Resend ([guest-mail-alert.ts](../../cire/api/src/lib/guest-mail-alert.ts); [[email#The operator's alert through Cloudflare]]). It names no guest and no wedding. A per-second 429, one refused address, a limit and a skip raise none. An alert that was not delivered is tried again by each hourly run until it is 3 days old. A sender takes the alert before it sends it, so two runs at once send one; an alert whose Worker was cut off goes again after 5 minutes, so it comes at least once and may come twice. Without a channel set up, the log line is the only signal. `send` raises no alert: a new caller of it must raise its own, with the `trouble` it answers.

## The invitation by email

`inviteMailService.request` ([invite-mail.ts](../../cire/api/src/services/invite-mail.ts)) builds the send of kind `invite_live`: the text a host copies by hand, as an email. Both come from [invite-message.ts](../../cire/guest-email/src/invite-message.ts) in `@cire/guest-email`: the hosts' own line or the default one, the link to the invitation page, and the household's code. Tests call it; no route sends it.

- **Each seat gets its own household's code.** The statement that reads the address reads the code beside it, and hands both to `compose`.
- **The page is linked whatever the wedding's slug**, unlike in the email a guest's own save makes ([[#When a guest saves their own address]]). The hosts chose the household, and attest that they may write to the addresses they added.
- **A replaced code can go at once.** The 10 minutes that hold back a second email count only invite emails later than `families.code_changed_at`. A send that is running when a code is replaced holds back that household's emails that have not gone yet, as `skipped` / `changed`.

### The preview

`POST /api/organiser/weddings/:weddingId/invite-email/preview` ([invite-email.ts](../../cire/api/src/routes/invite-email.ts)) tells an owner or an editor what the email would do. The body is `{ "households": "all" }` or a list of 1 to 5,000 household ids. It writes nothing. It is behind a limiter of its own, 60 a minute per organiser, before the role gate. An id that is no guest household of the wedding is left out of the answer. The host portal shows it on Invite → Codes, in the "Invite email" card ([[cire-invite-builder#Organiser UI]]).

| Field | What it holds |
|---|---|
| `delivery` | `on` or `off` |
| `addresses` | how many addresses of the guests' own would get the email |
| `linkedAccounts` | how many seats are linked to a Musubi account. It does not say whether cire has the account's address |
| `skipped` | how many addresses would not get it, by reason: `suppressed`, `withdrawn`, `unconfirmed`, `same_address`, `repeat` |
| `households` | one `{ familyId, state, codeReplaced }` for each guest household, by id |

| `state` | When |
|---|---|
| `reached` | at least one of its seats has an address or a linked account that would be mailed, as far as the hosts know |
| `no_address` | no guest of it has an address or a linked account, so a host copies its message by hand |
| `skipped` | every address it has is left out for a reason `skipped` counts |
| `withdrawn` | the hosts turned its invitation off |

**`codeReplaced`** is true when a host sent the household an `invite_live` email and its code was replaced since, so the code in that email no longer opens the invitation. A later send clears it. False promises nothing: a household put back after a delete has no log rows, and a household whose only email of the kind was held back as shown on the guest list has no mark.

A preview of one household can be asked for as often as a host likes, so every field turns only on what a host may know: what the guest list shows, which seats are linked, and what the hosts did, which is to send and to replace a code. `previewCounts` ([guest-comms-preview.ts](../../cire/api/src/services/guest-comms-preview.ts)) is therefore no copy of the send's plan, which also knows what a host is not told ([[#What a host sees]]). It differs in three ways a host can meet:

- `repeat` is counted from the last time a host sent the household the same kind of email, whatever came of that send. A send refused with a 429 can go again at once while the preview still says `repeat`.
- A link whose account cire holds no address for counts as a linked account, though nothing would go.
- The host's own 1,000 emails a day are not in it.

## Links

Two links, both on cire-api's own origin and both mounted before `originGuard` ([[cire-auth]]), behind their own per-IP limiter (30 a minute):

- `GET` / `POST /api/guest-comms/unsubscribe?t=` — the GET shows a page, the POST acts. Every email names the POST in `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058).
- `GET` / `POST /api/guest-comms/confirm?t=`.

The token is AES-GCM sealed under a key derived (HKDF-SHA-256) from `CIRE_GUEST_LINK_SECRET`, one key per link, so the URL shows no id or hash ([guest-comms-links.ts](../../cire/api/src/lib/guest-comms-links.ts)). It names the wedding, the seat, the hash of the address the email went to, the linked account's id when the address was the account's, and when it was sent. Without the secret, or with one under 32 characters, the routes answer 503.

`guestCommsService.unsubscribe` runs in one batch, whatever has become of the seat since the email. Either way, every account link of the wedding that keeps the mailbox, in any of its spellings ([[#Confirmation]]), loses that address and is marked stopped (`mail_stopped_at`), and a repeat moves the time of the mailbox's rows on, so a confirmation sent before it lifts nothing. No time it writes moves back. Each row is written once by an insert that skips a row already there, and its time moved on by a statement of its own, so the batch can tell a repeat, which only moves times, from an unsubscribe that changed something.

**The record outside the database.** An unsubscribe that changed something, a row written, an address cleared or a link stopped, writes a `guest_unsubscribed` deletion record once its batch has run: the wedding, the mailbox's hash (`mailboxKey`) and the account the email went to, or none ([[backup-dr#Deletion records outside the databases]]). A restore of `cire-db` would otherwise bring the address back unseen; the replay applies the record again. It is one try, run after the page answers, which the Worker waits for (`waitUntil`; a run with no Worker context, such as a test or the Bun dev server, waits for it before answering): a record that cannot be written is logged (`deletion record write failed`) and counted (`cire.deletion.record.writes`, `result` `failed`), and the page says what the batch did. A repeat that changes nothing writes none; one that changes something, after an address was given again, takes the older record's place. A confirmation writes none, so a restore loses a confirmation and the mail stays stopped.

From an email to an address on the guest list:

1. The address goes, in every spelling of its mailbox, from every seat of the wedding that has it, with its consent record.
2. The mailbox's hash stays, as an `unsubscribed` row for each seat that had it. When none did, and the mailbox has no row the hosts are told of, one stays under no seat.
3. Nothing names the seat of a link it stopped, since the email went to somebody else. The hosts go on seeing that seat as linked ([[#What a host sees]]), and it gets nothing while the link stands.

From an email to a linked account:

1. No seat loses an address. The mailbox gets an `account_stopped` row under no seat where it has no row yet. That row holds every seat's mail to it, at a seat or through a link, and tells the hosts of it on no seat.
2. Every link the account has in the wedding loses the address it keeps and is marked stopped, under a `link:` row of its own. Only the mailbox the email went to is kept as a stop: an email sent before the account changed its address reaches whoever reads the old mailbox, so the account's new address goes on being mailed wherever it is.
3. The seat of each of those links keeps any other address of its own and gets nothing there, under a `seat:` row that names it, with one more under no seat when the hosts gave the address. Another seat that has that address keeps its emails. A seat the account has left since is not touched: its address may be someone else's by now.

Each link has its own pages ([guest-comms-links.ts](../../cire/api/src/routes/guest-comms-links.ts)), because one reader wants the emails and the other does not. They share a shell with the reply digest's stop page ([link-page.ts](../../cire/api/src/lib/link-page.ts)).

| | Unsubscribe | Confirm |
|---|---|---|
| GET | asks, with one button, and says the address comes off the wedding's guest list, or, from an email to a linked account, that the address cire keeps from the account is deleted | asks, with one button, and says the address was unsubscribed |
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
| `account_email` | the link route, from the guest's own `cire_org_session` email when that session is the linking profile's and still stands; every sign-in of a profile that made one of the account's links, on every versioned link of the account that is not stopped; cleared by a stop, when a sign-in brings no proven address or one cire does not store (`isValidGuestEmail` in `@cire/guest-email`), and when osn-api revokes the account's sessions (connection revoked, sign out everywhere, recovery disowned, email changed, erasure). A deleted profile's links go with it. The account's other links keep the address, unless the account's consent to cire named that profile: osn-api then revokes the account's sessions, and the address is cleared as above ([[sessions#Sign out everywhere else reaches cire]]) |
| `email_notice_version` | the link route |
| `mail_stopped_at` | an unsubscribe of the account, or of the address the link keeps; a `link:` row in `email_suppressions` says it was the account's own |

### After a stop

- **A sign-in to cire stores nothing on a stopped link**, whatever address it brings, so it never starts the emails again. It refreshes the account's links that are not stopped, as ever.
- **An own address the seat had by the time of the stop stays there and gets nothing**, also after the link is gone, until someone gives it again, with "Start emails again" for one. The next send then asks it to confirm. A different address given since is mailed: the guest asked for it.
- **A link stopped from an email to somebody else** stops the seat's mail and nothing more: the seat's own address gets nothing while the link stands, and is mailed again once the guest unlinks.
- **Linking again asks afresh.** Unlinking deletes the link and its mark, and the `link:` row then matches no link. The new link keeps the account's address, which is still unsubscribed by its hash. The next send asks it to confirm, and nothing else goes there until it does. An account whose address is the seat's own stopped one is asked too. The hash also outlives "Remove my Cire data" and the account's erasure, and goes with the wedding's guest data.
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

The note after a save is in [[#When a guest saves their own address]].

"Start emails again" saves the same address with the consent box ticked afresh, before the RSVP deadline and after it. It lifts the seat's own removal, and one whose guest has been deleted. It lifts no unsubscribe: the box then says that the address has to be confirmed by email first. When the removal was another member's, the box says that someone else on the invitation stopped them and can start them again.

After the deadline the API takes only an address that is the seat's already: the one it holds, one its guest removed, or one an unsubscribe took away or stopped at the seat (`isOwnAddress`).

### What a host sees

On the guest list, the editor and the spreadsheet import ([[cire-guest-event-editor]]):

- an address that is unsubscribed shows "unsubscribed: the guest must confirm first", whichever seat it was unsubscribed from, and a guest whose address an unsubscribe took away, or whose link their own account's email stopped, shows "unsubscribed from wedding emails". Neither says who did it or when. A removal shows "opted out", and comes first when both hold;
- a host who adds an unsubscribed address is told, before they attest to it, that the guest has to confirm before any other email goes there;
- undoing a change never puts an unsubscribed address back.

**A stop made from an email to a linked account is told of on the account's own seats, never by the address.** The guest list shows each seat the account is linked to as unsubscribed, and no other seat. Where the seat has an address of its own, a preview and a send answer `unconfirmed` for it; where it has none, they count it among the seats with no address, as any seat an unsubscribe took the address from. Its own address, stopped with it (`seat:`), counts as unsubscribed wherever the hosts give it, since they gave it or saw it on the guest list. The stop of the account's own address is in no answer about an address (`shownByAddress` in [email-suppression.ts](../../cire/api/src/services/email-suppression.ts)): a host who types it on any seat, an existing one or a new guest, gets no warning, attests to the same, sees the seat as not unsubscribed, and an undo puts it back. The address still gets nothing but the request to confirm, and a preview and a send answer for that seat as for an address nobody stopped: the preview counts it among the emails to send, and the send answers what came of the request to confirm, or of its batch where none was made, and `repeat` within ten minutes. The comms log keeps `skipped` / `account_stopped` for it, or the batch's own result where the batch did not go. The stop leaves the account's address on every seat that has it, and those seats are told of in the same way.

**A link stopped from an email to somebody else is told of nowhere.** The stop link in an email to an address stops every link that keeps it ([[#Links]]), and the hosts would learn whose account holds that address if any answer changed. So the guest list shows the seat as it did, a preview and a send answer `linked_account` for it, and nothing goes to it while the link stands.

A send answers for each seat (`Plan` in [guest-comms-plan.ts](../../cire/api/src/services/guest-comms-plan.ts), `GuestCommsAddressOutcome` in [guest-comms.ts](../../cire/api/src/services/guest-comms.ts)):

| The seat | The host is told |
|---|---|
| is mailed at its linked account's address, or was until a stop from an email to somebody else, or is linked with no address to mail | `linked_account`, whatever happened and whatever holds the address |
| has an address of its own that is unsubscribed, for the wedding or at the seat alone, by any stop but that of a linked account's own address | `skipped` / `unconfirmed`, whether or not an ask went |
| has an address of its own that only the stop of a linked account's own address holds, from before the send or made while it ran | what a seat nobody stopped is told: what came of the request to confirm, or of its batch where none was made, `sender_limit` past the host's 1,000, and `repeat` within the window |
| any other | what its log row says: a stop made while the send ran reads `skipped` / `changed` |

Two kinds of seat are held back without the host being told: one that only the stop of a linked account's own address holds, and one whose mailbox has had its emails for the day (`mailbox_limit`), a count other weddings add to. A send answers for each as for any other seat in its batch: `sent` when the batch went, and the batch's own result and reason when it did not.

**What a host is told about a send comes from what `send` answers, never from the comms log**, which keeps the true result for `via_account` and `address_confirmation` rows. One read of the log is allowed to reach a host, `sendReached` in [guest-comms-plan.ts](../../cire/api/src/services/guest-comms-plan.ts), for the preview's `repeat` and `codeReplaced`. It asks only whether a host sent to the household while the guest list showed a seat that could be reached. It admits every result and every reason a host is not told, so it says what the host did and nothing of what followed. Never narrow it by a result, a limit or a hidden reason.

The time `send` takes grows with the emails it sends. A host-facing route therefore answers before the emails go, not after, so its response time does not show how many went.

An OSN email change clears the account's address here ([[sessions#Sign out everywhere else reaches cire]]). Until the guest next signs in to cire, which stores the new one, their seat is mailed at its own address, or not at all when it has none.

## Tables

| Table | Holds | Goes |
|---|---|---|
| `guest_comms_log` | one row per seat each time a send reaches it: kind, result, reason, `via_account`, time; no address, hash or body | with the guest, the wedding, and the guest-data sweep |
| `email_suppressions` | per wedding and hash, of an address or of a mailbox, or a stopped link's id: the seat, the reason and the time | as [[#Suppressions]] says, with the wedding, and the guest-data sweep |
| `email_confirmation_asks` | per wedding and mailbox hash: asks, last ask, the batch that claimed it | with the wedding and the guest-data sweep |
| `guest_mail_waiting` | per guest and kind: when the address was saved, the send's id, tries, the next try, and since when a counted try may have gone; no address or hash | when the email goes, cannot go, or is 72 hours old; with the guest, and with a restore's replay |
| `owner_notice_budget`, `guest-mail…` and `guest-saves…` rows | per UTC day and per host profile, creator's profile, wedding, household or mailbox tag, or two of them: emails sent, or saves made | with the next guest email or owner notice counted after the day, an alert not delivered 3 days later; the rows that name a profile also with its account's erasure |

The database refuses a `result`, `kind` or suppression reason outside its set, and an `account_email` with no notice version (CHECKs and triggers in the `guest_comms` migration). [[retention]] and [[data-map]] carry all five.

The database also has an `email_confirmations` table and a `guests.email_confirm_after` column that nothing reads or writes. englishstreetventures/osn#2872 drops them.

## Tests

- `cire/api/tests/services/guest-comms.test.ts` holds the rules above, two sends at once and a send cut off between batches among them.
- `cire/api/tests/services/guest-mail-limits.test.ts`, `guest-mail-waiting.test.ts` and `guest-mail-alert.test.ts` hold the limits, the wait and the alert; `cire/api/tests/routes/guest-email-mail.test.ts` holds the save's answer, given before the email goes.
- `cire/api/tests/services/guest-comms-preview.test.ts` holds the preview: what each household is told, and pairs of weddings that differ only in something a host is not told, whose previews must be equal. `cire/api/tests/services/invite-mail.test.ts` sends the invitation and checks each logged message for its own household's code and no other. `cire/api/tests/routes/invite-email.test.ts` holds the route.
- `cire/host/tests/components/invite/InviteEmailReach.dom.test.tsx` holds the card that shows the preview, `InviteEmailReach.browser.test.tsx` its layout with up to 400 households, and `tools/e2e/tests/flows/cire-checklist-holders.flow.ts` reads it against the real route.
- `tools/e2e/tests/flows/cire-member-step.flow.ts` saves an address and follows the links in the emails that arrive.
- `cire/api/tests/db/d1-integration.test.ts` runs the batches on Miniflare's D1, where each is one transaction.
- `cire/api/tests/workerd/guest-comms-send.test.ts` runs a whole send on workerd; `guest-comms-send.measure.ts` beside it measures one.
- `cire/api/tests/workerd/entry.test.ts` opens both links on the built Worker, with its compiled routes: a one-click POST, each link's own pages and headers, and the 429 page.
