---
title: "@musubi/support — the Musubi support Worker"
aliases:
  - Musubi support
  - musubi-support
tags:
  - musubi
  - support
  - email
  - worker
status: current
packages:
  - "@musubi/support"
  - "@tools/local-support"
related:
  - "[[osn-and-musubi]]"
  - "[[ai-worker]]"
  - "[[dev-environment]]"
  - "[[infrastructure-as-code]]"
  - "[[free-tier-limits]]"
  - "[[email]]"
  - "[[data-map]]"
  - "[[subprocessors]]"
  - "[[retention]]"
  - "[[access-control]]"
  - "[[account-deletion]]"
  - "[[dsar]]"
  - "[[devloop-urls]]"
  - "[[production-deploy]]"
  - "[[overview]]"
last-reviewed: 2027-01-01
---

# The Musubi support Worker

One Worker holds the support tickets of Cire and Musubi, in one database, and serves the private inbox where the owner answers them. Products reach it over service bindings. It emails answers to customers and alerts to the owner through Cloudflare.

It runs on dev with support on. **Support is closed to customers everywhere that is deployed:** cire-api answers its support routes only where `SUPPORT_OPEN` is `"true"`, and no deployed tier sets it ([[#Opening it to customers]]). On dev, cire-api binds `CireSupport` and osn-api binds `MusubiSupport`, and the two tell the Worker what an account or wedding deletion takes ([[#The two queues]]). Production declares no Worker, database, secret or binding for it: nothing there is queued for the Worker, and an account export there has no line about support.

| | |
|---|---|
| Package | `@musubi/support` ([`musubi/support`](../../musubi/support)) |
| Entry | [`src/entry.ts`](../../musubi/support/src/entry.ts): `CireSupport`, `MusubiSupport`, and a default handler that serves the inbox |
| Worker | `musubi-support-dev` on dev, on `support.musubi.<DEV_DOMAIN>`. No cron, no `workers.dev` host |
| Database | `musubi-support-db-dev`, logical id `MusubiSupportDb`, migrated from `musubi/support/migrations` |
| Stack | `musubi/infra`, declared before osn-api, which binds it ([[infrastructure-as-code#The stacks]]) |
| Spec and plans | [`2026-12-30-customer-support-design.md`](../../docs/superpowers/specs/2026-12-30-customer-support-design.md), [`2026-12-30-customer-support-1-service-and-inbox.md`](../../docs/superpowers/plans/2026-12-30-customer-support-1-service-and-inbox.md), [`2026-12-30-customer-support-2-cire-hosts-and-vendors.md`](../../docs/superpowers/plans/2026-12-30-customer-support-2-cire-hosts-and-vendors.md) |

## The contract

A caller's rights come from the class it binds, so the two classes share no base class. The product is set by the class and never by an argument: `CireSupport` cannot read a Musubi ticket through the calls that read one person's tickets. The types are in [`src/contract.ts`](../../musubi/support/src/contract.ts).

| Class | For | Methods on both | Methods of its own |
|---|---|---|---|
| `CireSupport` | cire-api | `open`, `openSignedOut`, `list`, `read`, `writeAgain`, `close`, `unread`, `status` | `raiseLimit`, `limit`, `forgetPeople`, `forgetSubjects` |
| `MusubiSupport` | osn-api | the same | `exportRows`, `forget`, `tidy`, `health` |

`exportRows` and `forget` reach **every product's** tickets, so no Worker but osn-api may bind `MusubiSupport`. The caller checks who the person is before it calls: the Worker takes the profile id it is given.

| Class | Signed-in senders | Signed-out senders |
|---|---|---|
| `CireSupport` | `host`, `vendor` | `guest`, `signed_out` |
| `MusubiSupport` | `account` | `signed_out` |

Every method answers `{ ok: true, … }` or `{ ok: false, error }`, and none throws an error of its own. The binding itself can still fail, so a caller catches that.

| Error | When |
|---|---|
| `bad_request` | The input does not decode, the class does not take the sender, `begunAt` is out of its range ([[#What a ticket says]]), or another profile used the `sendKey` |
| `off` | `SUPPORT_ENABLED` is not `"true"` |
| `not_found` | No such ticket, or one that is not this profile's in this product. The two answer the same |
| `too_many` | The profile has written 10 messages this UTC day, or 200 signed-out and guest tickets have arrived in it |
| `ticket_full` | The person has written 500 messages in this ticket. They can open another |
| `unavailable` | The Worker or its database failed. Sending again with the same `sendKey` is safe |

While support is off, `open`, `openSignedOut`, `list`, `read`, `writeAgain`, `close`, `unread`, `status` and `limit` answer `off`. `raiseLimit`, `forgetPeople`, `forgetSubjects`, `forget`, `exportRows`, `tidy`, `health` and the inbox work either way.

### What a ticket says

| Field | Rule |
|---|---|
| `sendKey` | The caller's own random key, at most 256 characters. Required on `open`, `openSignedOut` and `writeAgain` |
| `text` | 1 to 4,000 characters once trimmed |
| `about.page` | A key for the page, `[a-z0-9-/]{1,64}`. Never a URL |
| `about.subject` | `{ id, name }`: the wedding of a `host` or `guest`, or the listing of a `vendor`. The name is one line, at most 256 characters. An `account` or `signed_out` ticket takes none |
| `about.reason` | `plan_full`, or none |
| `about.limit` | `{ kind: "cire_mail", day }`, with the day from 2 days before today to 1 day after it, or none |
| `replyTo` | At most 320 characters, one address. Optional when signed in, required when signed out |
| `begunAt` | On `CireSupport`'s `open` alone, and required there: when the caller checked that the person is signed in, in Unix milliseconds. More than 5 minutes before the Worker's own time, or more than 1 minute after it, is a `bad_request` |

`begunAt` becomes the ticket's `createdAt`, unchanged. cire-api reads it from cire's database, whose clock also times a removal, so `forgetPeople` compares two readings of one clock. A replay after a restore is the exception: it queues the time in the deletion's record, which is a Worker's. Every other time on a ticket is the Worker's own: a portal ticket's `createdAt`, which the inbox shows as **Sent**, can be up to 5 minutes before its first message or 1 minute after it.

`sendKey` is what makes a call safe to send again. A key the Worker holds answers as the first call did, even when what came with it would now be refused, so a caller whose answer was lost gets the first ticket back. It is unique to a product: the same profile gets its first ticket, and any other gets `bad_request`. A `writeAgain` whose key the ticket already holds adds nothing and answers `ok`.

`open` answers the ticket's `id` and `reference`, and `openSignedOut` the reference alone. A reference is `CS-` and six characters with no look-alike letters, drawn at random. It opens nothing by itself.

`status` answers `signedOutFull`: whether the UTC day takes no more signed-out and guest tickets ([[#Limits]]).

`list` answers the newest 50 tickets of one profile. `read` answers one ticket with its messages, and marks its answer read in the same batch. `unread` counts the profile's tickets with an answer not yet read, whatever their status. On `CireSupport` both `list` and `unread` take the `sender` too, `host` or `vendor`, and answer for what the person sent as that alone: an answer to a vendor's ticket puts no dot on the host portal.

`raiseLimit` takes `cire_mail` or `cire_free_ai`, a day near today and a whole number as the cap. The same or a lower cap for that day changes nothing, and a higher one alerts the owner again, cleared or not. `limit({ day })` answers the code a customer can cite, such as `MAIL-30DEC`, or `null` when `cire_mail` was not raised for that day or the owner cleared it.

`forgetPeople` takes up to 200 people, each with a `before` of their own, and deletes the Cire tickets each began at that time or earlier, as a host and as a vendor. A ticket begun later stays. `forget` takes up to 200 profiles and deletes their tickets in every product, whenever they were begun. Messages and emails go with a ticket. `forgetSubjects` takes up to 200 wedding or listing ids off the Cire tickets that name them and keeps the tickets. A signed-out or guest ticket has no profile, so none of the first two reaches it.

`exportRows` answers the tickets of up to 200 profiles, every product, in the order of their ids. A page holds at most 200 tickets, and ends earlier rather than hold more than 8 MiB of message text, though it always holds one ticket. Send `next` back as `after` until it is `null`.

## Who calls it

| Caller | Method | When |
|---|---|---|
| cire-api | `open`, `list`, `read`, `writeAgain`, `close`, `unread` | Someone signed in to a portal asks for help, where support is open ([[#cire-api's routes]]) |
| cire-api | `openSignedOut`, `status` | Someone with no session asks for help, or a page asks whether it may offer the form, where the open form is on ([[#The open form]]) |
| cire-api | `forgetPeople`, `forgetSubjects` | A person's Cire data or a wedding goes: once at once, then from the queue at 04:30 UTC ([[#The two queues]]) |
| osn-api | `forget` | Its run every six hours, for each profile that is gone ([[#The two queues]]) |
| osn-api | `exportRows` | A person downloads their data ([[dsar#Art. 15 — Right of access]]) |
| osn-api | `tidy` | The same six-hourly run ([`support-account.ts`](../../osn/api/src/services/support-account.ts)). A failure logs `scheduled Musubi support tidy failed` and ends nothing else in the run |
| osn-api | `health` | `GET /health/support` ([[#Health and deploys]]) |

Nothing calls `raiseLimit` or `limit`. osn-api opens no ticket.

Each caller decodes what comes back, and treats a throw, no answer in time and an answer outside the contract as a failure with a fixed name. cire-api waits 2 seconds for `unread` and `status` and 10 for any other call; osn-api waits 10, and 5 for `health`. The Worker holds a `tidy` open, so osn-api giving up does not stop a deletion part way.

`SUPPORT_EXPECTED`, which both stacks set beside the binding, says the tier runs this Worker: cire-api on dev, osn-api on dev and on an investigation stage. With the binding lost, a deletion is then still queued, the drain logs `not_bound` and keeps its rows, and the export says what it could not read. A tier with neither, as production is, queues nothing and exports nothing of it.

### Opening it to customers

| Variable on cire-api | Decides | Set on |
|---|---|---|
| `SUPPORT_OPEN` | Whether a person may ask: the routes below, and nothing else. Only the exact text `true` opens them | No deployed tier. `dev-env` sets it for a local cire-api ([[#Running it locally]]) |
| `SUPPORT_EXPECTED` | Whether a deletion is queued for the Worker, open or closed | Dev, by the cire stack |
| `SUPPORT_TURNSTILE_SECRET_KEY` | Whether the form for someone with no session may open too, and what checks each send. Without it that form stays shut on a deployed tier, whatever `SUPPORT_OPEN` says | No tier. [[turnstile#Opening the support form on dev]] has the steps |

While support is closed, `GET /api/support` answers `{ "on": false, "unread": 0 }`, `GET /api/support/open` answers `{ "on": false }`, and every other route 404 `support_off`.

### cire-api's routes

These are for someone signed in; [[#The open form]] has the two for everyone else. All are under `/api/support` ([`routes/support.ts`](../../cire/api/src/routes/support.ts)), and every answer is `no-store`. `as` is `host` or `vendor`, the portal the person asks from.

| Route | Does | Answers |
|---|---|---|
| `GET /?as=` | Says whether support is open here, and counts the answers not yet read | 200 `{ on, unread }`. `on` is `false` too when the Worker cannot be asked, or the rate limit's binding is missing |
| `GET /tickets?as=` | Lists the newest 50 the person sent from that portal | 200 `{ tickets }` |
| `POST /tickets` | Opens a ticket, about a wedding (host) or an organisation (vendor) if one is named. The ticket names the listing the organisation owns, and none while a claim waits for an operator. The organisation writes its listing's name itself | 201 `{ id, reference }` |
| `GET /tickets/:id` | Reads one with its messages, and marks its answer read | 200 `{ ticket, messages }` |
| `POST /tickets/:id/messages` | Adds a message | 200 `{ ok: true }` |
| `POST /tickets/:id/close` | Closes it | 200 `{ ok: true }` |

A refusal comes in this order: 401 with no sign-in, 404 `support_off`, 429 past 60 requests a minute from one profile or 503 with no rate limit to ask ([[rate-limiting]]), then what the request itself earns.

| Refusal | When |
|---|---|
| 400 `bad_request` | The body or `as` does not decode, or the Worker says so |
| 401 `unauthorised` | Not signed in, or the session that asked ended before the ticket was opened |
| 403 `session_required` | An access token asked to open a ticket. Opening one needs the portal's session cookie |
| 403 `forbidden`, `not_org_member` | The person holds no seat on the wedding named, or is not in the organisation named. Any seat will do |
| 404 `wedding_not_found`, `not_found` | No such wedding or ticket. Someone else's ticket answers as one that does not exist, to the byte |
| 409 `ticket_full`, 429 `too_many` | The Worker's own limits ([[#Limits]]) |
| 413 | The body is over 32 KiB |
| 429 `Too many requests` | Past the rate limit, or its binding threw |
| 500 | A read of cire's own database errored |
| 503 `support_unavailable` | The Worker could not be asked, or could not first delete what a removal took, or cire's read of its queue for that removal ran out of time. The summary answers `on: false` in each case |
| 503 `rate_limiter_unavailable` | The rate limit's binding is missing |

To open a ticket, cire-api asks its own database once, on the primary: that this session still stands, that the wedding is live, that the person holds a seat on it, what it is called, or which listing the organisation named owns, and what time it is there. That time is `begunAt`. So the name of the wedding or the listing in a ticket comes from cire's database, never from the browser, and a session a removal has ended opens nothing.

The `sendKey` cire-api sends with it is a SHA-256 over the session's id and the browser's own key. A send repeated in one session gets its first ticket. One repeated after a removal and a new sign-in opens a new ticket: under the browser's key alone, the Worker would answer with the ticket the removal is about to delete. Signing out and in between two sends makes a second ticket too. A message is sent under the browser's key, which the Worker holds to one ticket.

Every other route first looks in cire-api's queue ([[#The two queues]]) for a removal of the person's own. While one is there, answered or not, the route has the Worker delete the tickets that removal took, and only then makes its own call. So a person who signs in again is not shown those tickets, and a message to one is a 404 `not_found`. One that lands inside a request, after the deletes, shows until the next request. If that first call fails, or the look in the queue runs out of time, the route answers 503 `support_unavailable`, or `on: false`. Where no row is there, that costs one read and no extra call. `GET /` gives the read, the deletes and the count 2 seconds in all.

### The open form

A guest on an invite and a visitor to the marketing site have no session to ask with, so they have two routes of their own ([`routes/support-open.ts`](../../cire/api/src/routes/support-open.ts)). Neither reads or sets a cookie, and every answer is `no-store`. No page shows the form yet.

| Route | Does | Answers |
|---|---|---|
| `GET /api/support/open` | Says whether a page may offer the form | 200 `{ on }`. 429 past 60 a minute from one address, or from one that cannot be read; 503 `rate_limiter_unavailable` when the rate limit's binding is missing |
| `POST /api/support/open` | Opens a ticket | 201 `{ reference }` |

The form is on where `SUPPORT_OPEN` is `"true"`, the Worker is bound, and there is a Turnstile secret to check a send with. Only where `OSN_ENV` is exactly `local` does it open with no secret, unchecked; the local Bun server (`local.ts`), which no tier deploys, takes a missing `OSN_ENV` as `local`. Where it is off, the read says so and asks nothing. Where it is on, the read also answers `on: false` on a day that is full and while the Worker cannot be asked. Each isolate keeps what the Worker's `status` answered for 60 seconds, and a call that came to nothing for 10, so two visitors can read different answers for that long.

The body is at most 32 KiB, and a key that is not listed here is a 400:

| Field | From an invite | From the marketing site |
|---|---|---|
| `from` | `guest` | `signed_out` |
| `slug` | The invite's | Not taken |
| `page` | `invite`, `gifts` | `help`, `sign-in-host`, `sign-in-vendor` |
| `sendKey` | A version 4 UUID, as `crypto.randomUUID()` makes | The same |
| `text`, `replyTo` | As [[#What a ticket says]] has them | The same |
| `turnstileToken` | The widget's token, needed wherever there is a secret | The same |

A guest's ticket names the wedding at that slug, by its name in cire's database, and nothing of who the guest is: the route never learns it, since it reads no cookie.

A send is refused in this order, each before the next step's cost:

| Refusal | When |
|---|---|
| 403 `forbidden` | `Origin` is neither the invite's (`WEB_ORIGIN`'s first) nor the marketing site's (`MARKETING_ORIGIN`) |
| 404 `support_off` | The form is off. A full day is not asked about here |
| 429 `Too many requests`, 503 `rate_limiter_unavailable` | Past 5 sends a minute from one address, or an address that cannot be read; the rate limit's binding is missing. Both limits count an IPv6 address by its /64 ([[rate-limiting]]) |
| 413, 400 `bad_request` | The body is too big, or does not decode |
| 403 `forbidden` | The `Origin` is the other kind of sender's. The kind is in the body, so this comes after it |
| 403 `turnstile_failed` | The token is missing, wrong or used, the secret is wrong or one of Cloudflare's test secrets, or Cloudflare did not answer ([[turnstile#The support form]]) |
| 404 `wedding_not_found` | No live wedding has that slug |
| 500 `Internal error` | cire's own database failed on the look for a guest's wedding. The token is spent, so a new try needs a new one |
| 429 `too_many`, 400 `bad_request` | The Worker says so |
| 503 `support_unavailable` | The Worker could not be asked, or gave any other answer |

A send whose answer was lost is sent again with the same `sendKey` and a new token, and gets the first ticket's reference.

### The two queues

The Worker learns that someone or something is gone from a queue in the caller's own database. Both tables are called `support_forgets`.

| | osn-api's | cire-api's |
|---|---|---|
| **Holds** | A deleted profile | A `person` whose Cire data went, or a purged `wedding` |
| **Written by** | The batch that deletes the account or the profile, and a replay after a restore | "Remove my Cire data", an account deletion's erasure and an operator's, on the call that leaves the person no seat to take; the purge, in the batch that deletes the wedding; a replay after a restore |
| **Drained** | After the Musubi AI queue, in the run every six hours: at most 200 rows | At 04:30 UTC: at most 2 passes of 200 rows |
| **Calls** | `forget` | `forgetPeople` with each row's time, and `forgetSubjects` |
| **A row goes** | On the second `ok: true` | The same |
| **Log lines** | `Musubi support forget failed`, `Musubi support forget drain failed` | `Musubi support forgets waiting`, `Musubi support forgets drain failed`, and `Musubi support forget failed` from an ask made outside the queue's run |

- **Each row is asked twice**, the second time at least an hour after the first answer, because a ticket opened just before a deletion can still be on its way to the Worker. In practice the second ask is the next run's.
- **cire-api also asks at once**, after the removal, the erasure or the purge. For a person who comes back, it asks on every request while their row is there, but for one that opens a ticket, before it serves them their tickets. None of these asks settles anything: the row stays for the queue's own two.
- **A call that fails is split in two once**, so one row the Worker refuses does not hold back the rest. Rows that failed go behind the others.
- **The restore stop holds both** ([[backup-dr#Runbook: replay the deletion records after a restore]]). cire-api reads it before each pass.
- **A soft-deleted wedding queues nothing**, and nor does a seat or a guest link removed: the purge queues the wedding when it deletes it.

The code is in [`cire/api/src/services/support-forgets.ts`](../../cire/api/src/services/support-forgets.ts) and [`osn/api/src/services/support-forgets.ts`](../../osn/api/src/services/support-forgets.ts).

### The owner

The owner reaches the inbox over HTTPS ([[#The inbox]]).

## Tickets

| Status | Means |
|---|---|
| `new` | Waits for the owner |
| `answered` | The owner has answered, and the person has not written since |
| `closed` | Closed by the person or the owner |

| Move | Who | From | To | Only when |
|---|---|---|---|---|
| Open | A person | none | `new` | Under the day's limit ([[#Limits]]) |
| Write again | A signed-in person | any | `new` | Under the day's limit and the ticket's ([[#Limits]]) |
| Answer | The owner | any | `answered` | The ticket's newest message is the one the page showed |
| Answer a limit's group | The owner | `new` | `answered` | The ticket cites the limit and has no message the page did not show |
| Close | The person | `new`, `answered` | `closed` | A second close changes nothing |
| Close | The owner | `new`, `answered` | `closed` | The newest message is the one the page showed |
| Delete | The owner | any | gone | The newest message is the one the page showed |
| Forget | A caller | any | gone | `forget` or `forgetPeople` |
| Tidy | The Worker | any | gone | The last message is more than 12 months old |

A move the owner makes from a page that a later message has overtaken does nothing: the inbox answers 409 and shows the ticket as it now stands, with the typed answer kept. Messages are ordered by their place in the table, not by their time.

Someone signed out cannot write on their ticket. The answer they get asks them to reply to the email ([[#Emails]]).

## Emails

Each email is a row in `outbox`, written in the same batch as the thing it is about, and sent through Cloudflare's `send_email` binding, never Resend ([[email]]).

| Kind | Written when | Sent to | Holds |
|---|---|---|---|
| `answer`, to someone signed in | The owner answers a ticket that has an address | `replyTo` | The product's name and a link to the page to sign in on, from `SUPPORT_HOST_HELP_URL`, `SUPPORT_VENDOR_HELP_URL` or `SUPPORT_ACCOUNT_HELP_URL` by who sent the ticket. Nothing of the ticket or the answer |
| `answer`, to someone signed out | The same | `replyTo` | The answer, the reference and the date they wrote. Never their own words |
| `owner_tickets` | A customer writes | `SUPPORT_OPERATOR_EMAIL` | A link to the inbox |
| `owner_limit` | A limit is raised | `SUPPORT_OPERATOR_EMAIL` | The limit, the day, what to do and a link to its page |

An answer comes from `Cire support` or `Musubi support` at `support@cire.<DEV_DOMAIN>` or `support@musubi.<DEV_DOMAIN>`, and that address is its Reply-To. Nothing in this repository sets up a mailbox for it, and the inbox never shows a reply. The owner's emails come from the Musubi address.

At most one `owner_tickets` email goes in a UTC hour. The first message of an hour sends at once. Once one has begun to go, a later message writes the email of the hour after that one, which goes at the first run once its hour has come. Several left waiting become one, and none is sent when no ticket is `new`.

| State | Means | Moved by |
|---|---|---|
| `pending` | Waits to be sent | The write that made it; a send that failed |
| `sending` | A run holds it | The run that claims it |
| `sent` | The binding took it | That run |
| `failed` | No run sends it again | A run or the tidy-up |

A **run** sends up to 40 waiting emails, answers first, in rounds of 5. No round starts after 20 seconds, and one send is waited on for 5. A run follows a call that wrote an email, an answer from the inbox, and each `tidy`. Nothing runs on a timer of the Worker's own.

- A send the binding refuses waits 1 hour, then 2, then 4 and 4 after that. Those are the earliest times: the email goes at the next run.
- A send that does not answer, or one whose run ended without settling it, may have gone. It is tried once more at most, so an email can arrive twice.
- An email is given up 72 hours after it was written, or at once after a second send whose end nobody saw.
- The inbox shows an answer's email that was given up as `Email not delivered`, or as `Email may not have arrived` when any of its sends ended unseen: `last_code` is `TIMEOUT` or `LOST`, or an earlier send ended so. Such an answer may be there already, so a second one can reach the person twice.
- Only a failure code of capitals and underscores is kept; the mail service's message can quote the address.

A run claims nothing while the mail binding or a setting it needs is missing, and logs `musubi_support: the settings for sending email are missing`. With no `SUPPORT_OPERATOR_EMAIL`, answers go and the owner's emails do not: each is given up after 72 hours and deleted after 7 days.

## Limits

| Limit | Count | What happens past it |
|---|---|---|
| Messages from one profile in a UTC day | 10, across both products | `too_many` |
| Messages from its person in one ticket | 500. Support's answers do not count | `ticket_full` |
| Signed-out and guest tickets in a UTC day | 200 | `too_many`. The owner is alerted when the 200th arrives. While the day is full, a refusal alerts them if that alert was not written or they have cleared it, and a repeat of an earlier send does only if it was not written. A delete frees room |

The Worker has no rate limit by address and no bot check: a caller that takes a form from someone signed out puts its own in front, as cire-api does ([[#The open form]]).

An **alert** is one row of `limits` for a limit and a day. Three kinds raise one: `cire_mail`, `cire_free_ai` and `signed_out_tickets`, the last from the Worker itself. A ticket can cite `cire_mail` alone. The words the owner is told for each are in [`src/limits.ts`](../../musubi/support/src/limits.ts). The inbox shows how many tickets cite each, and how many of those wait. The owner clears an alert by hand, which keeps its tickets.

An open alert sends no second email. A ticket that fills the day again while the alert is open gives it a new time, and the inbox then refuses to clear it from a page drawn earlier, as it does after a higher cap: 409, with the alert as it now stands.

## The inbox

The default handler serves server-rendered pages with no script, styled from [`musubi/social/DESIGN.md`](../../musubi/social/DESIGN.md), light or dark as the device is set.

| Page | Shows | Forms |
|---|---|---|
| `/` | Alerts, then the tickets that wait, longest first, 50 a page. Tickets that cite one limit are one row, and are reached through the alert while it is not cleared | none |
| `/tickets/:id` | One ticket, its messages, and where each answer's email got to | Answer, close |
| `/tickets/:id/delete` | A question before deleting | Delete |
| `/limits/:kind/:day` | The alert and up to 40 tickets that cite it and wait, with the last answer sent to the group ready in the box | Answer all, clear |
| `/search` | Tickets with one reference or one address, newest 50 | Search, sent by POST so that no address is in a URL |

An answer about a limit goes to every ticket the page shows that is still waiting, as its own answer and its own email.

### Who can open it

Cloudflare Access sits in front of the host, and the Worker checks Access's token itself on every request ([`src/access.ts`](../../musubi/support/src/access.ts)):

- The token is read from the `Cf-Access-Jwt-Assertion` header alone, never a cookie.
- It must be `RS256`, signed by a key at `https://<team>/cdn-cgi/access/certs`, with issuer `https://<team>`, audience `SUPPORT_ACCESS_AUD`, an expiry in the future, and an `email` equal to `SUPPORT_OPERATOR_EMAIL`, without regard to the case of A to Z.
- With any of `SUPPORT_ACCESS_TEAM`, `SUPPORT_ACCESS_AUD`, `SUPPORT_OPERATOR_EMAIL` or `SUPPORT_INBOX_ORIGIN` missing, or the keys unreadable, the answer is 503 and nothing opens. Any other failure is 403.

A form is accepted only with `Origin` equal to `SUPPORT_INBOX_ORIGIN` and a URL-encoded body of at most 256 KiB. Every page sends `default-src 'none'; style-src 'self'`, `form-action` for itself and the Access team, `base-uri 'none'`, `frame-ancestors 'none'` and `Cache-Control: no-store`. The stylesheet alone may be kept: a page links it as `/style.css?v=<hash of what it holds>`, and a browser keeps it at that address. Every value from a ticket is escaped.

## What is kept, and for how long

| What | Holds | Deleted |
|---|---|---|
| `tickets`, `messages`, answer emails | The reference, product, kind of sender, profile id when signed in, reply address when given, page, wedding or listing id and name, reason, cited limit, status, times, and every message | 12 months after the last message, by `tidy`; by the owner; or by `forget` and `forgetPeople` |
| Wedding or listing id and name | On a ticket | With the ticket, or by `forgetSubjects` |
| `limits` | The limit, day, cap, when raised and cleared, and the owner's last answer to its group | 12 months after its day, by `tidy` |
| `outbox` rows for the owner | Kind, state, tries, failure code. No address and no text | 7 days after they are written |

No IP address, device or household is stored. `tidy` deletes at most 500 tickets and 500 alerts a run, and osn-api asks four times a day. See [[retention]] and [[data-map]].

## Ceilings

Dev runs on Workers Free.

| What | Ceiling |
|---|---|
| D1 queries in one invocation | 50 on Workers Free ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)). [`outbox.test.ts`](../../tools/local-support/tests/d1/outbox.test.ts) holds a group of 40 answered and emailed, a tidy-up, and a `forget` and a `forgetPeople` of 200 each within 50, counting every statement singly |
| Emails in one run | 40, in 26 statements at most |
| Statements in one `open`, `openSignedOut` or `writeAgain` | 4, sent together. `openSignedOut` sends 2 more after them, for a repeat and for a full day's refusal too, which write the alert where one is due ([[#Limits]]) |
| Statements in one `forget` or `forgetPeople` | 1, for up to 200 people |
| Who dev can email | Addresses verified on the dev account only. An email to any other is refused |
| Emails on Workers Paid, which production has | 3,000 a month included, then US$0.35 for each 1,000 ([pricing](https://developers.cloudflare.com/email-service/platform/pricing/)) |
| Bundle | [`support-bundle.test.ts`](../../musubi/infra/tests/support-bundle.test.ts) holds every file gzipped to 3 MiB in all |

Its D1 rows come out of the dev account's daily allowance of 5 million read, which every dev database shares ([[free-tier-limits#Cloudflare D1]]). What each of these reads:

| What | Rows read |
|---|---|
| An answer to 40 tickets, 400 citing the limit | 202, for the statement that finds them |
| The page of a limit that 400 tickets cite | 879. It counts every ticket that cites the limit |
| A page of the waiting list, 500 plain tickets waiting | 207 |
| A page of the waiting list, 1,000 plain tickets waiting and 30 that cite a limit | 267. It reads every waiting ticket that cites a limit, and counts every ticket that cites an alert still shown |
| A page of an export, for a person with 1,000 tickets | 3,211, for the statement that picks and measures it |
| `status`, on a day that is full, after 500 older guest and signed-out tickets | 203 |
| The tidy-up's search for the owner's old emails, among 1,000 of answers | 3 |
| `forgetPeople` for one person with one ticket, among 1,001 tickets | 8 |

*Measured 2027-01-01 — `bun run --cwd tools/local-support test:d1`, D1's own count on Miniflare; the "S20 rows" cases of `e2e-artifacts/support/results.json`*

## Turning it on

The dev deploy brings up the Worker and its database with support on. The inbox answers 503 and no email goes until the owner does the following, on the dev account, in this order. The Wrangler commands need a sign-in or token for that account.

1. Verify your own address as a destination, then follow the link in the email Cloudflare sends:

   ```bash
   env CLOUDFLARE_ACCOUNT_ID=<dev account id> bunx wrangler email routing addresses create <address>
   ```

2. Set up both sending domains. Without this every send is refused:

   ```bash
   env CLOUDFLARE_ACCOUNT_ID=<dev account id> bunx wrangler email sending enable cire.<DEV_DOMAIN>
   env CLOUDFLARE_ACCOUNT_ID=<dev account id> bunx wrangler email sending enable musubi.<DEV_DOMAIN>
   ```

3. Add `support.musubi.<DEV_DOMAIN>` to an Access application on the dev account whose policy admits your email, with a session of 24 hours, which the inbox's pages state. The second dev application has room ([[dev-environment#5. Access control on dev]]).

4. Set the three secrets in the `dev` GitHub Environment, with no newline at the end of each ([[infrastructure-as-code#GitHub Environment secrets]] has the command):

   | Secret | Value |
   |---|---|
   | `SUPPORT_OPERATOR_EMAIL` | The one address that may open the inbox, and where alerts go. The address of step 1 |
   | `SUPPORT_ACCESS_TEAM` | The Access team's host alone, `<team>.cloudflareaccess.com` |
   | `SUPPORT_ACCESS_AUD` | The audience tag of the application of step 3 |

   All three are optional, so the stack deploys without them. One of the wrong shape fails the deploy, osn-api's with it: the team is a host alone, with no `https://`, port or path, and the email one address, with no name beside it. No other Worker may hold them.

5. Dispatch **Deploy** for the musubi stack. A new secret alone deploys nothing.

Then open `https://support.musubi.<DEV_DOMAIN>/`. It shows no ticket, and no email is written, while support is closed on cire-api ([[#Opening it to customers]]).

To turn the Worker off, set `SUPPORT_ENABLED` to `"false"` in `musubiDeclaration` ([`musubi/infra/src/declaration.ts`](../../musubi/infra/src/declaration.ts)) and deploy. It is `"true"` on the `dev` stage alone, and an investigation stage has `"false"`.

## Health and deploys

`GET /health/support` on osn-api answers 200 `{ "ok": true }` when the Worker has read its database, and 503 `{ "ok": false }` when none is bound, it throws, it refuses, it answers outside its contract or it takes over five seconds. It takes `INTERNAL_SERVICE_SECRET` as a bearer and allows ten calls a minute from one address, counted apart from `/health/coordination`. osn-api on production serves the route too, and answers 503.

Each 503 logs `Musubi support health check failed` in **osn-api's** logs, with a reason:

| Reason | Means | Do |
|---|---|---|
| `not_bound` | osn-api has no `SUPPORT` binding. Always so on production | On dev, compare osn-api with `musubiDeclaration` and deploy |
| `threw` | The call over the binding failed | Read `musubi-support-dev`'s logs; a Worker that does not start shows there |
| `refused` | The Worker could not read its database, or our code failed there | Read its logs for `musubi_support: the database failed` and its `code`, `musubi_support: no database is bound`, `musubi_support: call failed unexpectedly` or `musubi_support: the runtime failed` |
| `answer_outside_contract` | The two Workers disagree on the answer's shape | Deploy the whole musubi stack from one commit |
| `timed_out` | No answer in five seconds | Read `musubi-support-dev`'s logs, and check D1's status |
| `defect` | A fault in osn-api's own code while it asked | Read osn-api's logs for that request, roll back, and correct it |

The musubi stack's dev job asks it after osn-api's own check has passed ([[dev-environment#2. How a deploy runs]]). A wrong answer rolls `musubi-support-dev` back to its last version, if this run uploaded a new one. The rollback leaves the database's migrations in place ([[production-deploy#The automatic check]]). The check does not look at the inbox or at the sending domains.

> [!warning] This Worker can hold back osn-api
> It is in osn-api's stack.
>
> - **Its upload or its migration fails on dev:** osn-api's dev deploy stops with it, and osn-api's own changes wait to reach production until a dev deploy passes.
> - **An inbox secret has the wrong shape:** the dev deploy of the stack stops before it uploads anything, and names the secret. Set it again as [[#Turning it on]] says, and dispatch **Deploy**.
> - **Its check is red on dev:** the musubi stack job fails. A production release that changes `musubi/infra/` or `shared/infra/` then holds the whole musubi stack back, osn-api included, unless a recent successful dev run of that job deployed the same content of both folders, or the release is forced. Any other release of the stack still ships.

## Watching it

Traces and logs are on. A call is a `musubi_support.<method>` span with the product and the outcome, a send run is `musubi_support.send`, and a request to the inbox is `musubi_support.inbox.<page>`. No span, log line or metric of the Worker's own holds a ticket's words, an address, a name, a reference or an id. Cloudflare's traces record the path of each request to the inbox, which holds a ticket's id, with query strings redacted. The Worker keeps no invocation log, so Workers Logs holds no such path.

| Metric | Attributes |
|---|---|
| `musubi.support.tickets` | `product`, `sender` (`unknown` for an input that was refused), `outcome` |
| `musubi.support.emails` | `kind`, `outcome`: how each try ended (`sent`, `failed`, `timed_out`), and `given_up` once more when no run will try again |
| `musubi.support.inbox` | `page`, `outcome` |

No metric is exported from any runtime ([[shared/observability/metrics]]), so logs and traces are what can be read.

| Log line | Means |
|---|---|
| `musubi_support: an email was given up` | No run sends it again. It carries the `kind` and a `code` |
| `musubi_support: a send failed` | One try did not send. The email is tried again unless it is given up ([[#Emails]]); the last try logs this line too. The `code` says why |
| `musubi_support: the settings for sending email are missing` | A variable or the mail binding is missing; nothing is sent |
| `musubi_support: the inbox's settings are missing` | One of the four of [[#Who can open it]] is missing |
| `musubi_support: Access's keys could not be read` | The team host is wrong, or Access did not answer |
| `musubi_support: the database failed` | With the method or page and D1's `code` |
| `musubi_support: no database is bound` | The Worker has no `DB` binding |
| `musubi_support: call failed unexpectedly`, `musubi_support: the inbox failed unexpectedly` | A fault in our code |
| `musubi_support: the runtime failed` | The Effect runtime did not start |

A refused call logs `musubi_support: call refused` and a refused inbox request `musubi_support: inbox request refused`, each with its reason.

The callers watch their own side. None of these holds an id, a name or a ticket's words.

| Where | What | Says |
|---|---|---|
| cire-api | Metric `cire.support.calls` with `operation` and `outcome`; spans `cire.support.<operation>`, `cire.support.check` and `cire.support.guest_wedding` | How each call ended, and how each look for the person's rights or the guest's wedding did |
| cire-api | Metrics `cire.turnstile.rejected` with `endpoint` `support`, and `cire.origin_guard.rejections` | A send to the open form that was refused before the Worker was asked |
| cire-api | `Turnstile refused our secret` (`endpoint`) | The secret behind that gate is wrong, so it refuses everyone ([[turnstile]]) |
| cire-api | `Musubi support call failed` (`operation`, `reason`) | A person's request got no usable answer |
| cire-api | `Musubi support forget failed` (`operation`, `reason`) | An ask made outside the queue's run failed: at once after a deletion, or before a person with a queued removal was served their tickets. The queue asks again at 04:30 UTC |
| cire-api | `Musubi support queue read timed out` | cire's own database did not say in time whether a removal of the person's is queued. The Worker was not asked, and the route answered 503, or `on: false` |
| cire-api | `Musubi support forgets waiting` (`reason`, `waiting`, `age_hours`), span `cire.support.forgets.drain` | Rows the queue could not settle, and the age of the oldest |
| cire-api | `Musubi support forgets drain failed` | cire's own database failed during the drain |
| osn-api | Metric `osn.support.forgets` with `outcome`; span `musubi_support.forgets.drain` | How each queued profile's ask ended |
| osn-api | `Musubi support forget failed` (`outcome`, `reason`, `waiting`, `age_hours`), `Musubi support forget drain failed` | The same two faults, for osn-api's queue |
| osn-api | `Musubi support export page failed` (`reason`, `page`) | An export's tickets stop there, and the file says so |

## Running it locally

`bun run --cwd tools/local-support start` runs the bundle the musubi stack deploys, in workerd through Miniflare, with stand-ins for Cloudflare Access and the email binding. It serves on port 8792, or `SUPPORT_LOCAL_PORT`. Its database is kept in `.local-support/` at the repository root, or `SUPPORT_LOCAL_STATE`; remove the folder to start fresh.

- **The inbox** is at `http://localhost:8792/`. Every request gets a valid owner token. Open it as `localhost`, not `127.0.0.1`: forms are accepted from that origin alone.
- **The two classes** answer at `POST /cire/<method>` and `POST /musubi/<method>`, with the arguments as a JSON array. A browser cannot call them.
- **Email** goes nowhere. The inbox shows it as sent.

```bash
curl -X POST http://127.0.0.1:8792/cire/open -H 'content-type: application/json' \
  -d '[{"sendKey":"k1","profile":"usr_local","sender":"host","text":"The ceremony time is wrong.","about":{"page":"invite/schedule"},"begunAt":'"$(date +%s)000"'}]'
```

`bun run --cwd tools/local-support dev` serves it through portless on `https://support.musubi.localhost` ([[devloop-urls]]). `bun run dev`, `dev:cire` and `dev:osn` start it with the rest.

Under portless with TLS, `dev-env` gives cire-api and osn-api its origin as `SUPPORT_HTTP_URL`, and cire-api `SUPPORT_OPEN=true` ([`app-env.ts`](../../shared/dev-urls/src/app-env.ts)). The two then reach the Worker over HTTP in place of a binding, and support is open, the open form with it: a local cire-api asks for no Turnstile token unless `SUPPORT_TURNSTILE_SECRET_KEY` is set. With `PORTLESS=0` neither is set: cire-api's support is closed, and nothing is queued. No deployed tier may hold `SUPPORT_HTTP_URL`: both stacks' secret inventories refuse it.

## Testing it

| Where | What |
|---|---|
| [`tools/local-support/tests/d1`](../../tools/local-support/tests/d1) | The bundled Worker on Miniflare's D1: tickets, limits, emails, the inbox and its guard, logs, and the HTTP way in that a local cire-api and osn-api use (`bridge.test.ts`). `test:d1` writes `e2e-artifacts/support/results.json`, the same on two runs. CI uploads it as `musubi-support-local` |
| [`musubi/support/tests`](../../musubi/support/tests) | The Access check, and the migrations against the Drizzle schema |
| [`musubi/infra/tests`](../../musubi/infra/tests) | The stack's declaration, the bundle, and the real bundles joined by the binding: `workerd/support-binding.ts`, which `workerd/bindings.test.ts` runs, for the export and the deletion of a profile. It writes `e2e-artifacts/support-connect/osn.json`, uploaded as `musubi-support-connect` |
| [`cire/infra/tests/workerd/support-binding.test.ts`](../../cire/infra/tests/workerd/support-binding.test.ts) | cire-api's real bundle joined to the Worker's: a ticket from opening to closing, a co-host refused, a removal and a purge that reach the tickets, and logs that hold no person. It writes `e2e-artifacts/support-connect/cire.json`, in the same upload |
| [`cire/infra/tests/workerd/support-open.test.ts`](../../cire/infra/tests/workerd/support-open.test.ts) | The open form through the same two bundles: shut with no Turnstile secret, and with one a guest's and a signed-out person's ticket that hold no profile. It writes `e2e-artifacts/support-connect/cire-open.json`, in the same upload |
| [`cire/api/tests/db/support-forgets.test.ts`](../../cire/api/tests/db/support-forgets.test.ts), [`osn/api/tests/d1`](../../osn/api/tests/d1) | The two queues on Miniflare's D1, and what their runs cost |
| [`support-inbox.flow.ts`](../../tools/e2e/tests/flows/support-inbox.flow.ts) | The inbox in a real browser, with screenshots at two widths, light and dark |
